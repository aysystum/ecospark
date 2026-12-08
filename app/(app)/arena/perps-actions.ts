"use server";

import { z } from "zod";
import { rateLimit } from "@/lib/auth/guards";
import { isDemoMode } from "@/lib/env";
import { friendlyError } from "@/lib/settings/errors";
import { getServerSupabase } from "@/lib/supabase/server";
import { PERP_MAX_LEVERAGE, PERP_MIN_LEVERAGE } from "@/lib/arena/perps";
import { TRADING_CLASSES } from "@/lib/arena/trading";

/**
 * The perps desk write path (§20.5). Opening and closing run through the
 * user-callable SECURITY DEFINER RPCs — the entry and exit prices are the
 * server's stored marks, never numbers this file computes. Tier gates
 * (Canopy+) are enforced again inside the RPC.
 */

export interface PerpMarketView {
  id: string;
  symbol: string;
  name: string;
  /** Asset class: index, forex, metal, equity or crypto. */
  kind: string;
  price: number;
  prevPrice: number;
  updatedAt: string;
}

export interface PerpPositionView {
  id: string;
  symbol: string;
  side: "long" | "short";
  margin: number;
  leverage: number;
  notional: number;
  entryPrice: number;
  liqPrice: number;
  markPrice: number;
  unrealisedPnl: number;
  takeProfit: number | null;
  stopLoss: number | null;
  state: string;
  openedAt: string;
  closedAt: string | null;
  realisedPnl: number | null;
  exitPrice: number | null;
}

export interface PerpData {
  mode: "live" | "demo";
  markets: PerpMarketView[];
  open: PerpPositionView[];
  closed: PerpPositionView[];
  eligible: boolean;
  gateReason: string | null;
  balance: number;
}

const PERP_ERRORS: Record<string, string> = {
  not_authenticated: "Sign in to trade.",
  tier_gate: "Perpetual futures unlock at Canopy (tier 3).",
  price_stale: "The oracle is catching up — try again in a moment.",
  position_not_found: "That position is already gone.",
  position_closed: "That position already closed.",
  insufficient_funds: "Not enough spendable Spark for that margin.",
  invalid_leverage: "Leverage must sit between 1× and 25×.",
  invalid_take_profit: "That take-profit is on the wrong side of the mark.",
  invalid_stop_loss: "That stop-loss is beyond the liquidation price.",
  market_disabled: "That market isn't trading right now.",
  bet_below_min: "Margin is below the 10 Spark minimum.",
  bet_above_max: "Margin is above your tier's cap.",
};

function friendlyPerpError(message: string): string {
  const known = Object.keys(PERP_ERRORS).find((k) => message.includes(k));
  return known ? PERP_ERRORS[known] : "The desk refused that order. Try again in a moment.";
}

export async function getPerpData(): Promise<PerpData> {
  if (isDemoMode) return demoPerpData();

  const supabase = await getServerSupabase();
  const { data: auth } = (await supabase?.auth.getUser()) ?? { data: { user: null } };
  if (!supabase || !auth.user) {
    return { mode: "live", markets: [], open: [], closed: [], eligible: false, gateReason: "Sign in to trade.", balance: 0 };
  }

  const [marketsRes, positionsRes, profileRes, walletRes] = await Promise.all([
    supabase.from("markets").select("id, symbol, name, kind, price, prev_price, updated_at").eq("enabled", true).order("symbol"),
    supabase
      .from("perp_positions")
      .select("*, markets!inner(symbol)")
      .eq("user_id", auth.user.id)
      .order("opened_at", { ascending: false })
      .limit(40),
    supabase.rpc("get_my_profile"),
    supabase.from("wallets").select("balance, locked").eq("user_id", auth.user.id).maybeSingle(),
  ]);

  const profile = (profileRes.data ?? null) as { tier?: number } | null;
  const tier = Number(profile?.tier ?? 0);
  const eligible = tier >= 3;
  const rows = (positionsRes.data ?? []) as Record<string, unknown>[];

  const map = (r: Record<string, unknown>): PerpPositionView => ({
    id: String(r.id),
    symbol: String((r.markets as { symbol: string } | null)?.symbol ?? "?"),
    side: r.side === "short" ? "short" : "long",
    margin: Number(r.margin ?? 0),
    leverage: Number(r.leverage ?? 1),
    notional: Number(r.notional ?? 0),
    entryPrice: Number(r.entry_price ?? 0),
    liqPrice: Number(r.liq_price ?? 0),
    markPrice: Number(r.mark_price ?? 0),
    unrealisedPnl: Number(r.unrealised_pnl ?? 0),
    takeProfit: r.take_profit == null ? null : Number(r.take_profit),
    stopLoss: r.stop_loss == null ? null : Number(r.stop_loss),
    state: String(r.state ?? "open"),
    openedAt: String(r.opened_at ?? ""),
    closedAt: r.closed_at == null ? null : String(r.closed_at),
    realisedPnl: r.realised_pnl == null ? null : Number(r.realised_pnl),
    exitPrice: r.exit_price == null ? null : Number(r.mark_price),
  });

  return {
    mode: "live",
    markets: ((marketsRes.data ?? []) as Record<string, unknown>[]).map((m) => ({
      id: String(m.id),
      symbol: String(m.symbol),
      name: String(m.name),
      kind: String(m.kind ?? "index"),
      price: Number(m.price ?? 0),
      prevPrice: Number(m.prev_price ?? m.price ?? 0),
      updatedAt: String(m.updated_at ?? ""),
    })),
    open: rows.filter((r) => r.state === "open").map(map),
    closed: rows.filter((r) => r.state !== "open").map(map),
    eligible,
    gateReason: eligible ? null : "Perpetual futures unlock at Canopy (tier 3). Predictions and the casino games are open at your tier.",
    balance: Number((walletRes.data as { balance: number } | null)?.balance ?? 0),
  };
}

const openSchema = z.object({
  marketId: z.string().uuid(),
  side: z.enum(["long", "short"]),
  margin: z.number().int().min(10),
  leverage: z.number().int().min(PERP_MIN_LEVERAGE).max(PERP_MAX_LEVERAGE),
  takeProfit: z.number().positive().nullable().optional(),
  stopLoss: z.number().positive().nullable().optional(),
});

export type PerpOk = { ok: true; position: PerpPositionView | null; balance: number };
export type PerpFail = { ok: false; error: string };

export async function openPerpAction(input: unknown): Promise<PerpOk | PerpFail> {
  const parsed = openSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "That order didn't parse — check margin and leverage." };
  if (isDemoMode) return { ok: false, error: "Perps trade live when a backend is connected. The Arena casino is open in demo." };

  const supabase = await getServerSupabase();
  const { data: auth } = (await supabase?.auth.getUser()) ?? { data: { user: null } };
  if (!supabase || !auth.user) return { ok: false, error: friendlyError("not_authenticated") };
  if (!rateLimit(`perp:${auth.user.id}`, 20, 60_000).ok) return { ok: false, error: friendlyError("rate_limited") };

  const d = parsed.data;
  const r = await supabase.rpc("arena_open_perp", {
    p_market: d.marketId,
    p_side: d.side,
    p_margin: d.margin,
    p_leverage: d.leverage,
    p_take_profit: d.takeProfit ?? null,
    p_stop_loss: d.stopLoss ?? null,
  });
  if (r.error) return { ok: false, error: friendlyPerpError((r.error as { message?: string }).message ?? "") };
  const pos = r.data as Record<string, unknown> | null;
  return {
    ok: true,
    position: pos ? positionFromJson(pos) : null,
    balance: Number(pos?.balance ?? 0),
  };
}

export async function closePerpAction(positionId: string): Promise<PerpOk | PerpFail> {
  if (!z.string().uuid().safeParse(positionId).success) return { ok: false, error: "That position reference is malformed." };
  if (isDemoMode) return { ok: false, error: "Perps trade live when a backend is connected." };

  const supabase = await getServerSupabase();
  const { data: auth } = (await supabase?.auth.getUser()) ?? { data: { user: null } };
  if (!supabase || !auth.user) return { ok: false, error: friendlyError("not_authenticated") };
  if (!rateLimit(`perp:${auth.user.id}`, 30, 60_000).ok) return { ok: false, error: friendlyError("rate_limited") };

  const r = await supabase.rpc("arena_close_perp", { p_position: positionId });
  if (r.error) return { ok: false, error: friendlyPerpError((r.error as { message?: string }).message ?? "") };
  const pos = r.data as Record<string, unknown> | null;
  return { ok: true, position: pos ? positionFromJson(pos) : null, balance: Number(pos?.balance ?? 0) };
}

function positionFromJson(pos: Record<string, unknown>): PerpPositionView {
  return {
    id: String(pos.id),
    symbol: String(pos.symbol ?? "?"),
    side: pos.side === "short" ? "short" : "long",
    margin: Number(pos.margin ?? 0),
    leverage: Number(pos.leverage ?? 1),
    notional: Number(pos.notional ?? 0),
    entryPrice: Number(pos.entry_price ?? 0),
    liqPrice: Number(pos.liq_price ?? 0),
    markPrice: Number(pos.mark_price ?? 0),
    unrealisedPnl: Number(pos.unrealised_pnl ?? 0),
    takeProfit: pos.take_profit == null ? null : Number(pos.take_profit),
    stopLoss: pos.stop_loss == null ? null : Number(pos.stop_loss),
    state: String(pos.state ?? "open"),
    openedAt: String(pos.opened_at ?? ""),
    closedAt: pos.closed_at == null ? null : String(pos.closed_at),
    realisedPnl: pos.realised_pnl == null ? null : Number(pos.realised_pnl),
    exitPrice: pos.exit_price == null ? null : Number(pos.mark_price),
  };
}

/* ── Demo fixtures ───────────────────────────────────────────────────────── */

function demoPerpData(): PerpData {
  const now = new Date().toISOString();
  // Every class the lobby advertises, not just the eco indices: a card that
  // opens onto "this desk is warming up" is a dead end, and in demo there is
  // no oracle to warm it up with.
  const classes = TRADING_CLASSES.flatMap((c) => c.markets.map((m) => ({ ...m, kind: c.id })));
  return {
    mode: "demo",
    markets: [
      { id: "demo-renew", symbol: "RENEW", name: "Renewable Capacity Index", kind: "index", price: 100, prevPrice: 99.6, updatedAt: now },
      { id: "demo-carbon", symbol: "CARBON", name: "Carbon Price Index", kind: "index", price: 85, prevPrice: 85.4, updatedAt: now },
      { id: "demo-biodiv", symbol: "BIODIV", name: "Biodiversity Index", kind: "index", price: 50, prevPrice: 50.1, updatedAt: now },
      ...classes.map((m) => ({
        id: `demo-${m.symbol.toLowerCase()}`,
        symbol: m.symbol,
        name: m.name,
        kind: m.kind,
        price: m.basePrice,
        prevPrice: m.basePrice,
        updatedAt: now,
      })),
    ],
    open: [],
    closed: [],
    eligible: true,
    gateReason: null,
    balance: 4_120,
  };
}
