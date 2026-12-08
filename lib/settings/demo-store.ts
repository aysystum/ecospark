import "server-only";

import { DEMO_VIEWER } from "@/lib/demo/fixtures";
import { creditDemo, demoSlice, mutateDemoSession, peekDemoSlice, readDemoSession, type DemoSession } from "@/lib/demo/session";
import { DEMO_INITIAL_FOLLOWING, DEMO_PROFILE, DEMO_SETTINGS, demoNotifications } from "./demo-data";
import type { NotificationEntry } from "./notifications";
import type { ProfileValues, UserSettings } from "./schema";

/**
 * Settings, Notifications and follows in demo mode — a slice of the visitor's
 * shared demo session (lib/demo/session.ts), so every action "succeeds", the
 * UI reflects it, and Spark spent here (a username change) leaves the same
 * wallet the Arena and the shop use.
 *
 * `balance` is a live view of the shared wallet; spend through
 * `spendDemoSpark`, which writes a ledger line, rather than assigning to it.
 */

export interface DemoAccountState {
  username: string;
  usernameChangedAt: string | null;
  profile: ProfileValues;
  settings: UserSettings;
  selfExcludedUntil: string | null;
  deletedAt: string | null;
  notifications: NotificationEntry[];
  following: string[];
}

export interface DemoAccount extends DemoAccountState {
  readonly balance: number;
}

const KEY = "account";

function seed(now: number): DemoAccountState {
  return {
    username: DEMO_VIEWER.username,
    usernameChangedAt: null,
    profile: structuredClone(DEMO_PROFILE),
    settings: structuredClone(DEMO_SETTINGS),
    selfExcludedUntil: null,
    deletedAt: null,
    notifications: demoNotifications(now),
    following: [...DEMO_INITIAL_FOLLOWING],
  };
}

function view(s: DemoSession, state: DemoAccountState): DemoAccount {
  return Object.defineProperty(state, "balance", { get: () => s.wallet.balance, enumerable: true, configurable: true }) as DemoAccount;
}

/** The visitor's demo account, or fresh fixtures if they haven't changed anything. Read-only use. */
export async function readDemoAccount(): Promise<DemoAccount> {
  const s = await readDemoSession();
  return view(s, peekDemoSlice(s, KEY, () => seed(Date.now())));
}

/**
 * Mutate the visitor's demo account. Call only from Server Actions or Route
 * Handlers — the first call sets the session cookie.
 */
export async function updateDemoAccount<T>(fn: (acct: DemoAccount, session: DemoSession) => T): Promise<T> {
  return mutateDemoSession((s) => fn(view(s, demoSlice(s, KEY, () => seed(Date.now()))), s));
}

/** Debit a sink from the shared demo wallet with a ledger line. Throws DemoLedgerError when short. */
export function spendDemoSpark(
  s: DemoSession,
  amount: number,
  p: { reason: "username_change"; memo: string; refHref?: string | null },
): number {
  creditDemo(s, { amount: -amount, reason: p.reason, memo: p.memo, refType: "profile", refHref: p.refHref ?? null });
  return s.wallet.balance;
}

/** Add a notification to the visitor's demo inbox (newest first). */
export function pushDemoNotification(s: DemoSession, n: Omit<NotificationEntry, "id" | "createdAt" | "read">): void {
  const acct = demoSlice(s, KEY, () => seed(Date.now()));
  acct.notifications.unshift({ ...n, id: `dn${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`, createdAt: new Date().toISOString(), read: false });
}
