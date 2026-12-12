import { clientIp, rateLimit } from "@/lib/auth/guards";
import { ECO_TOPICS, isTopicId, topicQuery, type EcoTopic, type TopicId } from "@/lib/news/topics";

/**
 * The Green Times wire (§ News).
 *
 * Two providers, in order of quality:
 *
 *  1. **FreeNewsAPI** (`api.freenewsapi.io`) — real-time articles, no delay.
 *     Its list endpoint returns only headline/publisher/time, so each story's
 *     thumbnail, canonical URL and standfirst come from `/details`. That is
 *     one extra request per article, which is why the detail fan-out is
 *     bounded and the whole page is cached for ten minutes.
 *  2. **GNews** — the previous wire, kept as a fallback. Its free tier
 *     delivers articles with a 12-hour delay, so it is only used when the
 *     primary wire is unreachable or over quota.
 *
 * Both keys are server-only. The client never sees either, and never sees a
 * raw upstream payload — only normalised `NewsArticle` rows.
 *
 * Shapes:
 *  - GET /api/news           → "All": rotates through the beats.
 *  - GET /api/news?topic=x   → a single beat.
 *
 * Degradation is honest, in this order: live → last good pull (24h) → an
 * empty feed with `degraded`/`offline` and a human explanation. It never
 * invents an article and never throws at the page.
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
  /** No provider key configured — the feed runs empty by design. */
  offline?: boolean;
  /** Every provider refused us (quota, outage): empty, but not broken. */
  degraded?: boolean;
  /** Human explanation for a degraded feed. */
  message?: string;
  /** Served from the last successful pull while upstream recovers. */
  stale?: boolean;
  /** Which wire answered — shown as a small provenance line in the UI. */
  source?: "freenews" | "gnews" | "cache";
}

/** How many beats one "All" pull covers. */
const TOPICS_PER_BATCH = 3;
const CACHE_TTL_MS = 10 * 60 * 1000;
const UPSTREAM_TIMEOUT_MS = 8_000;
const PER_TOPIC_MAX = 8;
/**
 * FreeNewsAPI returns no image/url on the list call. Detail lookups are the
 * expensive part, so they are capped: the first N stories of a beat get one,
 * and the rest still render (with a gradient fallback and their headline).
 */
const DETAIL_LOOKUPS_PER_TOPIC = 6;
/**
 * FreeNewsAPI allows two requests per second. Eight details in parallel was an
 * instant 429 that took the whole beat down, so every call takes a slot from
 * one process-wide gate. The cache absorbs the rest.
 */
const FREENEWS_MIN_GAP_MS = 550;
let gateAt = 0;

async function freenewsGate(): Promise<void> {
  const now = Date.now();
  const wait = Math.max(0, gateAt - now);
  gateAt = Math.max(now, gateAt) + FREENEWS_MIN_GAP_MS;
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
}
const FAILURE_COOLDOWN_MS = 2 * 60 * 1000;

/* ── Upstream payload shapes ────────────────────────────────────────────── */

interface FreeNewsListItem {
  uuid?: string;
  title?: string;
  published_at?: string;
  publisher?: string;
}

interface FreeNewsDetail {
  uuid?: string;
  title?: string;
  thumbnail?: string | null;
  publisher?: string;
  original_url?: string;
  incipit?: string;
  topics?: string[];
  published_at?: string;
}

interface GNewsArticle {
  title?: string | null;
  description?: string | null;
  url?: string | null;
  image?: string | null;
  publishedAt?: string | null;
  source?: { name?: string | null; url?: string | null } | null;
}

/* ── Module-level state: one process, one wire ──────────────────────────── */

const cache = new Map<string, { at: number; data: NewsResponse }>();
/** Last good pull per topic, kept far longer than the live TTL. */
const lastGood = new Map<string, { at: number; data: NewsResponse }>();
const LAST_GOOD_TTL_MS = 24 * 36e5;
const inflight = new Map<string, Promise<NewsResponse>>();
const failures = new Map<string, { at: number; message: string }>();
/** Rotation cursor into ECO_TOPICS; advanced once per "All" cache miss. */
let nextBeat = 0;

const FREENEWS_BASE = "https://api.freenewsapi.io/v1";
const UA = "EcoSpark/1.0 (+https://ecospark.game; news reader)";

/* ── FreeNewsAPI ────────────────────────────────────────────────────────── */

/**
 * The title arrives double-encoded (`El NiÃ±o`). We repair only the pattern
 * that decodes cleanly, so prose that merely contains "Ã" is left alone.
 */
function repairMojibake(s: string): string {
  if (!/Ã|Â|â€/.test(s)) return s;
  try {
    const bytes = Uint8Array.from([...s].map((c) => c.charCodeAt(0) & 0xff));
    const decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    // Accept the repair only when it removed the tell-tale sequences.
    return /Ã|Â|â€/.test(decoded) ? s : decoded;
  } catch {
    return s;
  }
}

function freenewsKey(): string {
  return process.env.FREENEWS_API_KEY?.trim() ?? "";
}

async function freenewsList(topic: EcoTopic): Promise<FreeNewsListItem[]> {
  const key = freenewsKey();
  if (!key) return [];
  const params = new URLSearchParams({ topic: topic.native, language: "en" });
  await freenewsGate();
  const res = await fetch(`${FREENEWS_BASE}/news?${params}`, {
    signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    cache: "no-store",
    headers: { "X-API-Key": key, "user-agent": UA, accept: "application/json" },
  });
  if (!res.ok) throw new Error(`FreeNewsAPI list responded ${res.status}`);
  const body = (await res.json().catch(() => null)) as { data?: FreeNewsListItem[] } | null;
  const rows = body?.data ?? [];

  // A native topic is broader than the beat ("energy" covers oil), so keep
  // only titles that mention at least one of the beat's terms when they exist.
  const terms = topic.terms ?? [];
  const onBeat = terms.length
    ? rows.filter((r) => {
        const t = (r.title ?? "").toLowerCase();
        return terms.some((term) => t.includes(term));
      })
    : rows;
  // If the filter emptied the beat, fall back to the raw topic rather than
  // showing nothing — a slightly broad story beats a blank page.
  const picked = onBeat.length ? onBeat : rows;
  return picked.slice(0, DETAIL_LOOKUPS_PER_TOPIC);
}

/**
 * Details are cached per-uuid for an hour: a headline's thumbnail and
 * standfirst barely change, and this is what makes a second visit instant
 * instead of another six gated round-trips.
 */
const detailCache = new Map<string, { at: number; data: FreeNewsDetail | null }>();
const DETAIL_TTL_MS = 60 * 60 * 1000;

async function freenewsDetail(uuid: string): Promise<FreeNewsDetail | null> {
  const key = freenewsKey();
  if (!key) return null;
  const hit = detailCache.get(uuid);
  if (hit && Date.now() - hit.at < DETAIL_TTL_MS) return hit.data;
  try {
    await freenewsGate();
    const res = await fetch(`${FREENEWS_BASE}/details?uuid=${encodeURIComponent(uuid)}`, {
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      cache: "no-store",
      headers: { "X-API-Key": key, "user-agent": UA, accept: "application/json" },
    });
    if (!res.ok) return null;
    const body = (await res.json().catch(() => null)) as { data?: FreeNewsDetail } | null;
    const data = body?.data ?? null;
    detailCache.set(uuid, { at: Date.now(), data });
    return data;
  } catch {
    return null;
  }
}

/**
 * Some publishers hand the wire their own error page as the standfirst
 * ("A required part of this site couldn't load…"). It is not our text to
 * show, and it is worse than an empty description, so it is dropped.
 */
const JUNK_DESCRIPTION = /(required part of this site|couldn.t load|enable javascript|browser extension|access denied|subscribe to continue|cookie policy|please check your connection|404 not found|page not found)/i;

function cleanDescription(raw: string | null | undefined): string {
  const text = (raw ?? "").trim();
  if (!text || JUNK_DESCRIPTION.test(text)) return "";
  return text.slice(0, 320);
}

/** Fetch a beat from the primary wire, resolving details in parallel. */
async function fetchFreenewsTopic(topic: EcoTopic): Promise<NewsArticle[]> {
  const list = await freenewsList(topic);
  // Sequential, not Promise.all: the wire meters requests and rejects bursts.
  const details: (FreeNewsDetail | null)[] = [];
  for (const l of list) {
    details.push(l.uuid ? await freenewsDetail(l.uuid) : null);
  }

  const articles: NewsArticle[] = [];
  for (let i = 0; i < list.length; i++) {
    const l = list[i];
    const d = details[i];
    const title = repairMojibake((d?.title ?? l.title ?? "").trim());
    if (!title || !d?.original_url) continue; // no canonical link → not usable
    articles.push({
      title,
      description: repairMojibake(cleanDescription(d.incipit)),
      url: d.original_url,
      image: d.thumbnail ?? null,
      sourceName: repairMojibake((d.publisher ?? l.publisher ?? "News").trim()),
      publishedAt: d.published_at ?? l.published_at ?? null,
      topic: topic.id,
    });
  }
  return articles;
}

/* ── GNews (fallback) ───────────────────────────────────────────────────── */

function gnewsKey(): string {
  return process.env.GNEWS_API_KEY?.trim() ?? "";
}

async function fetchGnewsTopic(topic: EcoTopic): Promise<NewsArticle[]> {
  const key = gnewsKey();
  if (!key) return [];
  const params = new URLSearchParams({ q: topicQuery(topic.id), lang: "en", max: String(PER_TOPIC_MAX), apikey: key });
  const res = await fetch(`https://gnews.io/api/v4/search?${params}`, {
    signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    cache: "no-store",
    headers: { "user-agent": UA },
  });
  if (!res.ok) throw new Error(`GNews responded ${res.status}`);
  const body = (await res.json().catch(() => null)) as { articles?: GNewsArticle[] } | null;
  const out: NewsArticle[] = [];
  for (const a of body?.articles ?? []) {
    if (!a.url || !a.title?.trim()) continue;
    out.push({
      title: repairMojibake(a.title.trim()),
      description: repairMojibake((a.description ?? "").trim()),
      url: a.url,
      image: a.image ?? null,
      sourceName: (a.source?.name ?? "News").trim(),
      publishedAt: a.publishedAt ?? null,
      topic: topic.id,
    });
  }
  return out;
}

/** Try the primary wire, then the fallback. A beat succeeds if either answers. */
async function fetchTopic(topic: EcoTopic): Promise<{ articles: NewsArticle[]; source: "freenews" | "gnews" }> {
  if (freenewsKey()) {
    try {
      const articles = await fetchFreenewsTopic(topic);
      if (articles.length) return { articles, source: "freenews" };
    } catch (err) {
      console.warn("[news] freenews beat failed", topic.id, err instanceof Error ? err.message : err);
    }
  }
  if (gnewsKey()) {
    const articles = await fetchGnewsTopic(topic);
    return { articles, source: "gnews" };
  }
  return { articles: [], source: "freenews" };
}

/* ── Cached feed builders ───────────────────────────────────────────────── */

function readCache(key: string): NewsResponse | null {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.data;
  cache.delete(key);
  return null;
}

/** Dedupe by URL, newest first. */
function mergeDeduped(batches: NewsArticle[][]): NewsArticle[] {
  const byUrl = new Map<string, NewsArticle>();
  for (const batch of batches) for (const a of batch) if (!byUrl.has(a.url)) byUrl.set(a.url, a);
  return [...byUrl.values()].sort((a, b) => {
    const ta = a.publishedAt ? Date.parse(a.publishedAt) : 0;
    const tb = b.publishedAt ? Date.parse(b.publishedAt) : 0;
    return tb - ta;
  });
}

function memo(key: string, promise: Promise<NewsResponse>): Promise<NewsResponse> {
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

  const batches: NewsArticle[][] = [];
  let source: "freenews" | "gnews" = "freenews";
  for (const t of beats) {
    try {
      const r = await fetchTopic(t);
      if (r.source === "gnews") source = "gnews";
      batches.push(r.articles);
    } catch (err) {
      // One beat failing is not a page failure.
      console.warn("[news] beat skipped", t.id, err instanceof Error ? err.message : err);
    }
  }
  if (batches.every((b) => b.length === 0)) throw new Error("all beats unavailable");
  return { articles: mergeDeduped(batches), topic: "all", source };
}

async function buildTopic(id: TopicId): Promise<NewsResponse> {
  const topic = ECO_TOPICS.find((t) => t.id === id) ?? ECO_TOPICS[0];
  const { articles, source } = await fetchTopic(topic);
  return { articles, topic: id, source };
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

  // Neither key → degrade gracefully: an honest empty feed, never an error page.
  if (!freenewsKey() && !gnewsKey()) {
    return Response.json({ articles: [], topic: raw, offline: true } satisfies NewsResponse);
  }

  // A recent refusal with nothing cached: answer quickly and quietly.
  const failed = failures.get(raw);
  if (failed && Date.now() - failed.at < FAILURE_COOLDOWN_MS && !readCache(raw)) {
    const kept = lastGood.get(raw);
    if (kept && Date.now() - kept.at < LAST_GOOD_TTL_MS && kept.data.articles.length > 0) {
      return Response.json({ ...kept.data, stale: true, source: "cache" } satisfies NewsResponse, { headers: { "Cache-Control": "no-store" } });
    }
    return Response.json({ articles: [], topic: raw, degraded: true, message: failed.message } satisfies NewsResponse, {
      headers: { "Cache-Control": "no-store" },
    });
  }

  try {
    const data = raw === "all" ? await load("all", buildAll) : await load(raw, () => buildTopic(raw));
    failures.delete(raw);
    return Response.json(data, { headers: { "Cache-Control": "private, max-age=120" } });
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    console.warn("[news]", detail);
    const message = "The wire is quiet right now. It will retry itself shortly.";
    failures.set(raw, { at: Date.now(), message });

    const kept = lastGood.get(raw);
    const stale = kept && Date.now() - kept.at < LAST_GOOD_TTL_MS ? kept.data : cache.get(raw)?.data;
    if (stale && stale.articles.length > 0) {
      return Response.json({ ...stale, stale: true, source: "cache" } satisfies NewsResponse, { headers: { "Cache-Control": "no-store" } });
    }
    return Response.json({ articles: [], topic: raw, degraded: true, message } satisfies NewsResponse, {
      headers: { "Cache-Control": "no-store" },
    });
  }
}
