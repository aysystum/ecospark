"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion } from "motion/react";
import { Crown, Flag, Timer } from "lucide-react";
import { cn } from "@/lib/cn";
import type { GameProps } from "../types";
import { sfx } from "../sfx";
import { DIFFICULTY_LABEL } from "../rival";
import {
  KING,
  apply,
  chooseMove,
  fromFen,
  legalMoves,
  moveLabel,
  sqToAlg,
  startPos,
  statusOf,
  type Move,
  type Pos,
} from "../chess/engine";

const GLYPH: Record<number, string> = { 1: "♟", 2: "♞", 3: "♝", 4: "♜", 5: "♛", 6: "♚" };
const VALUE_GLYPH: Record<number, string> = { 1: "♟", 2: "♞", 3: "♝", 4: "♜", 5: "♛", 6: "♚" };

/** A one-move handshake: the duel opens with a friendly e4/e5. */
const OPENING = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

export function ChessDuel({ difficulty, onFinish, onProgress, muted }: GameProps) {
  const [pos, setPos] = useState<Pos>(() => fromFen(OPENING) ?? startPos());
  const [sel, setSel] = useState<number | null>(null);
  const [last, setLast] = useState<{ from: number; to: number } | null>(null);
  const [log, setLog] = useState<string[]>([]);
  const [thinking, setThinking] = useState(false);
  const [captures, setCaptures] = useState<{ mine: number[]; theirs: number[] }>({ mine: [], theirs: [] });
  const [checkNote, setCheckNote] = useState<string | null>(null);

  const doneRef = useRef(false);
  const timer = useRef<number | null>(null);
  const finishRef = useRef(onFinish);
  const progressRef = useRef(onProgress);
  useEffect(() => {
    finishRef.current = onFinish;
    progressRef.current = onProgress;
  });

  const moves = useMemo(() => (sel === null ? [] : legalMoves(pos).filter((m) => m.from === sel)), [pos, sel]);
  const status = useMemo(() => statusOf(pos), [pos]);
  const turn = pos.turn;

  const finish = useCallback((outcome: "win" | "loss" | "draw", note: string, movesPlayed: number) => {
    if (doneRef.current) return;
    doneRef.current = true;
    finishRef.current({
      outcome,
      myScore: outcome === "win" ? 1 : 0,
      rivalScore: outcome === "loss" ? 1 : 0,
      myLabel: outcome === "win" ? "checkmate" : outcome === "draw" ? "draw" : "resigned",
      rivalLabel: outcome === "loss" ? "checkmate" : outcome === "draw" ? "draw" : "wins",
      stats: [
        { label: "Result", mine: outcome === "win" ? "1" : "0", theirs: outcome === "loss" ? "1" : "0" },
        {
          label: "Pieces taken",
          mine: String(movesPlayed === 0 ? 0 : captures.mine.length),
          theirs: String(captures.theirs.length),
        },
        { label: "Level", mine: DIFFICULTY_LABEL[difficulty], theirs: DIFFICULTY_LABEL[difficulty] },
      ],
      note,
    });
    if (outcome === "win") sfx.win();
    else if (outcome === "loss") sfx.lose();
    else sfx.draw();
  }, [captures.mine.length, captures.theirs.length, difficulty]);

  const pushMove = useCallback(
    (from: Pos, m: Move, next: Pos) => {
      setLog((l) => [...l, moveLabel(from, m)]);
      if (m.capture) {
        if (from.turn === 1) setCaptures((c) => ({ ...c, mine: [...c.mine, m.capture!] }));
        else setCaptures((c) => ({ ...c, theirs: [...c.theirs, m.capture!] }));
      }
      setLast({ from: m.from, to: m.to });
      setPos(next);
      setSel(null);
      const st = statusOf(next);
      progressRef.current({
        mine: String(captures.mine.length + (from.turn === 1 && m.capture ? 1 : 0)),
        theirs: String(captures.theirs.length + (from.turn === -1 && m.capture ? 1 : 0)),
        status: st === "check" ? "Check" : st === "checkmate" ? "Checkmate" : `Move ${Math.ceil((log.length + 1) / 2)}`,
      });
      return st;
    },
    [captures.mine.length, captures.theirs.length, log.length],
  );

  const rivalMove = useCallback(
    (current: Pos) => {
      setThinking(true);
      timer.current = window.setTimeout(() => {
        const depth = difficulty as 1 | 2 | 3;
        const m = chooseMove(current, depth);
        setThinking(false);
        if (!m) {
          finish(statusOf(current) === "checkmate" ? "win" : "draw", statusOf(current) === "checkmate" ? "Mate — the rival had nothing left." : "Stalemate — a draw.", log.length);
          return;
        }
        const next = apply(current, m);
        const st = pushMove(current, m, next);
        if (st === "checkmate") finish("loss", "Checkmate. They saw the line before you did.", log.length + 1);
        else if (st === "stalemate") finish("draw", "Stalemate — nobody could move.", log.length + 1);
        else if (st === "check") setCheckNote("Check — your king is under attack.");
      }, 320);
    },
    [difficulty, finish, log.length, pushMove],
  );

  useEffect(
    () => () => {
      if (timer.current) window.clearTimeout(timer.current);
    },
    [],
  );

  function play(m: Move) {
    if (doneRef.current || turn !== 1 || thinking) return;
    sfx.place();
    const next = apply(pos, m);
    const st = pushMove(pos, m, next);
    setCheckNote(st === "check" ? "Check — their king is in trouble." : null);
    if (st === "checkmate") {
      finish("win", "Checkmate. The canopy bows.", log.length + 1);
      return;
    }
    if (st === "stalemate") {
      finish("draw", "Stalemate — the board is locked.", log.length + 1);
      return;
    }
    rivalMove(next);
  }

  function onSquare(sq: number) {
    if (doneRef.current || turn !== 1 || thinking) return;
    const piece = pos.board[sq];
    const target = moves.find((m) => m.to === sq);
    if (target) {
      // Auto-promotes to a queen: promotion moves are generated queen-first, so
      // a pawn reaching the last rank never blocks the match behind a dialog.
      play(target);
      return;
    }
    if (piece && Math.sign(piece) === 1) {
      setSel(sq);
      if (!muted) sfx.tick();
      return;
    }
    setSel(null);
  }

  // Tell the stage what to show before the first move.
  useEffect(() => {
    progressRef.current({ mine: "0", theirs: "0", status: "Your move" });
  }, []);

  return (
    <div className="sd-chess-wrap">
      <div className="sd-chess-main">
        <div className="sd-chess-board" role="grid" aria-label="Chess board">
          {Array.from({ length: 64 }).map((_, sq) => {
            const piece = pos.board[sq];
            const dark = (Math.floor(sq / 8) + (sq % 8)) % 2 === 1;
            const canMove = moves.find((m) => m.to === sq);
            const isSel = sel === sq;
            const isLast = last && (last.from === sq || last.to === sq);
            const kingInCheck = status === "check" && piece === KING * -1;
            return (
              <button
                key={sq}
                type="button"
                role="gridcell"
                onClick={() => onSquare(sq)}
                aria-label={`${sqToAlg(sq)}${piece ? ` ${GLYPH[Math.abs(piece)]}` : ""}`}
                className={cn(
                  "sd-chess-sq",
                  dark ? "is-dark" : "is-light",
                  isSel && "is-sel",
                  isLast && "is-last",
                  kingInCheck && "is-check",
                  canMove && (piece ? "is-cap" : "is-move"),
                )}
              >
                {piece !== 0 && (
                  <span className={cn("sd-chess-piece", piece > 0 ? "is-white" : "is-black")}>{GLYPH[Math.abs(piece)]}</span>
                )}
                {canMove && !piece && <span className="sd-chess-dot" aria-hidden />}
                {sq % 8 === 0 && <span className="sd-chess-rank">{8 - Math.floor(sq / 8)}</span>}
                {Math.floor(sq / 8) === 7 && <span className="sd-chess-file">{sqToAlg(sq)[0]}</span>}
              </button>
            );
          })}
        </div>
      </div>

      <aside className="sd-chess-side">
        <div className={cn("sd-chess-turn", thinking && "is-thinking")}>
          <span className="sd-kicker">{thinking ? "Rival thinking" : turn === 1 ? "Your move" : "Their move"}</span>
          <strong>{thinking ? "…" : turn === 1 ? "White" : "Black"}</strong>
        </div>

        <div className="sd-chess-trays">
          <div>
            <span className="sd-kicker">You took</span>
            <p className="sd-chess-tray">
              {captures.mine.length === 0 && <em>nothing yet</em>}
              {captures.mine.map((p, i) => (
                <span key={i} className="sd-chess-taken">
                  {VALUE_GLYPH[p]}
                </span>
              ))}
            </p>
          </div>
          <div>
            <span className="sd-kicker">They took</span>
            <p className="sd-chess-tray is-them">
              {captures.theirs.length === 0 && <em>nothing yet</em>}
              {captures.theirs.map((p, i) => (
                <span key={i} className="sd-chess-taken">
                  {VALUE_GLYPH[p]}
                </span>
              ))}
            </p>
          </div>
        </div>

        <div className="sd-chess-log">
          <span className="sd-kicker">Moves</span>
          <ol>
            {log.slice(-10).map((m, i) => (
              <li key={i} className="tabular">
                {m}
              </li>
            ))}
            {log.length === 0 && <li className="is-empty">1. e4 e5…</li>}
          </ol>
        </div>

        {checkNote && (
          <motion.p initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} className="sd-chess-note">
            {checkNote}
          </motion.p>
        )}

        <button type="button" className="sd-ghost-btn" onClick={() => finish("loss", "You tipped your king. Honourable.", log.length)}>
          <Flag className="size-3.5" aria-hidden /> Resign
        </button>

        <div className="sd-chess-meta">
          <Crown className="size-3" aria-hidden /> {DIFFICULTY_LABEL[difficulty]} ·{" "}
          <Timer className="size-3" aria-hidden /> no clock
        </div>
      </aside>
    </div>
  );
}

