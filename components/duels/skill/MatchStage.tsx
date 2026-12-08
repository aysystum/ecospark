"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { ArrowLeft, Award, Flame, RotateCcw, Volume2, VolumeX, X } from "lucide-react";
import { cn } from "@/lib/cn";
import { rankOf, ratingDelta, RIVAL_RATING, useSkillRecord } from "./store";
import { DIFFICULTY_LABEL, rivalFor } from "./rival";
import { useMuted } from "./useMuted";
import type { Difficulty, GameMeta, GameProps, HudState, MatchResult, SkillGameId } from "./types";
import { TapRush } from "./games/TapRush";
import { Reaction } from "./games/Reaction";
import { CoinToss } from "./games/CoinToss";
import { RockPaperScissors } from "./games/RockPaperScissors";
import { Precision } from "./games/Precision";
import { Memory } from "./games/Memory";
import { ChessDuel } from "./games/Chess";

/** The immersive full-bleed match surface. Mounted from the duels lobby. */
export function MatchStage({
  meta,
  difficulty,
  onClose,
}: {
  meta: GameMeta;
  difficulty: Difficulty;
  onClose: () => void;
}) {
  const [result, setResult] = useState<MatchResult | null>(null);
  const [round, setRound] = useState(0);
  const [hud, setHud] = useState<HudState>({ mine: "0", theirs: "0", status: "Ready" });
  const [confirmExit, setConfirmExit] = useState(false);
  const [delta, setDelta] = useState(0);

  const { muted, toggle: toggleMute } = useMuted();
  const { record, commit } = useSkillRecord();
  const rival = rivalFor(meta.id, difficulty);
  const committed = useRef(false);

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  const current = record[meta.id];
  const rating = current.rating;

  const finish = useCallback(
    (r: MatchResult) => {
      setResult(r);
      const d = ratingDelta(rating, RIVAL_RATING[difficulty], r.outcome);
      setDelta(d);
      if (!committed.current) {
        committed.current = true;
        commit(meta.id, r.outcome, r.myScore, d);
      }
    },
    [commit, difficulty, meta.id, rating],
  );

  const requestClose = useCallback(() => {
    if (result) onClose();
    else setConfirmExit(true);
  }, [onClose, result]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        requestClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [requestClose]);

  const rematch = useCallback(() => {
    setResult(null);
    setDelta(0);
    setHud({ mine: "0", theirs: "0", status: "Ready" });
    setRound((r) => r + 1);
    committed.current = false;
  }, []);

  // The stage only exists after a click, so it never renders on the server.
  if (typeof document === "undefined") return null;

  const rank = rankOf(rating);
  const newRating = Math.max(600, rating + delta);
  const newRank = rankOf(newRating);

  return createPortal(
    <div className="sd-stage" style={{ ["--sd-accent" as string]: meta.accent, ["--sd-accent2" as string]: meta.accent2 }}>
      <div aria-hidden className="sd-stage-bg" />

      <header className="sd-stage-top">
        <button type="button" className="sd-icon-btn" onClick={requestClose} aria-label="Leave the match">
          <ArrowLeft className="size-4" aria-hidden />
          <span className="sd-hide-sm">Duels</span>
        </button>

        <div className="sd-stage-title">
          <span className="sd-stage-kicker">{DIFFICULTY_LABEL[difficulty]} match</span>
          <h2>{meta.name}</h2>
        </div>

        <button type="button" className="sd-icon-btn" onClick={toggleMute} aria-pressed={muted} aria-label={muted ? "Unmute" : "Mute"}>
          {muted ? <VolumeX className="size-4" aria-hidden /> : <Volume2 className="size-4" aria-hidden />}
        </button>
      </header>

      <div className="sd-vs">
        <div className="sd-vs-side is-you">
          <div className="sd-vs-avatar is-you" aria-hidden>
            YOU
          </div>
          <div className="sd-vs-meta">
            <span className="sd-vs-name">You</span>
            <strong className="sd-vs-score tabular">{hud.mine}</strong>
            <span className="sd-vs-sub">{rank.name}</span>
          </div>
        </div>

        <div className="sd-vs-mid">
          <span className="sd-vs-vs">VS</span>
          <span className="sd-vs-status">{result ? verdictOf(result) : hud.status}</span>
        </div>

        <div className="sd-vs-side is-them">
          <div className="sd-vs-meta is-right">
            <span className="sd-vs-name">{rival.name}</span>
            <strong className="sd-vs-score tabular">{hud.theirs}</strong>
            <span className="sd-vs-sub">@{rival.handle}</span>
          </div>
          <div className="sd-vs-avatar" style={{ ["--rival" as string]: rival.color }} aria-hidden>
            {rival.avatar}
          </div>
        </div>
      </div>

      <main className="sd-stage-body">
        <AnimatePresence mode="wait">
          {result ? (
            <motion.section
              key="result"
              initial={{ opacity: 0, y: 18, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -12 }}
              transition={{ type: "spring", stiffness: 240, damping: 26 }}
              className={cn("sd-result", result.outcome === "win" && "is-win", result.outcome === "loss" && "is-loss")}
            >
              <div className="sd-result-crest" aria-hidden>
                {result.outcome === "win" ? <Award className="size-7" /> : result.outcome === "loss" ? <Flame className="size-7" /> : <RotateCcw className="size-7" />}
              </div>
              <p className="sd-result-verdict">{verdictOf(result)}</p>
              <p className="sd-result-note">{result.note}</p>

              <div className="sd-result-score">
                <div>
                  <span className="sd-kicker">You</span>
                  <strong className="tabular">{result.myScore}</strong>
                  <em>{result.myLabel}</em>
                </div>
                <div className="is-them">
                  <span className="sd-kicker">{rival.name}</span>
                  <strong className="tabular">{result.rivalScore}</strong>
                  <em>{result.rivalLabel}</em>
                </div>
              </div>

              {result.stats && result.stats.length > 0 && (
                <dl className="sd-result-stats">
                  {result.stats.map((s) => (
                    <div key={s.label}>
                      <dt>{s.label}</dt>
                      <dd className="tabular">
                        <span>{s.mine}</span>
                        <span className="is-them">{s.theirs}</span>
                      </dd>
                    </div>
                  ))}
                </dl>
              )}

              <div className="sd-result-rating">
                <span className={cn("sd-delta", delta > 0 && "is-up", delta < 0 && "is-down")}>
                  {delta > 0 ? `+${delta}` : delta}
                </span>
                <span className="sd-result-rank">
                  {rank.name} → <strong>{newRank.name}</strong> · <span className="tabular">{newRating}</span>
                </span>
                {current && current.streak > 0 && (
                  <span className="sd-result-streak">
                    <Flame className="size-3" aria-hidden /> {current.streak} in a row
                  </span>
                )}
              </div>

              <div className="sd-result-actions">
                <button type="button" className="sd-cta" onClick={rematch}>
                  <RotateCcw className="size-4" aria-hidden /> Rematch
                </button>
                <button type="button" className="sd-ghost-btn" onClick={onClose}>
                  Another game
                </button>
              </div>
            </motion.section>
          ) : (
            <motion.div
              key="match"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className="sd-stage-game"
            >
              <GameSurface key={round} id={meta.id} difficulty={difficulty} muted={muted} onFinish={finish} onProgress={setHud} />
            </motion.div>
          )}
        </AnimatePresence>
      </main>

      <AnimatePresence>
        {confirmExit && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="sd-confirm" role="dialog" aria-modal="true" aria-label="Leave the match">
            <div className="sd-confirm-card">
              <h3>Leave this match?</h3>
              <p>The current round will not be scored. Your record stays as it was.</p>
              <div className="sd-confirm-actions">
                <button type="button" className="sd-cta" onClick={() => setConfirmExit(false)}>
                  Keep playing
                </button>
                <button type="button" className="sd-ghost-btn" onClick={onClose}>
                  Leave
                </button>
              </div>
              <button type="button" className="sd-confirm-x" onClick={() => setConfirmExit(false)} aria-label="Close">
                <X className="size-4" aria-hidden />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>,
    document.body,
  );
}

function verdictOf(r: MatchResult) {
  return r.outcome === "win" ? "Victory" : r.outcome === "loss" ? "Defeat" : "Draw";
}

function GameSurface({ id, ...rest }: { id: SkillGameId } & GameProps) {
  switch (id) {
    case "tap":
      return <TapRush {...rest} />;
    case "reaction":
      return <Reaction {...rest} />;
    case "coin":
      return <CoinToss {...rest} />;
    case "rps":
      return <RockPaperScissors {...rest} />;
    case "precision":
      return <Precision {...rest} />;
    case "memory":
      return <Memory {...rest} />;
    case "chess":
      return <ChessDuel {...rest} />;
    default:
      return null;
  }
}
