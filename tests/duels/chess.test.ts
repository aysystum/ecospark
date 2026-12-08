import { describe, expect, it } from "vitest";
import {
  BISHOP,
  KNIGHT,
  PAWN,
  QUEEN,
  ROOK,
  algToSq,
  apply,
  chooseMove,
  fromFen,
  legalMoves,
  moveLabel,
  perft,
  startPos,
  statusOf,
} from "@/components/duels/skill/chess/engine";

describe("chess rules", () => {
  it("matches the published perft counts from the starting position", () => {
    const pos = startPos();
    expect(perft(pos, 1)).toBe(20);
    expect(perft(pos, 2)).toBe(400);
    expect(perft(pos, 3)).toBe(8902);
  });

  it("matches Kiwipete — castling, en passant and pins in one position", () => {
    const pos = fromFen("r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1");
    expect(perft(pos, 1)).toBe(48);
    expect(perft(pos, 2)).toBe(2039);
  });

  it("sees check, checkmate and stalemate", () => {
    expect(statusOf(fromFen("4k3/8/8/8/8/8/4R3/4K3 b - - 0 1"))).toBe("check");
    expect(statusOf(fromFen("7k/6Q1/5K2/8/8/8/8/8 b - - 0 1"))).toBe("checkmate");
    expect(statusOf(fromFen("k7/8/1Q6/8/8/8/8/K7 b - - 0 1"))).toBe("stalemate");
  });

  it("offers both promotions and applies them", () => {
    const pos = fromFen("8/P7/8/8/8/8/8/K6k w - - 0 1");
    const moves = legalMoves(pos).filter((m) => m.to === algToSq("a8"));
    expect(moves.map((m) => m.promo).sort((a, b) => a! - b!)).toEqual([KNIGHT, BISHOP, ROOK, QUEEN]);
    const promoted = apply(pos, moves.find((m) => m.promo === QUEEN)!);
    expect(promoted.board[algToSq("a8")]).toBe(QUEEN);
  });

  it("captures en passant and removes the passed pawn", () => {
    const pos = fromFen("4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1");
    const ep = legalMoves(pos).find((m) => m.ep);
    expect(ep).toBeTruthy();
    const next = apply(pos, ep!);
    expect(next.board[algToSq("d5")]).toBe(0);
    expect(next.board[algToSq("d6")]).toBe(PAWN);
  });

  it("castles and moves the rook", () => {
    const pos = fromFen("r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1");
    const short = legalMoves(pos).find((m) => m.castle === 1);
    expect(short).toBeTruthy();
    const next = apply(pos, short!);
    expect(next.board[algToSq("g1")]).toBe(6);
    expect(next.board[algToSq("f1")]).toBe(ROOK);
    expect(next.board[algToSq("h1")]).toBe(0);
  });

  it("makes the king walk out of check instead of staying on the file", () => {
    const pos = fromFen("4k3/8/8/8/8/8/4R3/4K3 b - - 0 1");
    const moves = legalMoves(pos);
    expect(moves.length).toBeGreaterThan(0);
    expect(moves.every((m) => m.to % 8 !== 4)).toBe(true);
  });

  it("picks a legal move for the rival at every depth", () => {
    for (const depth of [1, 2, 3] as const) {
      const pos = startPos();
      const move = chooseMove(pos, depth);
      expect(move).not.toBeNull();
      expect(legalMoves(pos).some((m) => m.from === move!.from && m.to === move!.to)).toBe(true);
    }
  });

  it("labels moves for the log", () => {
    const pos = startPos();
    const e4 = legalMoves(pos).find((m) => m.to === algToSq("e4"))!;
    expect(moveLabel(pos, e4)).toBe("e4");
    const knight = legalMoves(pos).find((m) => m.from === algToSq("g1") && m.to === algToSq("f3"))!;
    expect(moveLabel(pos, knight)).toBe("Nf3");
  });
});
