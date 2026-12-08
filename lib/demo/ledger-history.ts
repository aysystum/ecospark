/**
 * The demo account's ledger history: about 30 days of entries that end
 * exactly at the demo wallet (balance 4,120, locked 350) and whose faucets
 * agree with the dashboard sparkline's story. Pure and clock-relative, so the
 * newest entries always land "today" and "yesterday".
 *
 * Every Spark-moving feature in demo mode (tasks, Learn, Arena, the shop,
 * cases, username changes) appends to a per-visitor copy of this list in
 * lib/demo/session.ts, so the wallet page shows one coherent account.
 */
import type { LedgerReason } from "@/lib/economy/ledger";

export interface DemoLedgerEntry {
  id: string;
  amount: number;
  lockedDelta: number;
  balanceAfter: number;
  lockedAfter: number;
  reason: LedgerReason;
  refType: string | null;
  /** Same-origin link for the thing behind the entry (task, course, bet, item). */
  refHref: string | null;
  /** Short human description of what the entry was for. */
  memo: string;
  createdAt: string;
  metadata: Record<string, unknown>;
}

type Row = [hoursAgo: number, reason: LedgerReason, amount: number, lockedDelta: number, memo: string, refType: string | null, href: string | null, meta?: Record<string, unknown>];

const H = 3_600_000;

/** Final state the history must end on (matches DEMO_VIEWER). */
export const DEMO_LEDGER_END = { balance: 4_120, locked: 350 } as const;

// Newest first. Amounts follow lib/economy: task values from the difficulty
// table (×1.5 on the daily bonus), the 7-day login calendar, course rewards by
// level, 3% Arena edge, case and shop prices from seed.sql.
const ROWS: Row[] = [
  [14, "task_verified", 30, 0, "Cook a fully plant-based dinner", "task", "/tasks?tab=completed", { co2_grams: 1_400, confidence: 0.94 }],
  [15, "daily_bonus", 20, 0, "Day 4 of the login calendar", "login", null],
  [26, "task_verified", 10, 0, "Lower your thermostat by 1°C for a day", "task", "/tasks?tab=completed", { co2_grams: 600 }],
  [31, "task_verified", 30, 0, "Walk a 20-minute errand", "task", "/tasks?tab=completed", { co2_grams: 1_300 }],
  [33, "bet_payout", 194, 0, "Dice: rolled 31.07 under 50.00", "bet", "/arena/fairness", { game: "dice", multiplier: 1.94 }],
  [33.01, "bet_stake", -100, 0, "Dice: 100 Spark under 50.00", "bet", "/arena/fairness", { game: "dice" }],
  [36, "task_verified", 10, 0, "Collect shower warm-up water for plants", "task", "/tasks?tab=completed", { co2_grams: 40, confidence: 0.91 }],
  [39, "daily_bonus", 15, 0, "Day 3 of the login calendar", "login", null],
  [46, "market_stake", 0, 150, "Stake on Yes: World Soil Day reaches 50,000 roots", "market", "/arena?tab=markets", { outcome: "yes" }],
  [53, "task_verified", 135, 0, "Swap one car trip for a bike or walk (1.5× bonus)", "task", "/tasks?tab=completed", { co2_grams: 2_100, confidence: 0.97, daily_bonus: true }],
  [58, "task_verified", 30, 0, "Quiz: what's in your electricity mix?", "task", "/tasks?tab=completed"],
  [63, "daily_bonus", 10, 0, "Day 2 of the login calendar", "login", null],
  [79, "task_verified", 30, 0, "Start or feed a compost bin", "task", "/tasks?tab=completed", { co2_grams: 500, confidence: 0.88 }],
  [84, "case_purchase", -750, 0, "Bronze Case: Seed Pop emote", "loot_box", "/rewards?tab=inventory", { result: "emote-sprout-pop" }],
  [87, "daily_bonus", 5, 0, "Day 1 of the login calendar", "login", null],
  [98, "task_verified", 60, 0, "Plant something", "task", "/tasks?tab=completed", { co2_grams: 800, confidence: 0.96 }],
  [104, "perp_margin", 0, 200, "Long RENEW, 200 Spark margin at 3×", "perp", "/arena?tab=perps", { symbol: "RENEW", leverage: 3 }],
  [122, "task_verified", 60, 0, "Refuse single-use plastic for a day", "task", "/tasks?tab=completed", { co2_grams: 250 }],
  [146, "leaderboard_prize", 300, 0, "Weekly board: finished 9th", "leaderboard", "/leaderboard", { rank: 9 }],
  [150, "streak_milestone", 100, 0, "7-day streak, again", "streak", null, { days: 21 }],
  [170, "learn_completed", 150, 0, "Course completed: Climate, Clearly", "course", "/learn/climate-foundations", { score: 100 }],
  [170.01, "quiz_perfect", 37, 0, "Perfect quiz: Climate, Clearly", "course", "/learn/climate-foundations"],
  [175, "task_verified", 30, 0, "Run the dishwasher only when full", "task", "/tasks?tab=completed", { co2_grams: 300 }],
  [194, "task_verified", 90, 0, "Take public transport instead of a ride (1.5× bonus)", "task", "/tasks?tab=completed", { co2_grams: 1_700, daily_bonus: true }],
  [218, "task_verified", 135, 0, "Swap one car trip for a bike or walk (1.5× bonus)", "task", "/tasks?tab=completed", { co2_grams: 2_100, confidence: 0.97 }],
  [242, "bet_stake", -50, 0, "Plinko: 50 Spark, 12 rows, medium risk", "bet", "/arena/fairness", { game: "plinko" }],
  [242.5, "bet_payout", 75, 0, "Plinko: landed on 1.5×", "bet", "/arena/fairness", { game: "plinko", multiplier: 1.5 }],
  [266, "task_verified", 60, 0, "Pick up 10 pieces of litter", "task", "/tasks?tab=completed", { co2_grams: 90 }],
  [290, "reward_purchase", -1_500, 0, "Shop: Tidewire frame", "reward", "/rewards?tab=inventory", { item: "frame-tidewire" }],
  [314, "task_verified", 120, 0, "Fix a running toilet", "task", "/tasks?tab=completed", { co2_grams: 1_200, confidence: 0.92 }],
  [338, "task_verified", 30, 0, "Line-dry a full load of laundry", "task", "/tasks?tab=completed", { co2_grams: 1_800, confidence: 0.95 }],
  [362, "bet_stake", -200, 0, "Limbo: 200 Spark at 2.00×", "bet", "/arena/fairness", { game: "limbo" }],
  [386, "task_verified", 250, 0, "Join a local clean-up", "task", "/tasks?tab=completed", { co2_grams: 1_500 }],
  [410, "username_change", -2_500, 0, "Username changed to riya_grows", "profile", "/settings#account"],
  [458, "task_verified", 60, 0, "Plan a meat-free day", "task", "/tasks?tab=completed", { co2_grams: 3_600 }],
  [506, "streak_milestone", 100, 0, "7-day streak", "streak", null, { days: 7 }],
  [554, "task_verified", 120, 0, "Repair something instead of replacing it", "task", "/tasks?tab=completed", { co2_grams: 3_000 }],
  [602, "task_verified", 60, 0, "Switch one bulb to LED", "task", "/tasks?tab=completed", { co2_grams: 2_400 }],
  [650, "achievement", 250, 0, "Achievement: Green Thumb", "achievement", null, { slug: "green-thumb" }],
  [698, "task_verified", 90, 0, "Walk a 20-minute errand (1.5× bonus)", "task", "/tasks?tab=completed", { co2_grams: 1_300 }],
];

/**
 * Builds the history newest-first with running balances that end exactly at
 * DEMO_LEDGER_END. The oldest line is an opening balance that absorbs
 * everything before the visible window, so Σ amounts = balance + locked holds.
 */
export function demoLedgerHistory(now: number): DemoLedgerEntry[] {
  // Walk backwards from the known end state.
  let balance: number = DEMO_LEDGER_END.balance;
  let locked: number = DEMO_LEDGER_END.locked;
  const out: DemoLedgerEntry[] = [];
  ROWS.forEach(([hoursAgo, reason, amount, lockedDelta, memo, refType, href, meta], i) => {
    out.push({
      id: `dl${String(i).padStart(3, "0")}`,
      amount,
      lockedDelta,
      balanceAfter: balance,
      lockedAfter: locked,
      reason,
      refType,
      refHref: href,
      memo,
      createdAt: new Date(now - hoursAgo * H).toISOString(),
      metadata: meta ?? {},
    });
    // Undo this entry to get the state before it (post_ledger: balance += amount − lockedDelta).
    balance -= amount - lockedDelta;
    locked -= lockedDelta;
  });
  // Opening balance for everything older than the window.
  out.push({
    id: "dl-open",
    amount: balance + locked,
    lockedDelta: locked,
    balanceAfter: balance,
    lockedAfter: locked,
    reason: "migration_baseline",
    refType: null,
    refHref: null,
    memo: "Balance carried in from earlier activity",
    createdAt: new Date(now - 720 * H).toISOString(),
    metadata: {},
  });
  return out;
}
