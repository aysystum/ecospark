/**
 * A compact, complete chess rules engine — legal move generation including
 * castling, en passant and promotion, plus check/checkmate/stalemate, and a
 * negamax search used by the duel rival.
 *
 * Board is a 64-entry Int8Array, index 0 = a8 … 63 = h1. White is positive,
 * black negative. Every move is applied to a *new* position (cheap at 64
 * bytes), which keeps React state immutable and the search simple.
 *
 * Correctness is pinned by perft counts in tests/duels/chess.test.ts.
 */

export type Color = 1 | -1;

export const EMPTY = 0;
export const PAWN = 1;
export const KNIGHT = 2;
export const BISHOP = 3;
export const ROOK = 4;
export const QUEEN = 5;
export const KING = 6;

export interface Move {
  from: number;
  to: number;
  /** Promoted-to piece (absolute code) — pawn moves reaching the last rank. */
  promo?: number;
  /** 1 = kingside, -1 = queenside. */
  castle?: 1 | -1;
  ep?: boolean;
  /** Absolute code of the captured piece, for ordering and move lists. */
  capture?: number;
}

export interface Pos {
  board: Int8Array;
  turn: Color;
  /** 1 = white kingside, 2 = white queenside, 4 = black kingside, 8 = black queenside. */
  castle: number;
  /** En-passant target square, or -1. */
  ep: number;
  half: number;
  full: number;
}

export const CASTLE_WK = 1;
export const CASTLE_WQ = 2;
export const CASTLE_BK = 4;
export const CASTLE_BQ = 8;

const FILES = "abcdefgh";

export const fileOf = (sq: number) => sq & 7;
export const rankOf = (sq: number) => sq >> 3;
export const sqToAlg = (sq: number) => `${FILES[fileOf(sq)]}${8 - rankOf(sq)}`;
export const algToSq = (a: string) => (8 - Number(a[1])) * 8 + (a.charCodeAt(0) - 97);

const inside = (f: number, r: number) => f >= 0 && f < 8 && r >= 0 && r < 8;

const KNIGHT_STEPS = [
  [1, 2],
  [2, 1],
  [2, -1],
  [1, -2],
  [-1, -2],
  [-2, -1],
  [-2, 1],
  [-1, 2],
] as const;

const KING_STEPS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
] as const;

const BISHOP_DIRS = [
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
] as const;
const ROOK_DIRS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
] as const;
const QUEEN_DIRS = [...BISHOP_DIRS, ...ROOK_DIRS] as const;

const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

const CHAR_TO_PIECE: Record<string, number> = { p: PAWN, n: KNIGHT, b: BISHOP, r: ROOK, q: QUEEN, k: KING };

export function fromFen(fen: string): Pos {
  const [placement, turn, castling, ep, half, full] = fen.trim().split(/\s+/);
  const board = new Int8Array(64);
  let sq = 0;
  for (const ch of placement) {
    if (ch === "/") continue;
    if (/\d/.test(ch)) {
      sq += Number(ch);
      continue;
    }
    const code = CHAR_TO_PIECE[ch.toLowerCase()];
    if (!code) throw new Error(`bad FEN char ${ch}`);
    board[sq++] = ch === ch.toUpperCase() ? code : -code;
  }
  let flags = 0;
  if (castling.includes("K")) flags |= CASTLE_WK;
  if (castling.includes("Q")) flags |= CASTLE_WQ;
  if (castling.includes("k")) flags |= CASTLE_BK;
  if (castling.includes("q")) flags |= CASTLE_BQ;
  return {
    board,
    turn: turn === "b" ? -1 : 1,
    castle: flags,
    ep: ep && ep !== "-" ? algToSq(ep) : -1,
    half: Number(half ?? 0),
    full: Number(full ?? 1),
  };
}

export function startPos(): Pos {
  return fromFen(START);
}

/** Is `sq` attacked by any piece of colour `by`? */
export function attacked(board: Int8Array, sq: number, by: Color): boolean {
  const f = fileOf(sq);
  const r = rankOf(sq);

  // Pawns: a white pawn attacks upward (towards rank 0), so it stands one rank below.
  const pawnRank = by === 1 ? r + 1 : r - 1;
  for (const df of [-1, 1]) {
    const pf = f + df;
    if (inside(pf, pawnRank) && board[pawnRank * 8 + pf] === PAWN * by) return true;
  }

  for (const [df, dr] of KNIGHT_STEPS) {
    const nf = f + df;
    const nr = r + dr;
    if (inside(nf, nr) && board[nr * 8 + nf] === KNIGHT * by) return true;
  }

  for (const [df, dr] of KING_STEPS) {
    const nf = f + df;
    const nr = r + dr;
    if (inside(nf, nr) && board[nr * 8 + nf] === KING * by) return true;
  }

  for (const [df, dr] of BISHOP_DIRS) {
    for (let nf = f + df, nr = r + dr; inside(nf, nr); nf += df, nr += dr) {
      const p = board[nr * 8 + nf];
      if (!p) continue;
      if (p === BISHOP * by || p === QUEEN * by) return true;
      break;
    }
  }

  for (const [df, dr] of ROOK_DIRS) {
    for (let nf = f + df, nr = r + dr; inside(nf, nr); nf += df, nr += dr) {
      const p = board[nr * 8 + nf];
      if (!p) continue;
      if (p === ROOK * by || p === QUEEN * by) return true;
      break;
    }
  }

  return false;
}

export function kingSquare(board: Int8Array, color: Color): number {
  const target = KING * color;
  for (let i = 0; i < 64; i++) if (board[i] === target) return i;
  return -1;
}

export function inCheck(pos: Pos, color: Color = pos.turn): boolean {
  const k = kingSquare(pos.board, color);
  return k >= 0 && attacked(pos.board, k, (-color) as Color);
}

function pushPawnMove(out: Move[], board: Int8Array, from: number, to: number, capture?: number) {
  const promoRank = rankOf(to) === 0 || rankOf(to) === 7;
  if (promoRank) {
    for (const promo of [QUEEN, ROOK, BISHOP, KNIGHT]) out.push({ from, to, promo, capture });
  } else {
    out.push({ from, to, capture });
  }
}

export function pseudoMoves(pos: Pos): Move[] {
  const { board, turn } = pos;
  const out: Move[] = [];

  for (let from = 0; from < 64; from++) {
    const piece = board[from];
    if (!piece || Math.sign(piece) !== turn) continue;
    const abs = Math.abs(piece);
    const f = fileOf(from);
    const r = rankOf(from);

    if (abs === PAWN) {
      const dir = turn === 1 ? -1 : 1;
      const startRank = turn === 1 ? 6 : 1;
      const one = (r + dir) * 8 + f;
      if (inside(f, r + dir) && !board[one]) {
        pushPawnMove(out, board, from, one);
        const two = (r + dir * 2) * 8 + f;
        if (r === startRank && !board[two]) out.push({ from, to: two });
      }
      for (const df of [-1, 1]) {
        const nf = f + df;
        const nr = r + dir;
        if (!inside(nf, nr)) continue;
        const to = nr * 8 + nf;
        const target = board[to];
        if (target && Math.sign(target) === -turn) pushPawnMove(out, board, from, to, Math.abs(target));
        else if (!target && to === pos.ep) out.push({ from, to, ep: true, capture: PAWN });
      }
      continue;
    }

    if (abs === KNIGHT || abs === KING) {
      const steps = abs === KNIGHT ? KNIGHT_STEPS : KING_STEPS;
      for (const [df, dr] of steps) {
        const nf = f + df;
        const nr = r + dr;
        if (!inside(nf, nr)) continue;
        const to = nr * 8 + nf;
        const target = board[to];
        if (target && Math.sign(target) === turn) continue;
        out.push({ from, to, capture: target ? Math.abs(target) : undefined });
      }
      continue;
    }

    const dirs = abs === BISHOP ? BISHOP_DIRS : abs === ROOK ? ROOK_DIRS : QUEEN_DIRS;
    for (const [df, dr] of dirs) {
      for (let nf = f + df, nr = r + dr; inside(nf, nr); nf += df, nr += dr) {
        const to = nr * 8 + nf;
        const target = board[to];
        if (!target) {
          out.push({ from, to });
          continue;
        }
        if (Math.sign(target) === -turn) out.push({ from, to, capture: Math.abs(target) });
        break;
      }
    }
  }

  // Castling. Kings start on e1 (60) / e8 (4).
  const kingSq = turn === 1 ? 60 : 4;
  if (board[kingSq] === KING * turn && !attacked(board, kingSq, (-turn) as Color)) {
    const kingSide = turn === 1 ? CASTLE_WK : CASTLE_BK;
    const queenSide = turn === 1 ? CASTLE_WQ : CASTLE_BQ;
    if (pos.castle & kingSide) {
      const rookSq = kingSq + 3;
      if (board[rookSq] === ROOK * turn && !board[kingSq + 1] && !board[kingSq + 2]) {
        if (!attacked(board, kingSq + 1, (-turn) as Color) && !attacked(board, kingSq + 2, (-turn) as Color)) {
          out.push({ from: kingSq, to: kingSq + 2, castle: 1 });
        }
      }
    }
    if (pos.castle & queenSide) {
      const rookSq = kingSq - 4;
      if (board[rookSq] === ROOK * turn && !board[kingSq - 1] && !board[kingSq - 2] && !board[kingSq - 3]) {
        if (!attacked(board, kingSq - 1, (-turn) as Color) && !attacked(board, kingSq - 2, (-turn) as Color)) {
          out.push({ from: kingSq, to: kingSq - 2, castle: -1 });
        }
      }
    }
  }

  return out;
}

function clearCastleFor(flags: number, sq: number): number {
  if (sq === 60) return flags & ~(CASTLE_WK | CASTLE_WQ);
  if (sq === 4) return flags & ~(CASTLE_BK | CASTLE_BQ);
  if (sq === 63) return flags & ~CASTLE_WK;
  if (sq === 56) return flags & ~CASTLE_WQ;
  if (sq === 7) return flags & ~CASTLE_BK;
  if (sq === 0) return flags & ~CASTLE_BQ;
  return flags;
}

export function apply(pos: Pos, m: Move): Pos {
  const board = pos.board.slice();
  const piece = board[m.from];
  const abs = Math.abs(piece);
  const dir = Math.sign(piece);
  let castle = pos.castle;

  board[m.from] = 0;
  if (m.ep) board[m.to + (dir === 1 ? 8 : -8)] = 0;
  board[m.to] = m.promo ? m.promo * dir : piece;

  if (m.castle) {
    const rookFrom = m.castle === 1 ? m.from + 3 : m.from - 4;
    const rookTo = m.castle === 1 ? m.from + 1 : m.from - 1;
    board[rookTo] = board[rookFrom];
    board[rookFrom] = 0;
  }

  castle = clearCastleFor(castle, m.from);
  castle = clearCastleFor(castle, m.to);

  const ep = abs === PAWN && Math.abs(m.to - m.from) === 16 ? (m.from + m.to) / 2 : -1;

  return {
    board,
    turn: (-pos.turn) as Color,
    castle,
    ep,
    half: abs === PAWN || m.capture ? 0 : pos.half + 1,
    full: pos.turn === -1 ? pos.full + 1 : pos.full,
  };
}

export function legalMoves(pos: Pos): Move[] {
  const out: Move[] = [];
  for (const m of pseudoMoves(pos)) {
    const next = apply(pos, m);
    const kingSq = kingSquare(next.board, pos.turn);
    if (kingSq < 0 || !attacked(next.board, kingSq, (-pos.turn) as Color)) out.push(m);
  }
  return out;
}

export type Status = "playing" | "check" | "checkmate" | "stalemate" | "draw";

export function statusOf(pos: Pos): Status {
  const moves = legalMoves(pos);
  if (moves.length > 0) return inCheck(pos) ? "check" : "playing";
  if (inCheck(pos)) return "checkmate";
  return "stalemate";
}

/* ── Evaluation & search ─────────────────────────────────────────────────── */

const VALUE: Record<number, number> = { 1: 100, 2: 320, 3: 330, 4: 500, 5: 900, 6: 0 };

// Mirror-friendly tables for white; black reads them flipped.
const PAWN_TABLE = [
  0, 0, 0, 0, 0, 0, 0, 0, 50, 50, 50, 50, 50, 50, 50, 50, 10, 10, 20, 30, 30, 20, 10, 10, 5, 5, 10, 25, 25, 10, 5, 5, 0, 0, 0, 20,
  20, 0, 0, 0, 5, -5, -10, 0, 0, -10, -5, 5, 5, 10, 10, -20, -20, 10, 10, 5, 0, 0, 0, 0, 0, 0, 0, 0,
];
const KNIGHT_TABLE = [
  -50, -40, -30, -30, -30, -30, -40, -50, -40, -20, 0, 0, 0, 0, -20, -40, -30, 0, 10, 15, 15, 10, 0, -30, -30, 5, 15, 20, 20, 15,
  5, -30, -30, 0, 15, 20, 20, 15, 0, -30, -30, 5, 10, 15, 15, 10, 5, -30, -40, -20, 0, 5, 5, 0, -20, -40, -50, -40, -30, -30,
  -30, -30, -40, -50,
];
const KING_MID = [
  -30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30, -30,
  -40, -40, -50, -50, -40, -40, -30, -20, -30, -30, -40, -40, -30, -30, -20, -10, -20, -20, -20, -20, -20, -20, -10, 20, 20, 0,
  0, 0, 0, 20, 20, 20, 30, 10, 0, 0, 10, 30, 20,
];

const MATE = 1_000_000;

/** Static evaluation, from White's point of view (centipawns). */
export function evaluate(pos: Pos): number {
  let score = 0;
  for (let sq = 0; sq < 64; sq++) {
    const p = pos.board[sq];
    if (!p) continue;
    const abs = Math.abs(p);
    const white = p > 0;
    const tableSq = white ? sq : 63 - sq;
    let value = VALUE[abs];
    if (abs === PAWN) value += PAWN_TABLE[tableSq];
    else if (abs === KNIGHT) value += KNIGHT_TABLE[tableSq];
    else if (abs === KING) value += KING_MID[tableSq];
    else if (abs === BISHOP || abs === QUEEN) value += 6; // small nudge: activity
    score += white ? value : -value;
  }
  return score;
}

interface SearchCtx {
  nodes: number;
  budget: number;
}

function orderMoves(moves: Move[]): Move[] {
  return moves
    .map((m) => ({ m, s: (m.capture ? VALUE[m.capture] : 0) + (m.promo ? VALUE[m.promo] : 0) }))
    .sort((a, b) => b.s - a.s)
    .map((x) => x.m);
}

function negamax(pos: Pos, depth: number, alpha: number, beta: number, ply: number, ctx: SearchCtx): number {
  ctx.nodes++;
  if (ctx.nodes > ctx.budget) return evaluate(pos) * pos.turn;
  const moves = legalMoves(pos);
  if (moves.length === 0) return inCheck(pos) ? -(MATE - ply) : 0;
  if (depth <= 0) return evaluate(pos) * pos.turn;

  let best = -Infinity;
  for (const m of orderMoves(moves)) {
    const score = -negamax(apply(pos, m), depth - 1, -beta, -alpha, ply + 1, ctx);
    if (score > best) best = score;
    if (score > alpha) alpha = score;
    if (alpha >= beta) break;
  }
  return best;
}

/**
 * Picks the rival's move. `depth` 1–3; a small score jitter keeps games fresh
 * instead of replaying the same line every time.
 */
export function chooseMove(pos: Pos, depth: 1 | 2 | 3, rand: () => number = Math.random): Move | null {
  const moves = legalMoves(pos);
  if (moves.length === 0) return null;
  const ctx: SearchCtx = { nodes: 0, budget: depth >= 3 ? 120_000 : 40_000 };
  const scored: { m: Move; s: number }[] = [];
  for (const m of orderMoves(moves)) {
    const s = -negamax(apply(pos, m), depth - 1, -Infinity, Infinity, 1, ctx);
    scored.push({ m, s });
  }
  const best = Math.max(...scored.map((x) => x.s));
  // Near-best moves get a chance: within 40cp at depth 3, 80cp otherwise.
  const slack = depth >= 3 ? 40 : 90;
  const pool = scored.filter((x) => x.s >= best - slack);
  return pool[Math.floor(rand() * pool.length)].m;
}

/** Perft — test-only, exported so the rules can be pinned by counts. */
export function perft(pos: Pos, depth: number): number {
  if (depth === 0) return 1;
  const moves = legalMoves(pos);
  if (depth === 1) return moves.length;
  let total = 0;
  for (const m of moves) total += perft(apply(pos, m), depth - 1);
  return total;
}

export function pieceAt(pos: Pos, sq: number): number {
  return pos.board[sq];
}

export const PIECE_LETTERS: Record<number, string> = { 1: "", 2: "N", 3: "B", 4: "R", 5: "Q", 6: "K" };

/** Simple algebraic-ish label for the move log (no disambiguation needed for the UI). */
export function moveLabel(pos: Pos, m: Move): string {
  if (m.castle) return m.castle === 1 ? "O-O" : "O-O-O";
  const piece = Math.abs(pos.board[m.from]);
  const target = sqToAlg(m.to);
  if (piece === PAWN) {
    if (m.capture) return `${FILES[fileOf(m.from)]}x${target}${m.promo ? "=Q" : ""}`;
    return target;
  }
  return `${PIECE_LETTERS[piece]}${m.capture ? "x" : ""}${target}`;
}
