"use server";

import type { PerpData } from "./perps-actions";
import { getPerpData } from "./perps-actions";
import { TRADING_CLASSES, type TradingClassId } from "@/lib/arena/trading";

/**
 * One trading class's desk: the same server-owned marks, positions and gates
 * as the perps desk, narrowed to that class's symbols. Nothing here computes
 * a price — it only filters what getPerpData already read under RLS.
 */
export async function getTradingDesk(classId: TradingClassId): Promise<PerpData> {
  const data = await getPerpData();
  const cls = TRADING_CLASSES.find((c) => c.id === classId);
  if (!cls) return { ...data, markets: [], open: [], closed: [] };
  const symbols = new Set(cls.markets.map((m) => m.symbol));
  return {
    ...data,
    markets: data.markets.filter((m) => symbols.has(m.symbol)),
    open: data.open.filter((p) => symbols.has(p.symbol)),
    closed: data.closed.filter((p) => symbols.has(p.symbol)),
  };
}
