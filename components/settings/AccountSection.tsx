"use client";

import { useState } from "react";
import { AtSign, CalendarClock, KeyRound, LogOut, Mail, MailCheck } from "lucide-react";
import { changeUsernameAction, sendPasswordResetAction, signOutOtherSessionsAction } from "@/app/(app)/settings/actions";
import { useViewerStore } from "@/components/shell/viewerStore";
import { Button } from "@/components/ui/Button";
import { Field } from "@/components/ui/Field";
import { SparkIcon } from "@/components/ui/SparkIcon";
import { RESERVED_USERNAMES, usernameSchema } from "@/lib/auth/schemas";
import { SINKS } from "@/lib/economy/constants";
import { formatSpark } from "@/lib/economy/format";
import { formatDate } from "@/lib/settings/time";
import type { AccountSettingsData } from "@/lib/settings/types";
import { Card, Note, SectionHeader } from "./controls";
import { Dialog } from "./Dialog";
import { useToast } from "./Toaster";
import type { Tracker } from "./SettingsView";

const COOLDOWN_MS = SINKS.usernameChangeCooldownDays * 864e5;

export interface AccountState {
  username: string;
  usernameChangedAt: string | null;
}

export function AccountSection({
  data,
  account,
  onAccountChange,
  track,
}: {
  data: AccountSettingsData;
  account: AccountState;
  onAccountChange: (a: AccountState) => void;
  track: Tracker;
}) {
  const toast = useToast();
  const tz = data.profile.timezone;
  const cost = data.account.usernameCost;

  // Live wallet from the shell store once it has hydrated; the server value until then.
  const hydrated = useViewerStore((s) => s.viewer !== null);
  const liveBalance = useViewerStore((s) => s.balance);
  const liveLocked = useViewerStore((s) => s.locked);
  const applyWallet = useViewerStore((s) => s.applyWallet);
  const balance = hydrated ? liveBalance : data.account.balance;
  const locked = hydrated ? liveLocked : data.account.locked;

  const [candidate, setCandidate] = useState("");
  const [serverError, setServerError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [changing, setChanging] = useState(false);

  const nextChangeAt = account.usernameChangedAt ? Date.parse(account.usernameChangedAt) + COOLDOWN_MS : null;
  const coolingDown = nextChangeAt !== null && nextChangeAt > data.now;
  const shortBy = Math.max(0, cost - balance);

  const parsed = usernameSchema.safeParse(candidate);
  const normalized = parsed.success ? parsed.data : candidate.trim().toLowerCase();
  const localError = !candidate.trim()
    ? null
    : !parsed.success
      ? (parsed.error.issues[0]?.message ?? "That username isn't valid.")
      : normalized === account.username
        ? "That's already your username."
        : RESERVED_USERNAMES.has(normalized)
          ? "That username is reserved. Try a variation, for example with a number or underscore."
          : null;
  const error = localError ?? serverError;
  const ready = candidate.trim() !== "" && !localError && !coolingDown && shortBy === 0;

  async function confirmChange() {
    setChanging(true);
    try {
      const res = await track(changeUsernameAction({ username: normalized }));
      if (!res.ok) {
        setServerError(res.fields?.username ?? res.error);
        toast({ tone: "error", message: res.error });
        setConfirming(false);
        return;
      }
      if (res.data.balance !== null) applyWallet({ balance: res.data.balance, locked });
      onAccountChange({ username: res.data.username, usernameChangedAt: new Date().toISOString() });
      setCandidate("");
      setServerError(null);
      setConfirming(false);
      toast({ message: `You're now @${res.data.username}. ${formatSpark(cost)} Spark spent.` });
    } catch {
      toast({ tone: "error", message: "We couldn't reach the server. Nothing was charged. Try again in a moment." });
      setConfirming(false);
    } finally {
      setChanging(false);
    }
  }

  return (
    <div className="space-y-5">
      <SectionHeader
        id="settings-account-title"
        icon={KeyRound}
        title="Account"
        description="Your username, the email you sign in with, and the devices signed in to your account."
      />

      <UsernameCard
        account={account}
        cost={cost}
        balance={balance}
        tz={tz}
        coolingDown={coolingDown}
        nextChangeAt={nextChangeAt}
        candidate={candidate}
        onCandidate={(v) => {
          setCandidate(v);
          setServerError(null);
        }}
        error={error}
        ready={ready}
        shortBy={shortBy}
        onRequest={() => setConfirming(true)}
      />

      <Dialog
        open={confirming}
        onClose={() => !changing && setConfirming(false)}
        tone="spark"
        title={`Change your username to @${normalized}?`}
        description="Your old username becomes available to others, and links to your old profile stop working."
      >
        <dl className="space-y-2 rounded-2xl border border-line bg-ink-1/60 p-4 text-sm">
          <div className="flex items-center justify-between gap-3">
            <dt className="text-text-3">Balance now</dt>
            <dd className="flex items-center gap-1.5 font-medium tabular">
              <SparkIcon className="size-3.5" /> {formatSpark(balance)}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-3">
            <dt className="text-text-3">Username change</dt>
            <dd className="font-medium text-danger tabular">−{formatSpark(cost)}</dd>
          </div>
          <div className="hairline-x my-1" />
          <div className="flex items-center justify-between gap-3">
            <dt className="text-text-2">Balance after</dt>
            <dd className="flex items-center gap-1.5 font-semibold text-spark tabular">
              <SparkIcon className="size-3.5" /> {formatSpark(balance - cost)}
            </dd>
          </div>
        </dl>
        <p className="mt-3 text-xs leading-relaxed text-text-3">
          You can change it again after {formatDate(data.now + COOLDOWN_MS, tz)}. Spark spent on a username isn&apos;t refundable.
        </p>
        <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="ghost" onClick={() => setConfirming(false)} disabled={changing}>
            Keep @{account.username}
          </Button>
          <Button variant="spark" onClick={confirmChange} loading={changing}>
            Spend {formatSpark(cost)} Spark
          </Button>
        </div>
      </Dialog>

      <SignInCard data={data} track={track} />
    </div>
  );
}

function UsernameCard({
  account,
  cost,
  balance,
  tz,
  coolingDown,
  nextChangeAt,
  candidate,
  onCandidate,
  error,
  ready,
  shortBy,
  onRequest,
}: {
  account: AccountState;
  cost: number;
  balance: number;
  tz: string;
  coolingDown: boolean;
  nextChangeAt: number | null;
  candidate: string;
  onCandidate: (v: string) => void;
  error: string | null;
  ready: boolean;
  shortBy: number;
  onRequest: () => void;
}) {
  return (
    <Card
      tone="spark"
      title="Username"
      description={
        <>
          Your username is your profile address and how people mention you. Changing it costs{" "}
          <span className="font-medium text-spark tabular">{formatSpark(cost)} Spark</span> and is possible once every {SINKS.usernameChangeCooldownDays} days.
        </>
      }
      aside={
        <span className="flex items-center gap-1.5 rounded-full border border-spark/25 bg-spark/[0.08] px-3 py-1 text-xs text-spark">
          <SparkIcon className="size-3.5" />
          <span className="tabular">{formatSpark(balance)}</span> available
        </span>
      }
    >
      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-line bg-ink-1/60 px-4 py-3">
        <AtSign className="size-4 text-text-3" aria-hidden />
        <span className="text-sm text-text-3">Current</span>
        <span className="font-display text-lg font-semibold">@{account.username}</span>
        {account.usernameChangedAt && (
          <span className="ml-auto text-xs text-text-3">Changed {formatDate(Date.parse(account.usernameChangedAt), tz)}</span>
        )}
      </div>

      {coolingDown && nextChangeAt !== null ? (
        <Note tone="info" className="mt-4" title="Your next change opens soon">
          You changed your username recently. You can change it again on {formatDate(nextChangeAt, tz)}.
        </Note>
      ) : (
        <form
          className="mt-4 grid gap-x-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start"
          onSubmit={(e) => {
            e.preventDefault();
            if (ready) onRequest();
          }}
        >
          <Field
            label="New username"
            name="username"
            id="settings-new-username"
            value={candidate}
            onChange={(e) => onCandidate(e.target.value)}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={24}
            placeholder="3 to 20 characters"
            adornment={<span className="text-sm text-text-3">@</span>}
            status={error ? "invalid" : ready ? "valid" : "idle"}
            message={
              error ??
              (shortBy > 0
                ? `You need ${formatSpark(shortBy)} more Spark for a change. Verify a few more tasks and come back.`
                : "Lowercase letters, digits and underscores, starting with a letter.")
            }
          />
          <Button type="submit" variant="spark" className="sm:mt-[1.6rem]" disabled={!ready}>
            <SparkIcon className="size-4" /> Change for {formatSpark(cost)}
          </Button>
        </form>
      )}
    </Card>
  );
}

function SignInCard({ data, track }: { data: AccountSettingsData; track: Tracker }) {
  const toast = useToast();
  const [resetState, setResetState] = useState<"idle" | "sending" | "sent">("idle");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const demo = data.mode === "demo";

  async function sendReset() {
    setResetState("sending");
    try {
      const res = await track(sendPasswordResetAction());
      if (!res.ok) {
        setResetState("idle");
        toast({ tone: "error", message: res.error });
        return;
      }
      setSentTo(res.data.email);
      setResetState("sent");
    } catch {
      setResetState("idle");
      toast({ tone: "error", message: "We couldn't reach the server. Check your connection and try again." });
    }
  }

  async function signOutOthers() {
    setSigningOut(true);
    try {
      const res = await track(signOutOtherSessionsAction());
      if (!res.ok) toast({ tone: "error", message: res.error });
      else toast({ message: res.demo ? "The demo account has no other sessions, so there was nothing to sign out." : "Signed out everywhere except this browser." });
    } catch {
      toast({ tone: "error", message: "We couldn't reach the server. Check your connection and try again." });
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <Card title="Sign-in and security" description="EcoSpark signs you in with your email and password.">
      <div className="divide-y divide-line">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4">
          <div className="flex min-w-0 items-center gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-line bg-ink-2 text-text-2">
              <Mail className="size-4" aria-hidden />
            </span>
            <div className="min-w-0">
              <p className="text-sm text-text-3">Email</p>
              <p className="truncate font-medium">{data.account.email ?? "No email on file"}</p>
            </div>
          </div>
          {data.account.createdAt && (
            <span className="flex items-center gap-1.5 text-xs text-text-3">
              <CalendarClock className="size-3.5" aria-hidden /> Member since {formatDate(Date.parse(data.account.createdAt), data.profile.timezone)}
            </span>
          )}
        </div>

        <div className="py-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="max-w-xl">
              <p className="font-medium">Password</p>
              <p className="mt-0.5 text-sm text-text-3">
                We email you a link that sets a new password. It works once and expires after an hour, and using it signs out your other devices.
              </p>
            </div>
            <Button variant="secondary" onClick={sendReset} loading={resetState === "sending"} disabled={resetState === "sent"}>
              {resetState === "sent" ? <MailCheck className="size-4" aria-hidden /> : <KeyRound className="size-4" aria-hidden />}
              {resetState === "sent" ? "Link sent" : "Email me a reset link"}
            </Button>
          </div>
          {resetState === "sent" && (
            <p role="status" className="mt-3 text-sm text-accent">
              {demo
                ? `In the live app, a reset link would go to ${sentTo}. Demo accounts don't send email.`
                : `Sent to ${sentTo}. Check your spam folder if it hasn't arrived in a few minutes.`}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-start justify-between gap-3 pt-4">
          <div className="max-w-xl">
            <p className="font-medium">Other sessions</p>
            <p className="mt-0.5 text-sm text-text-3">
              Lost a phone or signed in on a shared computer? This ends every session except the one you&apos;re using now.
            </p>
          </div>
          <Button variant="secondary" onClick={signOutOthers} loading={signingOut}>
            <LogOut className="size-4" aria-hidden /> Sign out other sessions
          </Button>
        </div>
      </div>
    </Card>
  );
}
