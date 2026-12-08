/**
 * Public Arena view models — the shapes the server actions return and the
 * client renders. Pure types and display helpers only: safe for the client
 * bundle, unlike lib/arena/demo.ts which holds the seed secrets.
 */

export type ArenaGameId = "dice" | "limbo" | "crash" | "mines" | "plinko" | "hilo" | "keno" | "tower" | "wheel" | "blackjack";

export interface ArenaWallet {
  balance: number;
  locked: number;
}

/** One settled bet, with everything needed to replay the outcome visually. */
export interface ArenaBetView {
  id: string;
  game: ArenaGameId;
  stake: number;
  multiplier: number;
  /** Total returned (0 on a loss, stake on a push). */
  payout: number;
  nonce: number;
  createdAt: string;
  detail: Record<string, unknown>;
}

export interface ArenaSeedPublic {
  serverSeedHash: string;
  clientSeed: string;
  nonce: number;
  createdAt: string;
}

export interface ArenaSeedRevealed extends ArenaSeedPublic {
  serverSeed: string;
  revealedAt: string;
}

export interface ArenaStatsView {
  wagered: number;
  won: number;
  plays: number;
  net: number;
  bestWin: number;
  worstLoss: number;
  /** Share of stakes returned this session, % — the user-facing RTP. */
  sessionRtp: number | null;
}

/** Everything the /arena page needs at load. */
export interface ArenaPageData {
  mode: "live" | "demo";
  eligible: boolean;
  gateReason: "tier" | "excluded" | null;
  balance: ArenaWallet;
  maxBet: number;
  seed: ArenaSeedPublic;
  stats: ArenaStatsView;
  bets: ArenaBetView[];
  revealed: ArenaSeedRevealed[];
  /** An open crash round to resume, if any. */
  crash: CrashOpenView | null;
  /** Open stateful rounds to resume, if any. */
  openRounds: { game: "mines" | "tower" | "hilo" | "blackjack"; roundId: string; view: Record<string, unknown> }[];
  reminder: boolean;
}

/* ── Per-round public views (secrets stripped) ─────────────────────────── */

export interface CrashOpenView {
  roundId: string;
  stake: number;
  startedAt: number;
  autoCashOut: number | null;
}

export interface CrashSettledView {
  win: boolean;
  crashPoint: number;
  cashOut: number | null;
  multiplier: number;
  payout: number;
}

export interface MinesView {
  roundId: string;
  stake: number;
  mineCount: number;
  revealed: number[];
  status: "active" | "busted" | "cashed_out";
  /** Multiplier the next safe reveal would reach. */
  nextMultiplier: number | null;
  /** What the gems already revealed are worth right now (1× before any). */
  currentMultiplier: number;
  /** Settled only: all mine positions, public once the round is over. */
  mines: number[] | null;
  hitMine: number | null;
  multiplier: number;
  payout: number;
}

export interface TowerView {
  roundId: string;
  stake: number;
  difficulty: string;
  /** Tiles picked on each climbed row, in order. */
  picks: number[];
  status: "active" | "busted" | "cashed_out";
  multiplier: number;
  payout: number;
  /** Settled only: the trap tile of every row. */
  traps: number[][] | null;
}

export interface HiloStepView {
  guess: "higher" | "lower";
  card: number;
  outcome: "win" | "push" | "lose";
  winChance: number;
}

export interface HiloView {
  roundId: string;
  stake: number;
  currentCard: number;
  history: HiloStepView[];
  wins: number;
  status: "active" | "busted" | "cashed_out";
  /** Cumulative multiplier reached so far (before a further guess). */
  multiplier: number;
  odds: { higher: { legal: boolean; winChance: number; multiplier: number }; lower: { legal: boolean; winChance: number; multiplier: number } };
  payout: number;
}

export interface BlackjackHandView {
  cards: number[];
  stake: number;
  doubled: boolean;
  fromSplit: boolean;
  done: boolean;
  outcome: "blackjack" | "win" | "push" | "lose" | null;
}

export interface BlackjackView {
  roundId: string;
  baseStake: number;
  totalStake: number;
  hands: BlackjackHandView[];
  active: number;
  /** Dealer's upcard during play; the full hand once settled. */
  dealer: number[];
  phase: "player" | "settled";
  legal: ("hit" | "stand" | "double" | "split")[];
  payout: number;
}

/** Uniform action result: a refusal never throws, it explains. */
export type ArenaActionResult<T> = { ok: true; balance: ArenaWallet; reminder: boolean; bet?: ArenaBetView; } & Partial<T> | { ok: false; error: string };

/* ── Display helpers (client + server) ──────────────────────────────────── */

export const GAME_META: Record<ArenaGameId, { label: string; blurb: string; accent: string }> = {
  dice: { label: "Dice", blurb: "Roll under or over. The purest read of the 3% edge.", accent: "#46f0a0" },
  limbo: { label: "Limbo", blurb: "Name any target up to a million. Beat it and it pays.", accent: "#4fc3f7" },
  crash: { label: "Crash", blurb: "The curve climbs until it doesn't. Exit before the break.", accent: "#ffc24b" },
  mines: { label: "Mines", blurb: "Twenty-five tiles, your number of mines. Cash out any time.", accent: "#b8f56a" },
  plinko: { label: "Plinko", blurb: "Drop through the pegs into a paytable that mirrors the maths.", accent: "#a78bfa" },
  hilo: { label: "Hi-Lo", blurb: "One deck, one card at a time. Ties push.", accent: "#ff8fab" },
  keno: { label: "Keno", blurb: "Pick up to ten of forty. Ten are drawn.", accent: "#f7b267" },
  tower: { label: "Tower", blurb: "Eight rows. One safe tile is enough — the top pays 24.86×.", accent: "#67e8f9" },
  wheel: { label: "Wheel", blurb: "Ten to fifty segments, three risk shapes.", accent: "#fbbf24" },
  blackjack: { label: "Blackjack", blurb: "Six decks, stands on soft 17, pays 3:2.", accent: "#e2e8f0" },
};

export function gameLabel(game: ArenaGameId): string {
  return GAME_META[game].label;
}

/** The multiplier text a bet shows, e.g. "1.94×" or "—". */
export function multiplierText(multiplier: number): string {
  if (multiplier <= 0) return "—";
  return `${multiplier >= 100 ? multiplier.toFixed(0) : multiplier.toFixed(2)}×`;
}
