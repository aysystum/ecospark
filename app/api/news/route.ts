import { clientIp, rateLimit } from "@/lib/auth/guards";
import { ECO_TOPICS, isTopicId, topicQuery, type TopicId } from "@/lib/news/topics";

/**
 * The Green Times wire (§ News): a server-side GNews proxy. The API key never
 * leaves this module — the client only ever sees normalized articles.
 *
 * Shapes:
 *  - GET /api/news            → "All": rotates through the topic list three
 *    beats at a time, dedupes by URL across topics, newest first.
 *  - GET /api/news?topic=x    → a single beat's feed.
 *
 * Both are memoised in a module-level cache for ten minutes, so a busy news
 * page costs the GNews quota nothing extra. Missing key degrades honestly to
 * `{ offline: true }` with a 200; upstream failures surface as a 502 so the
 * UI can offer a real retry.
 */

export interface NewsArticle {
  title: string;
  description: string;
  url: string;
  image: string | null;
  sourceName: string;
  publishedAt: string | null;
  /** The beat this story was pulled under. */
  topic: string;
}

export interface NewsResponse {
  articles: NewsArticle[];
  topic: TopicId;
  /** True when no GNews key is configured — the feed runs empty by design. */
  offline?: boolean;
  /** The upstream wire refused us (quota, outage): empty, but not broken. */
  degraded?: boolean;
  /** Human explanation for a degraded feed. */
  message?: string;
  /** Served from the last successful pull while upstream recovers. */
  stale?: boolean;
}

/** How many beats one "All" pull covers. Keeps the free tier's quota sane. */
const TOPICS_PER_BATCH = 3;
const CACHE_TTL_MS = 10 * 60 * 1000;
const UPSTREAM_TIMEOUT_MS = 8_000;
const PER_TOPIC_MAX = 10;
/**
 * After an upstream refusal, don't ask GNews again for a while. Without this
 * every dashboard mount and /news visit retries the quota, which is exactly
 * how a 429 turns into a wall of console errors.
 */
const FAILURE_COOLDOWN_MS = 2 * 60 * 1000;
const DEGRADED_MESSAGE = "The Green Times wire is rate-limited right now. It will be back shortly.";

interface GNewsArticle {
  title?: string | null;
  description?: string | null;
  url?: string | null;
  image?: string | null;
  publishedAt?: string | null;
  source?: { name?: string | null; url?: string | null } | null;
}

interface GNewsPayload {
  articles?: GNewsArticle[] | null;
}

/* ── Module-level state: one process, one wire ──────────────────────────── */

const cache = new Map<string, { at: number; data: NewsResponse }>();
/**
 * The last successful pull per topic, kept far longer than the live TTL. The
 * free GNews tier refuses bursts with a 429, and an empty front page is a
 * worse answer than a two-hour-old headline — so a degradation serves this.
 */
const lastGood = new Map<string, { at: number; data: NewsResponse }>();
const LAST_GOOD_TTL_MS = 24 * 36e5;
const inflight = new Map<string, Promise<NewsResponse>>();
const failures = new Map<string, { at: number; message: string }>();
/** Rotation cursor into ECO_TOPICS; advanced once per "All" cache miss. */
let nextBeat = 0;

/* ── Upstream ───────────────────────────────────────────────────────────── */

function normalize(a: GNewsArticle, topicId: string): NewsArticle | null {
  if (!a.url || !a.title?.trim()) return null; // GNews marks dead stories "[Removed]"
  return {
    title: a.title.trim(),
    description: a.description?.trim() ?? "",
    url: a.url,
    image: a.image ?? null,
    sourceName: a.source?.name?.trim() || "News",
    publishedAt: a.publishedAt ?? null,
    topic: topicId,
  };
}

/**
 * GNews' plan allows one request per second. A three-beat "All" pull fanned
 * out in parallel trips that limit, and the whole feed degrades — so every
 * upstream call waits for its own slot. One process, one wire, one request a
 * second.
 */
const GNEWS_MIN_GAP_MS = 1_100;
let gateAt = 0;

async function gnewsGate(): Promise<void> {
  const now = Date.now();
  const wait = Math.max(0, gateAt - now);
  gateAt = Math.max(now, gateAt) + GNEWS_MIN_GAP_MS;
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
}

async function fetchTopic(topicId: string, query: string): Promise<NewsArticle[]> {
  const apiKey = process.env.GNEWS_API_KEY?.trim() ?? "";
  if (!apiKey) return [];

  const params = new URLSearchParams({ q: query, lang: "en", max: String(PER_TOPIC_MAX), apikey: apiKey });
  const call = () =>
    fetch(`https://gnews.io/api/v4/search?${params}`, {
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      // The feed is fresh enough through our own cache; never let the fetch
      // layer double-cache what we already TTL.
      cache: "no-store",
    });

  await gnewsGate();
  let res = await call();
  // One patient retry: a burst from another instance can still collide with us.
  if (res.status === 429) {
    await new Promise((resolve) => setTimeout(resolve, GNEWS_MIN_GAP_MS + 400));
    res = await call();
  }
  if (!res.ok) throw new Error(`GNews responded ${res.status}`);

  const payload = (await res.json().catch(() => null)) as GNewsPayload | null;
  const articles: NewsArticle[] = [];
  for (const a of payload?.articles ?? []) {
    const n = normalize(a, topicId);
    if (n) articles.push(n);
  }
  return articles;
}

/** Dedupe by URL (GNews repeats stories across beats), newest first. */
function mergeDeduped(batches: NewsArticle[][]): NewsArticle[] {
  const byUrl = new Map<string, NewsArticle>();
  for (const batch of batches) {
    for (const a of batch) {
      if (!byUrl.has(a.url)) byUrl.set(a.url, a);
    }
  }
  return [...byUrl.values()].sort((a, b) => {
    const ta = a.publishedAt ? Date.parse(a.publishedAt) : 0;
    const tb = b.publishedAt ? Date.parse(b.publishedAt) : 0;
    return tb - ta;
  });
}

/* ── Cached feed builders ───────────────────────────────────────────────── */

function readCache(key: string): NewsResponse | null {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.data;
  cache.delete(key);
  return null;
}

function memo(key: string, promise: Promise<NewsResponse>): Promise<NewsResponse> {
  // Coalesce concurrent misses onto one upstream pull; only successes stick.
  return promise
    .then((data) => {
      cache.set(key, { at: Date.now(), data });
      if (data.articles.length > 0) lastGood.set(key, { at: Date.now(), data });
      return data;
    })
    .finally(() => inflight.delete(key));
}

async function buildAll(): Promise<NewsResponse> {
  const beats = Array.from({ length: TOPICS_PER_BATCH }, (_, i) => ECO_TOPICS[(nextBeat + i) % ECO_TOPICS.length]);
  nextBeat = (nextBeat + TOPICS_PER_BATCH) % ECO_TOPICS.length;

  // The free GNews tier meters *concurrent* calls, so fanning three beats out
  // in parallel reliably trips a 429 and leaves "All" empty while every single
  // topic works. Pull them one at a time and let a failing beat drop out
  // rather than sinking the whole page.
  const batches: NewsArticle[][] = [];
  for (const t of beats) {
    try {
      batches.push(await fetchTopic(t.id, t.query));
    } catch (err) {
      // A single beat refusing is not a page failure.
      const detail = err instanceof Error ? err.message : String(err);
      console.warn("[news] beat skipped", t.id, detail);
    }
  }
  if (batches.length === 0) throw new Error("all beats unavailable");
  return { articles: mergeDeduped(batches), topic: "all" };
}

async function buildTopic(id: TopicId): Promise<NewsResponse> {
  const articles = await fetchTopic(id, topicQuery(id));
  return { articles, topic: id };
}

async function load(key: string, build: () => Promise<NewsResponse>): Promise<NewsResponse> {
  const cached = readCache(key);
  if (cached) return cached;
  const pending = inflight.get(key);
  if (pending) return pending;
  const promise = memo(key, build());
  inflight.set(key, promise);
  return promise;
}

/* ── Handler ────────────────────────────────────────────────────────────── */

export async function GET(request: Request) {
  const limit = rateLimit(`news:${await clientIp()}`, 20, 60_000);
  if (!limit.ok) return Response.json({ error: "Too many news requests — give it a minute." }, { status: 429 });

  const raw = new URL(request.url).searchParams.get("topic") ?? "all";
  if (!isTopicId(raw)) return Response.json({ error: "Unknown topic" }, { status: 400 });

  // No key → degrade gracefully: an honest empty feed, never an error page.
  if (!process.env.GNEWS_API_KEY?.trim()) {
    return Response.json({ articles: [], topic: raw, offline: true } satisfies NewsResponse);
  }

  // A recent refusal with nothing cached: answer immediately, quietly.
  const failed = failures.get(raw);
  if (failed && Date.now() - failed.at < FAILURE_COOLDOWN_MS && !readCache(raw)) {
    const kept = lastGood.get(raw);
    if (kept && Date.now() - kept.at < LAST_GOOD_TTL_MS && kept.data.articles.length > 0) {
      return Response.json({ ...kept.data, stale: true, degraded: true, message: failed.message } satisfies NewsResponse, {
        headers: { "Cache-Control": "no-store" },
      });
    }
    return Response.json({ articles: [], topic: raw, degraded: true, message: failed.message } satisfies NewsResponse, {
      headers: { "Cache-Control": "no-store" },
    });
  }

  try {
    const data = raw === "all" ? await load("all", buildAll) : await load(raw, () => buildTopic(raw));
    failures.delete(raw);
    return Response.json(data satisfies NewsResponse, {
      headers: { "Cache-Control": "private, max-age=120" },
    });
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    console.warn("[news]", detail);
    const message = / 429\b/.test(detail) ? DEGRADED_MESSAGE : "GNews is unreachable right now. The wire will retry itself.";
    failures.set(raw, { at: Date.now(), message });

    // Serve the last good pull rather than an empty card while upstream heals.
    const kept = lastGood.get(raw);
    const stale = kept && Date.now() - kept.at < LAST_GOOD_TTL_MS ? kept.data : cache.get(raw)?.data;
    if (stale && stale.articles.length > 0) {
      return Response.json({ ...stale, stale: true } satisfies NewsResponse, {
        headers: { "Cache-Control": "no-store" },
      });
    }
    return Response.json({ articles: [], topic: raw, degraded: true, message } satisfies NewsResponse, {
      headers: { "Cache-Control": "no-store" },
    });
  }
}
