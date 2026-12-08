"use client";

import { useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ChevronRight, Crown, Flame, Gamepad2, Info, Sparkles, Swords } from "lucide-react";
import { cn } from "@/lib/cn";
import type { Difficulty, GameMeta, SkillGameId } from "./types";
import { DIFFICULTY_LABEL } from "./rival";
import { rankOf, useSkillRecord } from "./store";
import { MatchStage } from "./MatchStage";
import "./skill.css";

export const GAMES: GameMeta[] = [
  {
    id: "tap",
    name: "Tap Rush",
    tagline: "Fastest thumb in the canopy. 30 or 45 seconds of pure burn.",
    verb: "Tap as fast as you can",
    length: "30s / 45s",
    accent: "#46f0a0",
    accent2: "#b8f56a",
    difficultyNote: ["A rival warming up", "A rival with rhythm", "A metronome with a grudge"],
  },
  {
    id: "reaction",
    name: "Reflex Gate",
    tagline: "Wait for green. Move too early and the round is gone.",
    verb: "Beat the signal",
    length: "3 rounds",
    accent: "#7cf2d6",
    accent2: "#5cb8ff",
    difficultyNote: ["360 ms typical", "285 ms typical", "228 ms typical"],
  },
  {
    id: "coin",
    name: "Coin Call",
    tagline: "Five flips. Call it in the air. The coin does the rest.",
    verb: "Call the flip",
    length: "5 flips",
    accent: "#ffcb5c",
    accent2: "#ff9a3d",
    difficultyNote: ["Calls it 42% of the time", "An even coin", "Runs hot at 55%"],
  },
  {
    id: "rps",
    name: "Paper Duel",
    tagline: "Rock, paper, scissors — best of five, with a rival who reads tells.",
    verb: "Out-guess them",
    length: "Best of 5",
    accent: "#f472b6",
    accent2: "#b27dff",
    difficultyNote: ["Mostly random", "Notices patterns", "Reads your favourite hand"],
  },
  {
    id: "precision",
    name: "Precision",
    tagline: "A needle that keeps getting faster. Stop it on the centre.",
    verb: "Stop the needle",
    length: "5 passes",
    accent: "#4fc3f7",
    accent2: "#7aa7ff",
    difficultyNote: ["Hits ~50", "Hits ~68", "Hits ~82"],
  },
  {
    id: "memory",
    name: "Memory Race",
    tagline: "Climb the sequence ladder before your rival climbs it first.",
    verb: "Repeat the sequence",
    length: "Race to 8",
    accent: "#a3e635",
    accent2: "#34d399",
    difficultyNote: ["3.1s per level", "2.3s per level", "1.75s per level"],
  },
  {
    id: "chess",
    name: "Chess",
    tagline: "Full rules — castling, en passant, promotion. Their engine is real.",
    verb: "Checkmate them",
    length: "One board",
    accent: "#eaf6ef",
    accent2: "#b8f56a",
    difficultyNote: ["Thinks one move", "Thinks two moves", "Thinks three moves"],
  },
];

const DIFFICULTY_TINT: Record<Difficulty, string> = { 1: "#4fc3f7", 2: "#46f0a0", 3: "#ffcb5c" };

const DIFF_DESC: Record<Difficulty, string> = {
  1: "a warm-up. Loose timing, forgiving pacing.",
  2: "sharp but beatable. This is the house standard.",
  3: "near-perfect timing and pattern reading. Bring your best.",
};

export function SkillDuels() {
  const [difficulty, setDifficulty] = useState<Difficulty>(2);
  const [open, setOpen] = useState<GameMeta | null>(null);
  const { record } = useSkillRecord();

  const stats = useMemo(() => {
    if (!record) return null;
    const games = Object.values(record);
    const played = games.reduce((a, g) => a + g.played, 0);
    const won = games.reduce((a, g) => a + g.won, 0);
    const lost = games.reduce((a, g) => a + g.lost, 0);
    const drawn = games.reduce((a, g) => a + g.drawn, 0);
    const rating = Math.round(games.reduce((a, g) => a + g.rating, 0) / games.length);
    const streak = Math.max(...games.map((g) => g.streak));
    return { played, won, lost, drawn, rating, streak, rank: rankOf(rating) };
  }, [record]);

  return (
    <section className="sd-lobby" aria-labelledby="skill-duels-title">
      <header className="sd-lobby-head">
        <div className="sd-lobby-title">
          <span className="sd-badge">
            <Gamepad2 className="size-3" aria-hidden /> Free play
          </span>
          <h2 id="skill-duels-title">
            Skill duels
            <span className="sd-lobby-count">{GAMES.length} games</span>
          </h2>
          <p>Seven ways to settle it in a minute. Live rival, real rules, your own record.</p>
        </div>

        <div className="sd-lobby-side">
          {stats && (
            <div className="sd-lobby-record">
              <span className="sd-record-rank">
                <Crown className="size-3.5" aria-hidden /> {stats.rank.name}
              </span>
              <span className="sd-record-line tabular">
                {stats.won}W · {stats.lost}L{stats.drawn ? ` · ${stats.drawn}D` : ""}
              </span>
              {stats.streak > 1 && (
                <span className="sd-record-streak">
                  <Flame className="size-3" aria-hidden /> {stats.streak}
                </span>
              )}
            </div>
          )}

          <div className="sd-diff" role="radiogroup" aria-label="Rival difficulty">
            {([1, 2, 3] as Difficulty[]).map((d) => (
              <button
                key={d}
                type="button"
                role="radio"
                aria-checked={difficulty === d}
                onClick={() => setDifficulty(d)}
                className={cn("sd-diff-btn", difficulty === d && "is-on")}
                style={difficulty === d ? { ["--tint" as string]: DIFFICULTY_TINT[d] } : undefined}
              >
                {DIFFICULTY_LABEL[d]}
              </button>
            ))}
          </div>
        </div>
      </header>

      <div className="sd-grid">
        {GAMES.map((g, i) => {
          const rec = record?.[g.id];
          const rank = rankOf(rec?.rating ?? 1200);
          return (
            <motion.button
              key={g.id}
              type="button"
              onClick={() => setOpen(g)}
              initial={{ opacity: 0, y: 14 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, margin: "-40px" }}
              transition={{ delay: i * 0.035, type: "spring", stiffness: 260, damping: 26 }}
              className="sd-card"
              style={{ ["--card-a" as string]: g.accent, ["--card-b" as string]: g.accent2 }}
            >
              <span className="sd-card-art" aria-hidden>
                <CardArt id={g.id} />
                {g.id === "chess" && <span className="sd-card-ribbon">Full rules</span>}
              </span>

              <span className="sd-card-body">
                <span className="sd-card-top">
                  <span className="sd-card-name">{g.name}</span>
                  <span className="sd-card-len">{g.length}</span>
                </span>
                <span className="sd-card-tag">{g.tagline}</span>
                <span className="sd-card-foot">
                  <span className="sd-card-rank">
                    <Sparkles className="size-3" aria-hidden /> {rank.name}
                    {rec && rec.played > 0 && <em className="tabular">{rec.won}W·{rec.lost}L</em>}
                  </span>
                  <span className="sd-card-play">
                    Play <ChevronRight className="size-3.5" aria-hidden />
                  </span>
                </span>
              </span>

              <span className="sd-card-glow" aria-hidden />
            </motion.button>
          );
        })}
      </div>

      <p className="sd-lobby-note">
        <Info className="size-3.5" aria-hidden />
        <span>
          Skill duels are <strong>free play</strong> — nothing is staked, nothing touches your Spark balance. The staked
          task duels below are where Spark actually moves.
        </span>
        <span className="sd-lobby-min">
          {DIFFICULTY_LABEL[difficulty]} — {DIFF_DESC[difficulty]}
        </span>
      </p>

      <AnimatePresence>
        {open && <MatchStage meta={open} difficulty={difficulty} onClose={() => setOpen(null)} />}
      </AnimatePresence>
    </section>
  );
}

/** One bespoke micro-scene per game — the card art is the game, in miniature. */
function CardArt({ id }: { id: SkillGameId }) {
  switch (id) {
    case "tap":
      return (
        <span className="sd-art-tap">
          <span className="r r1" />
          <span className="r r2" />
          <span className="r r3" />
          <span className="dot" />
        </span>
      );
    case "reaction":
      return (
        <span className="sd-art-react">
          <span className="bolt" />
          <span className="ring" />
        </span>
      );
    case "coin":
      return (
        <span className="sd-art-coin">
          <span className="coin">
            <em>☀</em>
          </span>
        </span>
      );
    case "rps":
      return (
        <span className="sd-art-rps">
          <em className="h1">✊</em>
          <em className="h2">✋</em>
          <em className="h3">✌</em>
        </span>
      );
    case "precision":
      return (
        <span className="sd-art-prec">
          <span className="track">
            <span className="bull" />
            <span className="needle" />
          </span>
        </span>
      );
    case "memory":
      return (
        <span className="sd-art-mem">
          <span className="q q1" />
          <span className="q q2" />
          <span className="q q3" />
          <span className="q q4" />
        </span>
      );
    case "chess":
      return (
        <span className="sd-art-chess">
          <span className="sq a" />
          <span className="sq b" />
          <span className="sq c" />
          <span className="sq d" />
          <em>♞</em>
        </span>
      );
    default:
      return <Swords className="size-8" />;
  }
}
