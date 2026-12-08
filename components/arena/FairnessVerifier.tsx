"use client";

import { useMemo, useState } from "react";
import { motion } from "motion/react";
import { ArrowLeft, Check, Play, ShieldCheck, X } from "lucide-react";
import Link from "next/link";
import { fairFloats, verifyServerSeed } from "@/lib/arena/fair";
import { playDice } from "@/lib/arena/games/dice";
import { playLimbo } from "@/lib/arena/games/limbo";
import { crashPoint } from "@/lib/arena/games/crash";
import { playPlinko } from "@/lib/arena/games/plinko";
import { playKeno } from "@/lib/arena/games/keno";
import { playWheel } from "@/lib/arena/games/wheel";
import { minesLayout } from "@/lib/arena/games/mines";
import { hiloDeck } from "@/lib/arena/games/hilo";
import { blackjackShoe } from "@/lib/arena/games/blackjack";
import type { ArenaSeedRevealed } from "@/lib/arena/views";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/cn";

/**
 * The verifier (§20.1). Everything here runs in the browser with the same
 * pure functions the server used — paste a revealed seed, the client seed
 * that was live, and the nonce; the page recomputes the outcome bit-for-
 * bit. No server call, no trust, no network: the maths is the authority.
 */

type VerifiableGame = "floats" | "dice" | "limbo" | "crash" | "plinko" | "keno" | "wheel" | "mines" | "hilo" | "blackjack";

const GAMES: { id: VerifiableGame; label: string; hint: string }[] = [
  { id: "floats", label: "Raw floats", hint: "The byte stream itself" },
  { id: "dice", label: "Dice", hint: "target + direction" },
  { id: "limbo", label: "Limbo", hint: "target" },
  { id: "crash", label: "Crash", hint: "crash point" },
  { id: "plinko", label: "Plinko", hint: "rows + risk" },
  { id: "keno", label: "Keno", hint: "picks" },
  { id: "wheel", label: "Wheel", hint: "segments + risk" },
  { id: "mines", label: "Mines", hint: "mine count" },
  { id: "hilo", label: "Hi-Lo", hint: "deck order" },
  { id: "blackjack", label: "Blackjack", hint: "shoe order" },
];

export function FairnessVerifier({ revealed }: { revealed: ArenaSeedRevealed[] }) {
  const [serverSeed, setServerSeed] = useState(revealed[0]?.serverSeed ?? "");
  const [clientSeed, setClientSeed] = useState(revealed[0]?.clientSeed ?? "");
  const [nonce, setNonce] = useState(0);
  const [game, setGame] = useState<VerifiableGame>("floats");
  const [target, setTarget] = useState("50");
  const [direction, setDirection] = useState<"under" | "over">("under");
  const [risk, setRisk] = useState<"low" | "medium" | "high">("medium");
  const [rows, setRows] = useState(16);
  const [segments, setSegments] = useState(20);
  const [mineCount, setMineCount] = useState(3);
  const [picks, setPicks] = useState("1,7,13,21,34");

  const hashOk = useMemo(() => (serverSeed && revealed.some((r) => verifyServerSeed(serverSeed, r.serverSeedHash)) ? true : null), [serverSeed, revealed]);

  const outcome = useMemo(() => {
    if (!serverSeed || !clientSeed || !Number.isFinite(nonce) || nonce < 0) return null;
    try {
      const input = { serverSeed, clientSeed, nonce };
      // Blackjack's shoe shuffle consumes 311 floats; Hi-Lo's deck 51. The
      // same stream, just read further along.
      const floats = fairFloats(input, game === "blackjack" ? 320 : game === "hilo" ? 60 : 12);
      switch (game) {
        case "floats":
          return { title: "First twelve floats", lines: floats.map((f) => f.toFixed(9)) };
        case "dice": {
          const src = floatSourceOf(floats);
          const r = playDice({ target: Number(target), direction }, src, 100);
          return { title: "Dice outcome", lines: [`roll = ${r.roll.toFixed(2)}`, `win = ${r.win}`, `multiplier = ${r.multiplier.toFixed(4)}×`] };
        }
        case "limbo": {
          const src = floatSourceOf(floats);
          const r = playLimbo({ target: Number(target) || 1.01 }, src, 100);
          return { title: "Limbo result", lines: [`result = ${r.result.toFixed(2)}×`, `target = ${r.target}×`, `win = ${r.win}`] };
        }
        case "crash": {
          const src = floatSourceOf(floats);
          const c = crashPoint(src);
          return { title: "Crash point", lines: [`crash point = ${c.toFixed(2)}×`, `P(C ≥ m) = 0.97 / m`] };
        }
        case "plinko": {
          const src = floatSourceOf(floats);
          const r = playPlinko({ rows: rows as 8 | 12 | 16, risk }, src, 100);
          return { title: "Plinko drop", lines: [`path = ${r.path.map((s) => (s === 1 ? "R" : "L")).join(" ")}`, `bucket = ${r.bucket}`, `multiplier = ${r.multiplier}×`] };
        }
        case "keno": {
          const src = floatSourceOf(floats);
          const p = picks.split(/[,\s]+/).map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= 40);
          if (p.length === 0) return { title: "Keno", lines: ["Enter 1–10 comma-separated numbers between 1 and 40."] };
          const r = playKeno({ picks: p }, src, 100);
          return { title: "Keno draw", lines: [`drawn = ${r.drawn.join(", ")}`, `hits = ${r.hits.join(", ") || "—"}`, `multiplier = ${r.multiplier}×`] };
        }
        case "wheel": {
          const src = floatSourceOf(floats);
          const r = playWheel({ segments: segments as 10 | 20 | 50, risk }, src, 100);
          return { title: "Wheel spin", lines: [`segment = ${r.segment}`, `multiplier = ${r.multiplier}×`] };
        }
        case "mines": {
          const src = floatSourceOf(floats);
          const layout = minesLayout(mineCount, src);
          return { title: "Mine layout", lines: [`mines at = ${layout.join(", ")}`, `${mineCount} mines among 25 tiles — Fisher–Yates over the byte stream`] };
        }
        case "hilo": {
          const src = floatSourceOf(floats);
          const deck = hiloDeck(src);
          return { title: "Hi-Lo deck", lines: deck.slice(0, 10).map((c, i) => `card ${i + 1} = ${cardName(c)}`), note: "The face-up card is the first of these." };
        }
        case "blackjack": {
          const src = floatSourceOf(floats);
          const shoe = blackjackShoe(src);
          return { title: "Blackjack shoe", lines: shoe.slice(0, 10).map((c, i) => `deal ${i + 1} = ${cardName(c)}`), note: "Player takes cards 1 and 3; dealer 2 and 4." };
        }
      }
    } catch (e) {
      return { title: "Cannot compute", lines: [String((e as Error).message)] };
    }
  }, [serverSeed, clientSeed, nonce, game, target, direction, risk, rows, segments, mineCount, picks]);

  return (
    <div className="mx-auto max-w-4xl px-4 pb-20 pt-6">
      <Link href="/arena" className="inline-flex items-center gap-1.5 text-sm text-text-3 transition-colors hover:text-text-1">
        <ArrowLeft className="size-4" aria-hidden /> Back to the Arena
      </Link>

      <div className="glass grain relative mt-4 overflow-hidden rounded-[32px] p-8 md:p-10">
        <div aria-hidden className="absolute -right-24 -top-24 size-72 rounded-full bg-accent/10 blur-3xl" />
        <span className="relative grid size-14 place-items-center rounded-2xl border border-line-strong bg-ink-2 text-accent shadow-[0_0_40px_-10px_var(--accent-glow)]">
          <ShieldCheck className="size-7" aria-hidden />
        </span>
        <h1 className="relative mt-6 font-display text-3xl font-semibold tracking-tight md:text-4xl">Verify any bet yourself</h1>
        <p className="relative mt-3 max-w-2xl text-sm leading-relaxed text-text-2">
          Every Arena outcome comes from{" "}<span className="font-mono text-xs text-accent">{"HMAC_SHA256(server_seed, \"client_seed:nonce:cursor\")"}</span>. The server
          seed is committed — as its SHA-256 hash — before you bet, and revealed in plaintext when you rotate. Paste the revealed seed and the numbers below: the
          outcome recomputes right here, in your browser, with the exact code that produced it.
        </p>

        <div className="relative mt-8 grid gap-4 md:grid-cols-3">
          <Field label="Revealed server seed" value={serverSeed} onChange={setServerSeed} mono placeholder="64 hex characters" className="md:col-span-2" />
          <Field label="Client seed" value={clientSeed} onChange={setClientSeed} mono placeholder="what you set" />
          <Field label="Nonce" value={String(nonce)} onChange={(v) => setNonce(Math.max(0, Math.floor(Number(v) || 0)))} mono />
          <div className="md:col-span-2">
            <p className="text-[0.5625rem] font-medium uppercase tracking-[0.16em] text-text-3">Hash check</p>
            <div className="mt-1 flex h-9 items-center gap-2 rounded-lg border border-line bg-ink-1 px-2.5 text-xs">
              {hashOk == null ? (
                <span className="text-text-3">Paste a revealed seed — its hash is compared against the commitment.</span>
              ) : hashOk ? (
                <span className="flex items-center gap-1.5 text-accent"><Check className="size-3.5" aria-hidden /> SHA-256 matches a commitment in your history.</span>
              ) : (
                <span className="flex items-center gap-1.5 text-danger"><X className="size-3.5" aria-hidden /> This seed doesn&apos;t hash to any commitment you were shown.</span>
              )}
            </div>
          </div>
        </div>

        <div className="relative mt-8">
          <p className="text-[0.5625rem] font-medium uppercase tracking-[0.16em] text-text-3">Recompute</p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {GAMES.map((g) => (
              <button
                key={g.id}
                type="button"
                title={g.hint}
                onClick={() => setGame(g.id)}
                className={cn(
                  "rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors",
                  game === g.id ? "border-accent/50 bg-accent/15 text-accent" : "border-line bg-ink-2 text-text-2 hover:text-text-1",
                )}
              >
                {g.label}
              </button>
            ))}
          </div>
        </div>

        {/* Per-game inputs */}
        <div className="relative mt-4 flex flex-wrap gap-3">
          {(game === "dice" || game === "limbo") && <Field label={game === "dice" ? "Target (1–98)" : "Target multiplier"} value={target} onChange={setTarget} mono narrow />}
          {game === "dice" && (
            <div>
              <p className="text-[0.5625rem] font-medium uppercase tracking-[0.16em] text-text-3">Direction</p>
              <div className="mt-1 flex gap-1.5">
                {(["under", "over"] as const).map((d) => (
                  <button key={d} type="button" onClick={() => setDirection(d)} className={cn("rounded-lg border px-3 py-1.5 text-xs font-semibold capitalize", direction === d ? "border-accent/50 bg-accent/15 text-accent" : "border-line bg-ink-2 text-text-2")}>
                    {d}
                  </button>
                ))}
              </div>
            </div>
          )}
          {(game === "plinko" || game === "wheel") && (
            <>
              {game === "plinko" ? (
                <div>
                  <p className="text-[0.5625rem] font-medium uppercase tracking-[0.16em] text-text-3">Rows</p>
                  <div className="mt-1 flex gap-1.5">
                    {([8, 12, 16] as const).map((r) => (
                      <button key={r} type="button" onClick={() => setRows(r)} className={cn("tabular rounded-lg border px-3 py-1.5 text-xs font-semibold", rows === r ? "border-accent/50 bg-accent/15 text-accent" : "border-line bg-ink-2 text-text-2")}>
                        {r}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div>
                  <p className="text-[0.5625rem] font-medium uppercase tracking-[0.16em] text-text-3">Segments</p>
                  <div className="mt-1 flex gap-1.5">
                    {([10, 20, 50] as const).map((s) => (
                      <button key={s} type="button" onClick={() => setSegments(s)} className={cn("tabular rounded-lg border px-3 py-1.5 text-xs font-semibold", segments === s ? "border-accent/50 bg-accent/15 text-accent" : "border-line bg-ink-2 text-text-2")}>
                        {s}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <div>
                <p className="text-[0.5625rem] font-medium uppercase tracking-[0.16em] text-text-3">Risk</p>
                <div className="mt-1 flex gap-1.5">
                  {(["low", "medium", "high"] as const).map((r) => (
                    <button key={r} type="button" onClick={() => setRisk(r)} className={cn("rounded-lg border px-3 py-1.5 text-xs font-semibold capitalize", risk === r ? "border-accent/50 bg-accent/15 text-accent" : "border-line bg-ink-2 text-text-2")}>
                      {r}
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}
          {game === "keno" && <Field label="Picks (1–10 of 40)" value={picks} onChange={setPicks} mono />}
          {game === "mines" && (
            <div>
              <p className="text-[0.5625rem] font-medium uppercase tracking-[0.16em] text-text-3">Mines</p>
              <input type="range" min={1} max={24} value={mineCount} onChange={(e) => setMineCount(Number(e.target.value))} className="mt-2 w-40 accent-[var(--accent)]" aria-label="Mine count" />
              <span className="tabular ml-2 text-xs text-text-2">{mineCount}</span>
            </div>
          )}
        </div>

        {/* Outcome */}
        <motion.div key={`${game}-${nonce}-${serverSeed}-${clientSeed}`} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className="relative mt-6 rounded-2xl border border-line-strong bg-ink-1 p-5">
          {outcome ? (
            <>
              <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-accent">
                <Play className="size-3" aria-hidden /> {outcome.title}
              </p>
              <pre className="tabular mt-3 overflow-x-auto font-mono text-xs leading-relaxed text-text-1">{outcome.lines.join("\n")}</pre>
              {"note" in outcome && outcome.note && <p className="mt-2 text-[0.625rem] text-text-3">{String(outcome.note)}</p>}
            </>
          ) : (
            <p className="text-xs text-text-3">Fill in a revealed seed, the client seed that was live, and the nonce.</p>
          )}
        </motion.div>
      </div>

      {/* Revealed seed history */}
      {revealed.length > 0 && (
        <div className="mt-6">
          <h2 className="font-display text-lg font-semibold">Your revealed seeds</h2>
          <ul className="mt-3 space-y-2">
            {revealed.map((r) => (
              <li key={r.serverSeedHash} className="glass rounded-2xl p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <code className="tabular font-mono text-xs text-text-2">{r.serverSeed}</code>
                  <div className="flex items-center gap-2">
                    <button type="button" onClick={() => { setServerSeed(r.serverSeed); setClientSeed(r.clientSeed); setNonce(0); }} className="rounded-lg border border-accent/40 bg-accent/10 px-2.5 py-1 text-xs font-semibold text-accent hover:bg-accent/15">
                      Use
                    </button>
                    <span className="tabular text-[0.5625rem] text-text-3">{r.nonce} bets · rotated {new Date(r.revealedAt).toLocaleDateString()}</span>
                  </div>
                </div>
                <p className="tabular mt-1 font-mono text-[0.5625rem] text-text-3">hash {r.serverSeedHash}</p>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-8 rounded-2xl border border-line bg-ink-2/50 p-5 text-xs leading-relaxed text-text-3">
        <p className="font-semibold text-text-2">The algorithm, in full</p>
        <ol className="mt-2 list-decimal space-y-1 pl-4">
          <li>The server generates 32 random bytes — the server seed — and shows you SHA-256 of it before any bet.</li>
          <li>Random bytes for a bet: <span className="font-mono">{"HMAC_SHA256(key = server_seed, message = \"client_seed:nonce:cursor\")"}</span>.</li>
          <li>A uniform float in [0, 1): b₀/256 + b₁/256² + b₂/256³ + b₃/256⁴ — four bytes, 2³² values.</li>
          <li>The nonce only ever increases, one per bet. A single bet needing more than 8 floats advances the cursor.</li>
          <li>Shuffles (mines, Hi-Lo, Blackjack) are Fisher–Yates over the full ordered set, driven by the same floats.</li>
          <li>Rotate the pair anytime: the plaintext seed is revealed, and every past bet recomputes with the formula above.</li>
        </ol>
      </div>

      <Button asChild variant="secondary" className="mt-6">
        <Link href="/arena">Back to the tables</Link>
      </Button>
    </div>
  );
}

function Field({ label, value, onChange, mono, placeholder, className, narrow }: { label: string; value: string; onChange: (v: string) => void; mono?: boolean; placeholder?: string; className?: string; narrow?: boolean }) {
  return (
    <div className={cn(narrow ? "" : "min-w-0 flex-1", className)}>
      <p className="text-[0.5625rem] font-medium uppercase tracking-[0.16em] text-text-3">{label}</p>
      <input
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        className={cn("tabular mt-1 w-full rounded-lg border border-line bg-ink-1 px-2.5 py-2 text-xs text-text-1 outline-none focus:border-accent/50", mono && "font-mono")}
      />
    </div>
  );
}

/* A one-float-at-a-time source from the precomputed list. */
function floatSourceOf(floats: number[]): () => number {
  let i = 0;
  return () => {
    if (i >= floats.length) throw new Error("needed more floats than the preview computes — verification continues identically on the server");
    return floats[i++];
  };
}

function cardName(c: number): string {
  const RANKS = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"];
  const SUITS = ["♠", "♥", "♦", "♣"];
  return `${RANKS[Math.floor(c / 4)]}${SUITS[c % 4]}`;
}
