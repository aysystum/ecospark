import { describe, expect, it } from "vitest";
import { DUEL_RAKE, createDuel, duelsSlice, syncDuels, type DemoDuel } from "@/lib/duels/demo";
import type { DemoLedgerEntry } from "@/lib/demo/ledger-history";
import type { DemoSession } from "@/lib/demo/session";

/**
 * The 1v1 rules the app depends on (§23.2): a lobby post is public until it
 * is taken, and the first verified task settles the duel — long before the
 * window closes.
 */

function session(): DemoSession {
  return {
    id: null,
    touchedAt: Date.now(),
    wallet: { balance: 10_000, locked: 0, lifetime: 10_000, ledger: [], keys: new Map() },
    slices: new Map(),
  };
}

/** A verified-action faucet credit, as the ledger records it. */
function verify(s: DemoSession, at: number, amount = 10): DemoLedgerEntry {
  const entry: DemoLedgerEntry = {
    id: `l${at}`,
    amount,
    lockedDelta: 0,
    balanceAfter: s.wallet.balance + amount,
    lockedAfter: s.wallet.locked,
    reason: "task_verified",
    refType: "task",
    refHref: "/tasks",
    memo: "A task",
    createdAt: new Date(at).toISOString(),
    metadata: {},
  };
  s.wallet.balance += amount;
  s.wallet.ledger.unshift(entry);
  return entry;
}

/** Freeze the clock so a duel's window and the completion times line up. */
function at<T>(when: number, fn: () => T): T {
  const real = Date.now;
  Date.now = () => when;
  try {
    return fn();
  } finally {
    Date.now = real;
  }
}

describe("custom duels in the lobby", () => {
  it("posts publicly with its own title, objective, skill and difficulty", () => {
    const s = session();
    at(1_700_000_000_000, () => {
      const slice = duelsSlice(s);
      const duel = createDuel(slice, s, {
        category: "waste",
        stake: 250,
        duration: "24h",
        mode: "lobby",
        title: "Zero-waste kitchen sprint",
        objective: "Sort the whole kitchen bin correctly.",
        skill: "sorting",
        difficulty: 2,
      });
      expect(duel.isPublic).toBe(true);
      expect(duel.title).toBe("Zero-waste kitchen sprint");
      expect(duel.skill).toBe("sorting");
      expect(duel.difficulty).toBe(2);
      expect(duel.status).toBe("lobby");
      expect(duel.opponent).toBeNull();
    });
  });

  it("locks the poster's stake the moment it is posted", () => {
    const s = session();
    at(1_700_000_000_000, () => {
      const slice = duelsSlice(s);
      const before = s.wallet.balance;
      createDuel(slice, s, { category: "waste", stake: 250, duration: "24h", mode: "lobby", title: "T", objective: "O" });
      expect(s.wallet.balance).toBe(before - 250);
      expect(s.wallet.locked).toBe(250);
    });
  });

  it("keeps a direct challenge private", () => {
    const s = session();
    at(1_700_000_000_000, () => {
      const slice = duelsSlice(s);
      const duel = createDuel(slice, s, { category: "energy", stake: 100, duration: "1h", mode: "direct" });
      expect(duel.isPublic).toBe(false);
      expect(duel.status).toBe("live");
      expect(duel.opponent).not.toBeNull();
    });
  });
});

describe("first to finish", () => {
  function liveDuel(s: DemoSession, now: number): DemoDuel {
    const slice = duelsSlice(s);
    // A rival whose pace makes it a realistic race, started now.
    return createDuel(slice, s, { category: "any", stake: 250, duration: "24h", mode: "direct" });
  }

  it("settles the moment the viewer's first task verifies, not at the deadline", () => {
    const s = session();
    const start = 1_700_000_000_000;
    const duel = at(start, () => liveDuel(s, start));

    // An hour in, the viewer verifies a task — far from the 24h deadline.
    const finish = start + 36e5;
    verify(s, finish);

    at(finish + 1_000, () => {
      const slice = duelsSlice(s);
      syncDuels(slice, s);
      expect(duel.status).toBe("settled");
      expect(duel.settledBy).toBe("finish");
      expect(duel.result).toBe("won");
      expect(duel.payout).toBe(2 * 250 - Math.floor(2 * 250 * DUEL_RAKE));
    });
  });

  it("pays the winner's stake back plus the rival's, less the rake", () => {
    const s = session();
    const start = 1_700_000_000_000;
    const duel = at(start, () => liveDuel(s, start));
    const lockedBefore = s.wallet.locked;

    verify(s, start + 36e5);
    at(start + 36e5 + 1_000, () => syncDuels(duelsSlice(s), s));

    expect(duel.status).toBe("settled");
    expect(s.wallet.locked).toBe(lockedBefore - 250);
    // 500 in, 475 out: the 5% rake is destroyed, exactly as live.
    expect(duel.payout).toBe(475);
  });

  it("settles only once, however often the board is polled", () => {
    const s = session();
    const start = 1_700_000_000_000;
    const duel = at(start, () => liveDuel(s, start));
    verify(s, start + 36e5);
    at(start + 36e5 + 1_000, () => syncDuels(duelsSlice(s), s));
    const won = duelsSlice(s).record.won;
    const balance = s.wallet.balance;

    at(start + 2 * 36e5, () => syncDuels(duelsSlice(s), s));
    expect(duelsSlice(s).record.won).toBe(won);
    expect(s.wallet.balance).toBe(balance);
    expect(duel.status).toBe("settled");
  });

  it("loses when the rival gets there first", () => {
    const s = session();
    const start = 1_700_000_000_000;
    const duel = at(start, () => liveDuel(s, start));

    // No verified task at all: the rival's seeded pace gets there first.
    at(start + 20 * 36e5, () => syncDuels(duelsSlice(s), s));
    expect(duel.status).toBe("settled");
    expect(duel.settledBy).toBe("finish");
    expect(duel.result).toBe("lost");
    expect(duel.payout).toBe(0);
    expect(s.wallet.locked).toBe(0);
  });
});
