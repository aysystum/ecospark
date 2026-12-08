"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "motion/react";
import { ArrowLeft, Loader2, ShieldCheck, Swords, Timer } from "lucide-react";
import type { ArenaGameId, ArenaPageData } from "@/lib/arena/views";
import { GAME_META } from "@/lib/arena/views";
import type { TradingClassId, TradingClassView } from "@/lib/arena/trading";
import { formatSpark } from "@/lib/economy/format";
import { Button } from "@/components/ui/Button";
import { SparkIcon } from "@/components/ui/SparkIcon";
import { useArenaStore } from "./arenaStore";
import { ArenaToast, BetFeed, SoundToggle, useArenaSound } from "./bits";
import { ArenaHub } from "./ArenaHub";
import { DiceGame, LimboGame } from "./DiceLimboMines";
import { CrashGame } from "./games/CrashStake";
import { MinesGame } from "./games/MinesStake";
import { PlinkoGame } from "./games/PlinkoStake";
import { HiloGame } from "./PlinkoHilo";
import { BlackjackGame, KenoGame, TowerGame, WheelGame } from "./KenoTowerWheelBlackjack";
import { FairnessPanel } from "./FairnessPanel";
import { SessionPnl } from "./SessionPnl";
import { TradingTerminal } from "./TradingTerminal";
import { getTradingDesk } from "@/app/(app)/arena/trading-actions";
import type { PerpData } from "@/app/(app)/arena/perps-actions";

/**
 * The Arena shell (§20), rebuilt as a Stake-style lobby: a wall of game
 * cards and a trading floor, both opening in place — no page hop, no stat bar
 * across the top. Session maths lives in the floating P&L popover, which
 * reads the same settled bets and trades the rest of the page does. Every
 * number the user sees arrived from a server action; nothing here computes an
 * outcome.
 */

type View = { kind: "lobby" } | { kind: "game"; id: ArenaGameId } | { kind: "trading"; meta: TradingClassView; initial: PerpData };

export function ArenaView({ initial, trading }: { initial: ArenaPageData; trading: TradingClassView[] }) {
  const hydrate = useArenaStore((s) => s.hydrate);
  const [view, setView] = useState<View>({ kind: "lobby" });
  const [loadingClass, setLoadingClass] = useState<TradingClassId | null>(null);
  const [, startTransition] = useTransition();
  const sound = useArenaSound();
  const storeBalance = useArenaStore((s) => s.balance);
  const storeLocked = useArenaStore((s) => s.locked);
  const hydrated = useArenaStore((s) => s.hydrated);
  const mode = initial.mode;

  // Hydrate in an effect, never during render: the store is a module
  // singleton, so a render-phase write would leak one request's session into
  // the next one on the server. Until it runs, the server payload is the
  // source of truth for the header.
  useEffect(() => {
    hydrate(initial);
  }, [hydrate, initial]);

  useEffect(() => {
    useArenaStore.setState({ error: null });
  }, [view]);

  const balance = hydrated ? storeBalance : initial.balance.balance;
  const locked = hydrated ? storeLocked : initial.balance.locked;

  const game = view.kind === "game" ? view.id : null;
  const Game = useMemo(
    () =>
      game
        ? ({ dice: DiceGame, limbo: LimboGame, crash: CrashGame, mines: MinesGame, plinko: PlinkoGame, hilo: HiloGame, keno: KenoGame, tower: TowerGame, wheel: WheelGame, blackjack: BlackjackGame })[game]
        : null,
    [game],
  );

  if (!initial.eligible) {
    return <GateCard reason={initial.gateReason} mode={mode} />;
  }

  function openGame(id: ArenaGameId) {
    setView({ kind: "game", id });
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function openClass(id: TradingClassId) {
    const meta = trading.find((c) => c.id === id);
    if (!meta || loadingClass) return;
    setLoadingClass(id);
    startTransition(async () => {
      const data = await getTradingDesk(id);
      setView({ kind: "trading", meta, initial: data });
      setLoadingClass(null);
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
  }

  return (
    <div className="mx-auto max-w-[1400px] px-4 pb-28 pt-6 md:px-6">
      {/* Header — identity, wallet, sound. No RTP or net bar; the popover owns that. */}
      <div className="glass grain relative overflow-hidden rounded-3xl p-4 md:p-5">
        <div aria-hidden className="absolute -right-32 -top-32 size-80 rounded-full bg-accent/10 blur-3xl" />
        <div className="relative flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            {view.kind === "lobby" ? (
              <span className="grid size-11 place-items-center rounded-2xl border border-line-strong bg-ink-2 text-accent shadow-[0_0_36px_-10px_var(--accent-glow)]">
                <Swords className="size-5" aria-hidden />
              </span>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setView({ kind: "lobby" });
                  window.scrollTo({ top: 0, behavior: "smooth" });
                }}
                className="flex items-center gap-1.5 rounded-2xl border border-line-strong bg-ink-2 px-3 py-2.5 text-xs font-semibold text-text-2 transition-colors hover:border-accent/40 hover:text-text-1"
              >
                <ArrowLeft className="size-3.5" aria-hidden /> Lobby
              </button>
            )}
            <div>
              <h1 className="font-display text-xl font-semibold tracking-tight md:text-2xl">
                {view.kind === "lobby" ? "The Arena" : view.kind === "game" ? GAME_META[view.id].label : "Trading floor"}
              </h1>
              <p className="text-[0.6875rem] text-text-3">
                {view.kind === "lobby"
                  ? "Games and markets · earned Spark only"
                  : view.kind === "game"
                    ? GAME_META[view.id].blurb
                    : `${view.meta.label} · ${view.meta.markets.length} markets · up to 25× · settled server-side`}
                {mode === "demo" && (
                  <span className="ml-1.5 rounded bg-white/10 px-1.5 py-0.5 text-[0.5625rem] font-semibold uppercase tracking-wider text-text-2">demo</span>
                )}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {locked > 0 && (
              <span className="tabular hidden rounded-xl border border-line bg-ink-2 px-3 py-2 text-xs text-text-2 sm:block">
                <Timer className="mr-1 inline size-3.5" aria-hidden /> {formatSpark(locked)} locked
              </span>
            )}
            <div className="flex items-center gap-2 rounded-xl border border-line-strong bg-ink-2 px-3.5 py-2">
              <SparkIcon className="size-4" aria-hidden />
              <span className="tabular font-display text-base font-semibold text-[var(--spark)] md:text-lg">{formatSpark(balance)}</span>
            </div>
            <SoundToggle on={sound.on} onToggle={sound.toggle} />
          </div>
        </div>
      </div>

      <AnimatePresence mode="wait" initial={false}>
        {loadingClass ? (
          <motion.div key={`loading-${loadingClass}`} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="mt-6">
            <div className="glass grain grid h-72 place-items-center rounded-3xl">
              <span className="flex items-center gap-2 text-sm text-text-2">
                <Loader2 className="size-4 animate-spin text-accent" aria-hidden /> Opening {trading.find((c) => c.id === loadingClass)?.label ?? "desk"}…
              </span>
            </div>
          </motion.div>
        ) : view.kind === "lobby" ? (
          <motion.div key="lobby" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.2 }} className="mt-6">
            <ArenaHub trading={trading} onPlay={openGame} onTrade={openClass} />
            <div className="mt-10 grid gap-5 lg:grid-cols-2">
              <section aria-label="Live feed" className="glass grain rounded-3xl p-4">
                <h2 className="mb-3 text-xs font-semibold uppercase tracking-[0.16em] text-text-3">Live wins</h2>
                <BetFeed />
              </section>
              <section aria-label="Fairness" className="glass grain rounded-3xl p-4">
                <h2 className="mb-3 text-xs font-semibold uppercase tracking-[0.16em] text-text-3">Provably fair</h2>
                <FairnessPanel />
              </section>
            </div>
          </motion.div>
        ) : view.kind === "game" && Game ? (
          <motion.div key={`game-${view.id}`} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.22 }} className="mt-6">
            <Game />
            <div className="mt-6 grid gap-5 lg:grid-cols-2">
              <section aria-label="Bet feed" className="glass grain rounded-3xl p-4">
                <h2 className="mb-3 text-xs font-semibold uppercase tracking-[0.16em] text-text-3">Live feed</h2>
                <BetFeed />
              </section>
              <section aria-label="Fairness" className="glass grain rounded-3xl p-4">
                <h2 className="mb-3 text-xs font-semibold uppercase tracking-[0.16em] text-text-3">Fairness</h2>
                <FairnessPanel />
              </section>
            </div>
          </motion.div>
        ) : view.kind === "trading" ? (
          <motion.div key={`trading-${view.meta.id}`} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.22 }} className="mt-5">
            <TradingTerminal meta={view.meta} initial={view.initial} />
          </motion.div>
        ) : null}
      </AnimatePresence>

      <ArenaToast />
      {view.kind === "game" && <SessionReminder />}
      <SessionPnl />
    </div>
  );
}

/** §20.2: a gentle nudge after long sessions, dismissible, never blocking. */
function SessionReminder() {
  const stats = useArenaStore((s) => s.stats);
  // Derived, not effected: due at every 40th play, until dismissed at that mark.
  const due = stats.plays > 0 && stats.plays % 40 === 0;
  const [dismissedAt, setDismissedAt] = useState(0);
  const shown = due && dismissedAt !== stats.plays;
  return (
    <AnimatePresence>
      {shown && (
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0 }}
          role="status"
          className="fixed bottom-6 left-1/2 z-40 w-[min(20rem,calc(100vw-2rem))] -translate-x-1/2 rounded-2xl border border-line-strong bg-ink-2/95 p-4 text-sm text-text-2 shadow-2xl backdrop-blur-xl"
        >
          <p className="font-semibold text-text-1">Been at the table a while</p>
          <p className="mt-1 text-xs leading-relaxed">
            Spark only comes from real action — the Arena can&apos;t mint it. A break costs you nothing the tasks won&apos;t refund.
          </p>
          <div className="mt-3 flex gap-2">
            <button type="button" onClick={() => setDismissedAt(stats.plays)} className="rounded-lg border border-line px-3 py-1.5 text-xs font-medium hover:bg-white/5">
              Keep playing
            </button>
            <Link href="/tasks" className="rounded-lg bg-accent px-3 py-1.5 text-xs font-bold text-[var(--accent-ink)] hover:brightness-110">
              Do a task instead
            </Link>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function GateCard({ reason, mode }: { reason: "tier" | "excluded" | null; mode: "live" | "demo" }) {
  return (
    <div className="mx-auto max-w-2xl px-4 py-20">
      <div className="glass grain relative overflow-hidden rounded-[32px] p-10 text-center">
        <div aria-hidden className="absolute -top-24 left-1/2 size-72 -translate-x-1/2 rounded-full bg-accent/10 blur-3xl" />
        <span className="relative mx-auto grid size-16 place-items-center rounded-2xl border border-line-strong bg-ink-2 text-accent">
          <ShieldCheck className="size-8" aria-hidden />
        </span>
        <h1 className="relative mt-6 font-display text-3xl font-semibold tracking-tight">
          {reason === "excluded" ? "The Arena is paused on this account" : "The Arena opens at Sapling"}
        </h1>
        <p className="relative mx-auto mt-4 max-w-md text-sm leading-relaxed text-text-2">
          {reason === "excluded"
            ? "You chose a break, and it holds. Tasks, courses and the shop are all still yours — the tables will be waiting when the break ends."
            : "Every chip on these tables is earned by verified real-world action, so the door opens once you've earned 1,000 lifetime Spark — about a week of honest tasks."}
        </p>
        <div className="relative mt-8 flex justify-center gap-3">
          <Button asChild>
            <Link href="/tasks">Earn Spark</Link>
          </Button>
          <Button asChild variant="secondary">
            <Link href="/leaderboard">See the climb</Link>
          </Button>
        </div>
        {mode === "demo" && <p className="relative mt-6 text-xs text-text-3">This demo account is already Grove tier in a live session.</p>}
      </div>
    </div>
  );
}
