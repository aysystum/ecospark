import "server-only";

import { getAdminSupabase } from "@/lib/supabase/admin";
import { callRpcRow, withPg } from "@/lib/supabase/dbpg";
import { getServerSupabase } from "@/lib/supabase/server";
import { fairFloatSource, type FloatSource } from "@/lib/arena/fair";

/**
 * Live Arena data access (§20) — the service-role half. Outcomes are still
 * computed by the pure lib from (server_seed, client_seed, nonce); these
 * helpers only fetch the committed seed, hand the outcome to the RPCs that
 * own the money, and read back the wallet. Every RPC re-validates the seed
 * currency, nonce, caps and eligibility, so a stale or forged computation
 * cannot land.
 */

export interface LiveSeed {
  seedId: string;
  serverSeed: string;
  serverSeedHash: string;
  clientSeed: string;
  nonce: number;
}

/** The active pair including its plaintext seed — service role only (§20.1).
 *  Falls back to the direct Postgres pool when no service-role key is set:
 *  the same SECURITY DEFINER RPC runs, so provisioning rules stay intact. */
export async function liveSeed(userId: string): Promise<LiveSeed | null> {
  const admin = getAdminSupabase();
  let data: unknown = null;
  if (admin) {
    const r = await admin.rpc("arena_srv_seed", { p_user: userId });
    if (r.error || !r.data) return null;
    data = r.data;
  } else {
    try {
      data = await callRpcRow("arena_srv_seed", [userId]);
    } catch {
      return null;
    }
  }
  if (!data) return null;
  const seed = data as { seed_id?: string; server_seed?: string; server_seed_hash?: string; client_seed?: string; nonce?: number };
  if (!seed.seed_id || !seed.server_seed) return null;
  return {
    seedId: seed.seed_id,
    serverSeed: seed.server_seed,
    serverSeedHash: seed.server_seed_hash ?? "",
    clientSeed: seed.client_seed ?? "",
    nonce: Number(seed.nonce ?? 0),
  };
}

/** The float stream for the seed's current nonce — the same construction as demo mode. */
export function liveStream(seed: LiveSeed): { nonce: number; source: FloatSource } {
  return {
    nonce: seed.nonce,
    source: fairFloatSource({ serverSeed: seed.serverSeed, clientSeed: seed.clientSeed, nonce: seed.nonce }),
  };
}

export interface LiveWallet {
  balance: number;
  locked: number;
}

export async function liveWallet(userId: string): Promise<LiveWallet> {
  const supabase = await getServerSupabase();
  if (!supabase) return { balance: 0, locked: 0 };
  const { data } = await supabase.from("wallets").select("balance, locked").eq("user_id", userId).maybeSingle();
  const w = (data ?? { balance: 0, locked: 0 }) as { balance: number; locked: number };
  return { balance: Number(w.balance), locked: Number(w.locked) };
}

export interface PlaceBetArgs {
  userId: string;
  game: string;
  seed: LiveSeed;
  stake: number;
  /** Game inputs + the client seed the outcome was computed with. */
  params: Record<string, unknown>;
  outcome: Record<string, unknown>;
  /** "settled" for instant games; "open" for a stateful round's first step. */
  state: "open" | "settled";
  payout: number;
  multiplier: number;
  idempotencyKey: string;
}

/** One bet, atomically — the RPC owns eligibility, caps, funds and the ledger. */
export async function placeBet(args: PlaceBetArgs): Promise<{ ok: true; betId: string } | { ok: false; error: string }> {
  const params = { ...args.params, client_seed: args.seed.clientSeed };
  const admin = getAdminSupabase();
  if (admin) {
    const { data, error } = await admin.rpc("arena_srv_place_bet", {
      p_user: args.userId,
      p_game: args.game,
      p_seed: args.seed.seedId,
      p_nonce: args.seed.nonce,
      p_stake: args.stake,
      p_params: params,
      p_outcome: args.outcome,
      p_state: args.state,
      p_payout: args.payout,
      p_multiplier: args.multiplier,
      p_idempotency_key: args.idempotencyKey,
    });
    if (error) return { ok: false, error: error.message };
    const bet = data as { bet_id?: string; id?: string };
    return { ok: true, betId: bet.bet_id ?? bet.id ?? "" };
  }
  // No service-role key: run the same SECURITY DEFINER RPC over the direct pool.
  // Postgres raises for a refused bet (bet_above_max, insufficient_funds, …);
  // this must come back as a refusal the table can show, never as a rejected
  // promise that escapes the server action.
  let out: { bet_id?: string; id?: string; message?: string; error?: string } | null = null;
  try {
    out = await callRpcRow<{ bet_id?: string; id?: string; message?: string; error?: string }>("arena_srv_place_bet", [
      args.userId, args.game, args.seed.seedId, args.seed.nonce, args.stake, JSON.stringify(params),
      JSON.stringify(args.outcome), args.state, args.payout, args.multiplier, args.idempotencyKey,
    ]);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "arena_unavailable" };
  }
  if (out == null) return { ok: false, error: "arena_unavailable" };
  if (out.error || out.message) return { ok: false, error: String(out.error ?? out.message) };
  return { ok: true, betId: out.bet_id ?? out.id ?? "" };
}

export interface RoundView {
  betId: string;
  game: string;
  stake: number;
  state: string;
  params: Record<string, unknown>;
  outcome: Record<string, unknown>;
  seed: LiveSeed;
  createdAt: string;
}

/** An open round with the plaintext seed it was dealt from, for replaying moves. */
export async function openRoundSecret(userId: string, betId: string): Promise<RoundView | { error: string }> {
  const admin = getAdminSupabase();
  let data: unknown = null;
  try {
    data = admin
      ? (await admin.rpc("arena_srv_round", { p_user: userId, p_bet: betId })).data
      : await callRpcRow("arena_srv_round", [userId, betId]);
  } catch {
    return { error: "round_not_found" };
  }
  if (!data) return { error: "round_not_found" };
  const r = data as { bet_id?: string; game?: string; state?: string; stake?: number; nonce?: number; params?: Record<string, unknown>; outcome?: Record<string, unknown>; seed_id?: string; server_seed?: string; server_seed_hash?: string; created_at?: string };
  if (!r.bet_id || !r.server_seed) return { error: "round_not_found" };
  return {
    betId: r.bet_id,
    game: r.game ?? "",
    stake: Number(r.stake ?? 0),
    state: r.state ?? "open",
    params: r.params ?? {},
    outcome: r.outcome ?? {},
    seed: {
      seedId: r.seed_id ?? "",
      serverSeed: r.server_seed,
      serverSeedHash: r.server_seed_hash ?? "",
      // The client seed rides in the bet's params (the RPC validates it there).
      clientSeed: String(r.params?.client_seed ?? ""),
      // The bet's own nonce — replaying with anything else walks a different
      // RNG stream and the round's layout diverges from what was dealt.
      nonce: Number(r.nonce ?? 0),
    },
    createdAt: r.created_at ?? new Date().toISOString(),
  };
}

export interface MoveArgs {
  userId: string;
  betId: string;
  /** Moves already recorded on the bet (this call appends exactly one). */
  movesSoFar: number;
  outcome: Record<string, unknown>;
  extraStake: number;
  state: "open" | "settled";
  payout: number;
  multiplier: number;
}

export async function applyMove(args: MoveArgs): Promise<{ ok: true } | { ok: false; error: string }> {
  const admin = getAdminSupabase();
  if (admin) {
    const { error } = await admin.rpc("arena_srv_round_move", {
      p_user: args.userId,
      p_bet: args.betId,
      p_moves: args.movesSoFar,
      p_outcome: args.outcome,
      p_extra_stake: args.extraStake,
      p_state: args.state,
      p_payout: args.payout,
      p_multiplier: args.multiplier,
    });
    if (error) return { ok: false, error: error.message };
    return { ok: true };
  }
  let out: { error?: string; message?: string } | null = null;
  try {
    out = await callRpcRow<{ error?: string; message?: string }>("arena_srv_round_move", [
      args.userId, args.betId, args.movesSoFar, JSON.stringify(args.outcome),
      args.extraStake, args.state, args.payout, args.multiplier,
    ]);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "arena_unavailable" };
  }
  if (out == null) return { ok: false, error: "arena_unavailable" };
  if (out.error || out.message) return { ok: false, error: String(out.error ?? out.message) };
  return { ok: true };
}

/** Seed-panel actions that run under the user's own JWT — no service role needed. */
export interface UserSeedView {
  serverSeedHash: string;
  clientSeed: string;
  nonce: number;
  createdAt: string;
}

export async function userSeedView(): Promise<UserSeedView | null> {
  const supabase = await getServerSupabase();
  if (!supabase) return null;
  const { data } = await supabase.rpc("arena_get_seed");
  const s = (data ?? null) as { server_seed_hash?: string; client_seed?: string; nonce?: number; created_at?: string } | null;
  if (!s) return null;
  return { serverSeedHash: s.server_seed_hash ?? "", clientSeed: s.client_seed ?? "", nonce: Number(s.nonce ?? 0), createdAt: s.created_at ?? new Date().toISOString() };
}

export async function userSetClientSeed(seed: string): Promise<string | null> {
  const supabase = await getServerSupabase();
  if (!supabase) return "The Arena activates once the Supabase project is connected.";
  const { error } = await supabase.rpc("arena_set_client_seed", { p_client_seed: seed });
  return error ? error.message : null;
}

export async function userRotateSeed(): Promise<{ seed: UserSeedView; revealed: { serverSeed: string; serverSeedHash: string; clientSeed: string; nonce: number; createdAt: string; revealedAt: string } } | { error: string }> {
  const supabase = await getServerSupabase();
  if (!supabase) return { error: "The Arena activates once the Supabase project is connected." };
  const { data, error } = await supabase.rpc("arena_rotate_seed");
  if (error) return { error: error.message };
  const r = data as { server_seed_hash?: string; client_seed?: string; nonce?: number; server_seed?: string; created_at?: string; revealed_at?: string };
  return {
    seed: { serverSeedHash: r.server_seed_hash ?? "", clientSeed: r.client_seed ?? "", nonce: Number(r.nonce ?? 0), createdAt: r.created_at ?? new Date().toISOString() },
    revealed: {
      serverSeed: r.server_seed ?? "",
      serverSeedHash: r.server_seed_hash ?? "",
      clientSeed: r.client_seed ?? "",
      nonce: Number(r.nonce ?? 0),
      createdAt: r.created_at ?? new Date().toISOString(),
      revealedAt: r.revealed_at ?? new Date().toISOString(),
    },
  };
}

/** Recent settled bets for the live feed (owner-read under RLS). */
export async function liveRecentBets(userId: string, limit = 12): Promise<Record<string, unknown>[]> {
  const supabase = await getServerSupabase();
  if (!supabase) return [];
  const { data } = await supabase
    .from("casino_bets")
    .select("id, stake, payout, multiplier, nonce, params, outcome, created_at, casino_games(slug)")
    .eq("user_id", userId)
    .eq("state", "settled")
    .order("created_at", { ascending: false })
    .limit(limit);
  return (data ?? []).map((row) => {
    const b = row as { id: string; stake: number; payout: number; multiplier: number; nonce: number; params: Record<string, unknown>; outcome: Record<string, unknown>; created_at: string; casino_games: { slug: string } | { slug: string }[] | null };
    const game = Array.isArray(b.casino_games) ? b.casino_games[0]?.slug : b.casino_games?.slug;
    return {
      id: b.id,
      game: game ?? "dice",
      stake: Number(b.stake),
      multiplier: Number(b.multiplier),
      payout: Number(b.payout),
      nonce: Number(b.nonce),
      createdAt: b.created_at,
      detail: { ...(b.outcome ?? {}), ...(b.params ?? {}) },
    };
  });
}
