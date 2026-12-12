"use server";

import { connection } from "next/server";
import { z } from "zod";
import { LOBBY_DURATIONS, type LobbyDuelInput } from "@/lib/duels/lobby";

export type { LobbyDuelInput, LobbyDuration } from "@/lib/duels/lobby";
import { DemoLedgerError, demoLedgerMessage, mutateDemoSession, walletView, type DemoSession } from "@/lib/demo/session";
import { isDemoMode } from "@/lib/env";
import {
  MAX_DUEL_STAKE,
  MIN_DUEL_STAKE,
  acceptDuel,
  cancelDuel,
  createDuel,
  duelsSlice,
  duelsView,
  syncDuels,
  type DuelCategory,
  type DuelDuration,
} from "@/lib/duels/demo";
import type { DuelView } from "@/lib/duels/demo";
import { getServerSupabase } from "@/lib/supabase/server";

export type { DuelView };

export interface DuelsPageData {
  mode: "live" | "demo";
  balance: { balance: number; locked: number };
  live: DuelView[];
  lobby: DuelView[];
  history: DuelView[];
  record: { won: number; lost: number; tie: number };
  /** Live durations differ (24/72/168h) and "any" isn't a category. */
  options: { durations: DuelDuration[]; anyCategory: boolean };
}

export interface DuelActionResult {
  ok: boolean;
  error?: string;
  balance?: { balance: number; locked: number };
  live?: DuelView[];
  lobby?: DuelView[];
  history?: DuelView[];
  record?: { won: number; lost: number; tie: number };
}

const LIVE_NOT_READY = "Duels activate once the Supabase project is connected.";

/** Maps a duel_json payload onto the view model the UI already renders. */
function mapDuel(d: Record<string, unknown>, myId: string): DuelView {
  const state = String(d.state ?? "pending");
  const role = String(d.role ?? "open");
  const challenger = d.challenger as { username: string; display_name: string } | null;
  const opponent = d.opponent as { username: string; display_name: string } | null;
  const person = (p: { username: string; display_name: string } | null) => (p ? { username: p.username, displayName: p.display_name ?? p.username, blurb: "" } : null);
  const iAmChallenger = role === "challenger";
  const rival = iAmChallenger ? person(opponent) : person(challenger);
  const myScore = Number(iAmChallenger ? d.challenger_score : d.opponent_score);
  const theirScore = Number(iAmChallenger ? d.opponent_score : d.challenger_score);
  const winnerId = (d.winner_id as string | null) ?? null;
  const result = state === "settled" ? (winnerId == null ? "tie" : winnerId === myId ? "won" : "lost") : null;
  // First to finish settles inside the window; the deadline only decides a
  // duel nobody completed. The RPC records which one happened server-side.
  const settledEarly = state === "settled" && d.ends_at != null && d.settled_at != null && String(d.settled_at) < String(d.ends_at);
  return {
    id: String(d.id),
    category: String(d.category ?? "any") as DuelView["category"],
    stake: Number(d.stake ?? 0),
    pot: Number(d.stake ?? 0) * 2,
    createdAt: String(d.created_at ?? new Date().toISOString()),
    endsAt: String(d.ends_at ?? d.created_at ?? new Date().toISOString()),
    isPublic: Boolean(d.is_public),
    title: (d.title as string | null) ?? null,
    objective: (d.objective as string | null) ?? null,
    skill: (d.skill as string | null) ?? null,
    difficulty: typeof d.difficulty === "number" ? (d.difficulty as 1 | 2 | 3) : null,
    settledBy: state === "settled" ? (settledEarly ? "finish" : "deadline") : null,
    status: state === "active" ? "live" : state === "pending" ? "lobby" : "settled",
    challenger: iAmChallenger ? "you" : person(challenger) ?? "you",
    opponent: rival,
    myScore,
    theirScore,
    result,
    // Live payout is the winner's pot after the rake; on a loss it's 0.
    payout: result === "won" ? Math.round(Number(d.stake ?? 0) * 2 * (1 - Number(d.rake_bps ?? 500) / 10_000)) : result === "tie" ? Number(d.stake ?? 0) : 0,
    mine: role !== "open",
  };
}

/** Live page load: get_duels() + the viewer's wallet. */
async function loadLiveDuels(): Promise<DuelsPageData | null> {
  const supabase = await getServerSupabase();
  if (!supabase) return null;
  const [{ data: auth }, { data: payload }, { data: wallet }] = await Promise.all([
    supabase.auth.getUser(),
    supabase.rpc("get_duels"),
    supabase.from("wallets").select("balance, locked").maybeSingle(),
  ]);
  if (!payload) return null;
  const myId = auth.user?.id ?? "";
  const all = ((payload as { mine?: Record<string, unknown>[]; open?: Record<string, unknown>[] }).mine ?? []).concat(
    ((payload as { open?: Record<string, unknown>[] }).open ?? []).map((d) => ({ ...d, role: "open" })),
  );
  const views = all.map((d) => mapDuel(d, myId));
  const w = (wallet ?? { balance: 0, locked: 0 }) as { balance: number; locked: number };
  const settled = views.filter((d) => d.status === "settled");
  return {
    mode: "live",
    balance: { balance: Number(w.balance), locked: Number(w.locked) },
    live: views.filter((d) => d.status === "live"),
    lobby: views.filter((d) => d.status === "lobby"),
    history: settled,
    record: {
      won: settled.filter((d) => d.result === "won").length,
      lost: settled.filter((d) => d.result === "lost").length,
      tie: settled.filter((d) => d.result === "tie").length,
    },
    options: { durations: ["24h" as DuelDuration, "7d" as DuelDuration], anyCategory: false },
  };
}

/** Loads the page in one shot, syncing scores and settling finished duels. */
export async function loadDuels(): Promise<DuelsPageData> {
  await connection();
  if (!isDemoMode) {
    const live = await loadLiveDuels();
    if (live) return live;
    // Live but unauthenticated: an empty board behind the login redirect.
    return { mode: "live", balance: { balance: 0, locked: 0 }, live: [], lobby: [], history: [], record: { won: 0, lost: 0, tie: 0 }, options: { durations: ["24h", "7d"], anyCategory: false } };
  }
  const view = await mutateDemoSession((s): DuelsPageData => {
    const slice = duelsSlice(s);
    syncDuels(slice, s);
    return toPage(s, slice);
  });
  return view;
}

function toPage(s: DemoSession, slice: ReturnType<typeof duelsSlice>): DuelsPageData {
  const w = walletView(s);
  return {
    mode: isDemoMode ? "demo" : "live",
    balance: { balance: w.balance, locked: w.locked },
    ...duelsView(slice),
    record: slice.record,
    options: { durations: ["10m", "1h", "24h", "7d"], anyCategory: true },
  };
}

const baseSchema = z.object({
  category: z.enum(["energy", "water", "waste", "transport", "food", "nature", "community", "learning", "any"] as const),
  stake: z.number().int().min(MIN_DUEL_STAKE).max(MAX_DUEL_STAKE),
  duration: z.enum(["10m", "1h", "24h", "7d"] as const satisfies readonly DuelDuration[]),
  mode: z.enum(["direct", "lobby"]),
});

/** Creates a duel; the stake locks immediately (direct) or on acceptance (lobby). */
export async function createDuelAction(input: { category: string; stake: number; duration: string; mode: string; opponentUsername?: string }): Promise<DuelActionResult> {
  const parsed = baseSchema.safeParse(input);

  if (!isDemoMode) {
    const supabase = await getServerSupabase();
    if (!supabase) return { ok: false, error: LIVE_NOT_READY };
    // Live duels: real categories, 24/72/168h windows, stake optional (0 = friendly).
    const category = parsed.success ? parsed.data.category : "any";
    if (category === "any") return { ok: false, error: "Pick a category — live duels score one category at a time." };
    const hours = input.duration === "7d" ? 168 : 24;
    const stakeRaw = Number(input.stake);
    const stake = Number.isSafeInteger(stakeRaw) && stakeRaw >= 0 ? stakeRaw : 0;
    const { data: maxRes } = await supabase.rpc("duel_max_stake", { p_tier: null });
    const cap = Number(maxRes ?? 0);
    if (cap > 0 && stake > cap) return { ok: false, error: `Your tier caps duels at ${cap} Spark.` };
    // Open challenges go to the lobby; a direct rival needs their id.
    let opponentId: string | null = null;
    if (input.mode === "direct") {
      const { data: rival } = await supabase.from("profiles").select("id").eq("username", String(input.opponentUsername ?? "")).maybeSingle();
      opponentId = (rival as { id: string } | null)?.id ?? null;
      if (!opponentId) return { ok: false, error: "No such rival — post to the lobby instead." };
    }
    const { data, error } = await supabase.rpc("create_duel", {
      p_opponent: opponentId,
      p_category: category,
      p_duration_hours: hours,
      p_stake: stake,
      p_message: null,
    });
    if (error) return { ok: false, error: friendlyDuelError(error.message) };
    void data;
    const page = await loadLiveDuels();
    return page ? { ok: true, ...page } : { ok: false, error: "The duel opened but the board couldn't refresh." };
  }

  if (!parsed.success) return { ok: false, error: `Stakes run ${MIN_DUEL_STAKE}–${MAX_DUEL_STAKE} Spark. Pick a category and a window.` };
  return mutateDemoSession((s): DuelActionResult => {
    const slice = duelsSlice(s);
    try {
      createDuel(slice, s, parsed.data as { category: DuelCategory; stake: number; duration: DuelDuration; mode: "direct" | "lobby" });
    } catch (e) {
      if (e instanceof DemoLedgerError) return { ok: false, error: demoLedgerMessage(e) ?? "The ledger refused that stake." };
      return { ok: false, error: "The duel couldn't be opened." };
    }
    return { ok: true, ...toPage(s, slice) };
  });
}

/** Windows a skilled duel can run for; the RPC enforces the same set. */

const lobbySchema = z.object({
  title: z.string().trim().min(4).max(80),
  objective: z.string().trim().min(10).max(280),
  skill: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]{1,23}$/),
  difficulty: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  category: z.enum(["energy", "water", "waste", "transport", "food", "nature", "community", "learning", "any"]),
  hours: z.number().int().refine((h) => (LOBBY_DURATIONS as readonly number[]).includes(h)),
  stake: z.number().int().min(0).max(MAX_DUEL_STAKE),
});


/**
 * Posts a custom, skilled duel to the public lobby. The poster's stake locks
 * now and is matched by whoever accepts; the window starts at acceptance.
 * Returns the refreshed board so the new challenge appears immediately.
 */
export async function createLobbyDuelAction(input: LobbyDuelInput): Promise<DuelActionResult> {
  const parsed = lobbySchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "Give it a title (4+), an objective (10+), a skill tag, a difficulty and a window." };
  }
  const v = parsed.data;

  if (!isDemoMode) {
    const supabase = await getServerSupabase();
    if (!supabase) return { ok: false, error: LIVE_NOT_READY };
    const { data: maxRes } = await supabase.rpc("duel_max_stake", { p_tier: null });
    const cap = Number(maxRes ?? 0);
    if (cap > 0 && v.stake > cap) return { ok: false, error: `Your tier caps duels at ${cap} Spark.` };
    const { error } = await supabase.rpc("create_lobby_duel", {
      p_title: v.title,
      p_objective: v.objective,
      p_skill: v.skill,
      p_difficulty: v.difficulty,
      p_category: v.category === "any" ? null : v.category,
      p_duration_hours: v.hours,
      p_stake: v.stake,
      p_message: null,
    });
    if (error) return { ok: false, error: friendlyLobbyError(error.message) };
    const page = await loadLiveDuels();
    return page ? { ok: true, ...page } : { ok: false, error: "Posted, but the board couldn't refresh." };
  }

  return mutateDemoSession((s): DuelActionResult => {
    const slice = duelsSlice(s);
    const duration: DuelDuration = v.hours <= 1 ? "1h" : v.hours <= 24 ? "24h" : "7d";
    if (v.stake < MIN_DUEL_STAKE) return { ok: false, error: `Stakes run ${MIN_DUEL_STAKE}–${MAX_DUEL_STAKE} Spark in free play.` };
    try {
      createDuel(slice, s, {
        category: v.category as DuelCategory,
        stake: v.stake,
        duration,
        mode: "lobby",
        title: v.title,
        objective: v.objective,
        skill: v.skill,
        difficulty: v.difficulty,
      });
    } catch (e) {
      if (e instanceof DemoLedgerError) return { ok: false, error: demoLedgerMessage(e) ?? "The ledger refused that stake." };
      return { ok: false, error: "The duel couldn't be posted." };
    }
    return { ok: true, ...toPage(s, slice) };
  });
}

function friendlyLobbyError(message: string): string {
  const map: Record<string, string> = {
    duel_title_invalid: "A title needs 4–80 characters.",
    duel_objective_invalid: "Describe the objective in 10–280 characters.",
    duel_skill_invalid: "Skill tags are lowercase letters, digits and dashes.",
    duel_difficulty_invalid: "Pick a difficulty between 1 and 3.",
    duel_exists: "You already have an open challenge with that title.",
    too_many_open_duels: "You have five challenges open — let a few resolve first.",
    stake_too_high: "That stake is above your tier's cap.",
    insufficient_funds: "Not enough Spark for that stake.",
    invalid_duration: "Pick one of the offered windows.",
    self_excluded: "Self-exclusion is on — duels are paused for you.",
  };
  return map[message] ?? "The duel couldn't be posted.";
}

function friendlyDuelError(message: string): string {
  const map: Record<string, string> = {
    duel_stake_above_cap: "That stake is above your tier's cap.",
    self_duel: "You can't duel yourself.",
    insufficient_funds: "Not enough Spark for that stake.",
    duel_category_required: "Pick a category.",
  };
  return map[message] ?? "The duel couldn't be opened.";
}

export async function acceptDuelAction(input: { duelId: string }): Promise<DuelActionResult> {
  if (!isDemoMode) {
    const supabase = await getServerSupabase();
    if (!supabase) return { ok: false, error: LIVE_NOT_READY };
    const { error } = await supabase.rpc("accept_duel", { p_duel: input.duelId });
    if (error) return { ok: false, error: friendlyDuelError(error.message) === "The duel couldn't be opened." ? "Someone beat you to it, or the stake couldn't lock." : friendlyDuelError(error.message) };
    const page = await loadLiveDuels();
    return page ? { ok: true, ...page } : { ok: false, error: "Accepted, but the board couldn't refresh." };
  }
  return mutateDemoSession((s): DuelActionResult => {
    const slice = duelsSlice(s);
    try {
      const duel = acceptDuel(slice, s, input.duelId);
      if (!duel) return { ok: false, error: "That challenge was just taken." };
    } catch (e) {
      if (e instanceof DemoLedgerError) return { ok: false, error: demoLedgerMessage(e) ?? "The ledger refused that stake." };
      return { ok: false, error: "The duel couldn't be accepted." };
    }
    return { ok: true, ...toPage(s, slice) };
  });
}

export async function cancelDuelAction(input: { duelId: string }): Promise<DuelActionResult> {
  if (!isDemoMode) {
    const supabase = await getServerSupabase();
    if (!supabase) return { ok: false, error: LIVE_NOT_READY };
    const { error } = await supabase.rpc("cancel_duel", { p_duel: input.duelId });
    if (error) return { ok: false, error: "Only your own pending challenges can be withdrawn." };
    const page = await loadLiveDuels();
    return page ? { ok: true, ...page } : { ok: false, error: "Withdrawn, but the board couldn't refresh." };
  }
  return mutateDemoSession((s): DuelActionResult => {
    const slice = duelsSlice(s);
    const duel = cancelDuel(slice, s, input.duelId);
    if (!duel) return { ok: false, error: "Only your own lobby challenges can be withdrawn." };
    return { ok: true, ...toPage(s, slice) };
  });
}

/** Settles a live duel whose window has closed (user-initiated, RPC-guarded). */
export async function settleDuelAction(input: { duelId: string }): Promise<DuelActionResult> {
  if (!isDemoMode) {
    const supabase = await getServerSupabase();
    if (!supabase) return { ok: false, error: LIVE_NOT_READY };
    const { error } = await supabase.rpc("settle_duel", { p_duel: input.duelId });
    if (error) return { ok: false, error: "That duel isn't ready to settle." };
    const page = await loadLiveDuels();
    return page ? { ok: true, ...page } : { ok: false, error: "Settled, but the board couldn't refresh." };
  }
  return { ok: false, error: "Demo duels settle on their own schedule." };
}

/** The poll: re-count the ledger, advance rivals, settle finished windows. */
export async function syncDuelsAction(): Promise<DuelActionResult> {
  if (!isDemoMode) {
    const page = await loadLiveDuels();
    return page ? { ok: true, ...page } : { ok: false, error: LIVE_NOT_READY };
  }
  return mutateDemoSession((s): DuelActionResult => {
    const slice = duelsSlice(s);
    syncDuels(slice, s);
    return { ok: true, ...toPage(s, slice) };
  });
}

