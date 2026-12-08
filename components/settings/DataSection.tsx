"use client";

import { useState } from "react";
import { Archive, Download, FileJson, RotateCcw, Trash2, UndoDot } from "lucide-react";
import { cancelDeletionAction, requestDeletionAction } from "@/app/(app)/settings/actions";
import { Button } from "@/components/ui/Button";
import { Field } from "@/components/ui/Field";
import { formatDate } from "@/lib/settings/time";
import type { DataMode } from "@/lib/settings/types";
import { Card, Note, SectionHeader } from "./controls";
import { Dialog } from "./Dialog";
import { useToast } from "./Toaster";
import type { Tracker } from "./SettingsView";

/** Matches cancel_account_deletion() in migration 1500. */
const GRACE_DAYS = 30;
const GRACE_MS = GRACE_DAYS * 864e5;

const EXPORT_ERRORS: Record<number, string> = {
  401: "Your session has ended. Sign in again, then download your data.",
  429: "You've downloaded your data a few times in a row. Wait ten minutes, then try again.",
};

function filenameFrom(disposition: string | null, fallback: string): string {
  const match = disposition?.match(/filename="?([^";]+)"?/i);
  return match?.[1] ?? fallback;
}

export function DataSection({
  mode,
  serverNow,
  timeZone,
  username,
  deletedAt,
  onDeletion,
  track,
}: {
  mode: DataMode;
  serverNow: number;
  timeZone: string;
  username: string;
  deletedAt: string | null;
  onDeletion: (deletedAt: string | null) => void;
  track: Tracker;
}) {
  return (
    <div className="space-y-5">
      <SectionHeader
        id="settings-data-title"
        icon={Archive}
        title="Your data"
        description="Take a copy of everything EcoSpark stores about you, or close your account."
      />
      <ExportCard mode={mode} />
      <DeletionCard serverNow={serverNow} timeZone={timeZone} username={username} deletedAt={deletedAt} onDeletion={onDeletion} track={track} />
    </div>
  );
}

function ExportCard({ mode }: { mode: DataMode }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  async function download() {
    setBusy(true);
    try {
      const res = await fetch("/settings/export", { cache: "no-store", credentials: "same-origin" });
      if (!res.ok) {
        const body = (await res.text().catch(() => "")).trim();
        toast({ tone: "error", message: EXPORT_ERRORS[res.status] ?? (body && body.length < 200 ? body : "We couldn't build your export right now. Try again in a minute.") });
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filenameFrom(res.headers.get("Content-Disposition"), `ecospark-${new Date().toISOString().slice(0, 10)}.json`);
      document.body.append(a);
      a.click();
      a.remove();
      // Give the browser a moment to start the download before releasing the blob.
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
      toast({ message: mode === "demo" ? "Sample export downloaded. Demo accounts contain sample data only." : "Your data is downloading." });
    } catch {
      toast({ tone: "error", message: "We couldn't reach the server. Check your connection and try again." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card
      title="Download my data"
      description="One JSON file with your profile, settings, wallet ledger, tasks, notifications, follows, purchases, Arena history and companion memories."
    >
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-line bg-ink-1/60 p-4">
        <div className="flex min-w-0 items-center gap-3">
          <span className="grid size-11 shrink-0 place-items-center rounded-xl border border-accent/25 bg-accent/10 text-accent">
            <FileJson className="size-5" aria-hidden />
          </span>
          <div className="min-w-0">
            <p className="font-medium">ecospark-{"{username}"}-{"{date}"}.json</p>
            <p className="text-sm text-text-3">Built fresh each time from what your account can read. Nothing is cached.</p>
          </div>
        </div>
        <Button variant="secondary" onClick={download} loading={busy}>
          <Download className="size-4" aria-hidden /> {busy ? "Preparing" : "Download"}
        </Button>
      </div>
    </Card>
  );
}

function DeletionCard({
  serverNow,
  timeZone,
  username,
  deletedAt,
  onDeletion,
  track,
}: {
  serverNow: number;
  timeZone: string;
  username: string;
  deletedAt: string | null;
  onDeletion: (deletedAt: string | null) => void;
  track: Tracker;
}) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState("");
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const matches = confirm.trim().toLowerCase() === username.toLowerCase();
  const scheduled = deletedAt !== null;
  const purgeAt = scheduled ? Date.parse(deletedAt) + GRACE_MS : 0;
  const daysLeft = scheduled ? Math.max(0, Math.ceil((purgeAt - serverNow) / 864e5)) : 0;

  async function requestDeletion() {
    if (!matches) return;
    setBusy(true);
    setFieldError(null);
    try {
      const res = await track(requestDeletionAction({ confirm }));
      if (!res.ok) {
        setFieldError(res.fields?.confirm ?? res.error);
        toast({ tone: "error", message: res.error });
        return;
      }
      onDeletion(res.data.deletedAt);
      setOpen(false);
      setConfirm("");
      toast({ tone: "info", message: `Your account is scheduled for deletion on ${formatDate(Date.parse(res.data.deletedAt) + GRACE_MS, timeZone)}.` });
    } catch {
      toast({ tone: "error", message: "We couldn't reach the server, so nothing changed. Try again in a moment." });
    } finally {
      setBusy(false);
    }
  }

  async function cancelDeletion() {
    setBusy(true);
    try {
      const res = await track(cancelDeletionAction());
      if (!res.ok) {
        toast({ tone: "error", message: res.error });
        return;
      }
      onDeletion(null);
      toast({ message: "Deletion cancelled. Your account stays exactly as it was." });
    } catch {
      toast({ tone: "error", message: "We couldn't reach the server, so the deletion is still scheduled. Try again in a moment." });
    } finally {
      setBusy(false);
    }
  }

  if (scheduled) {
    return (
      <Card tone="danger" title="Account scheduled for deletion">
        <div className="flex flex-wrap items-center gap-5">
          <div className="grid size-20 shrink-0 place-items-center rounded-3xl border border-danger/30 bg-danger/10 text-center" role="img" aria-label={`${daysLeft} days left`}>
            <span className="font-display text-3xl font-semibold leading-none text-danger tabular">{daysLeft}</span>
            <span className="-mt-3 text-[0.6875rem] uppercase tracking-wider text-text-3">days</span>
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-sm leading-relaxed text-text-2">
              Your profile is hidden from everyone and will be erased on{" "}
              <span className="font-medium text-text-1">{formatDate(purgeAt, timeZone)}</span>. Until then you can cancel and keep everything: Spark, streak, cosmetics and
              history.
            </p>
            <Button variant="secondary" className="mt-4" onClick={cancelDeletion} loading={busy}>
              <UndoDot className="size-4" aria-hidden /> Cancel deletion and keep my account
            </Button>
          </div>
        </div>
      </Card>
    );
  }

  return (
    <Card
      tone="danger"
      title="Delete my account"
      description={`Your profile disappears straight away. After ${GRACE_DAYS} days, your account and everything tied to it is erased for good. Change your mind before then and you can restore it from here.`}
    >
      <ul className="mb-5 grid gap-2 text-sm text-text-2 sm:grid-cols-2">
        {["Your Spark balance and every cosmetic you own", "Your streak, achievements and leaderboard history", "Your Grove membership, posts and follows", "Companion memories and Arena history"].map((item) => (
          <li key={item} className="flex items-start gap-2">
            <Trash2 className="mt-0.5 size-3.5 shrink-0 text-danger" aria-hidden /> {item}
          </li>
        ))}
      </ul>
      <Note tone="info" className="mb-5">
        Want a copy first? Download your data above before you delete. Spark has no cash value and can&apos;t be transferred or paid out.
      </Note>
      <Button variant="danger" onClick={() => setOpen(true)}>
        <Trash2 className="size-4" aria-hidden /> Delete my account
      </Button>

      <Dialog
        open={open}
        onClose={() => !busy && setOpen(false)}
        tone="danger"
        title="Delete your EcoSpark account?"
        description={`You have ${GRACE_DAYS} days to change your mind. After that, nothing can be recovered.`}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void requestDeletion();
          }}
        >
          <Field
            label={`Type your username, ${username}, to confirm`}
            name="delete-confirm"
            id="settings-delete-confirm"
            value={confirm}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            placeholder={username}
            onChange={(e) => {
              setConfirm(e.target.value);
              setFieldError(null);
            }}
            status={fieldError ? "invalid" : matches ? "valid" : "idle"}
            message={fieldError ?? (matches ? "Confirmed. Your profile is hidden as soon as you continue." : " ")}
          />
          <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="ghost" onClick={() => setOpen(false)} disabled={busy}>
              <RotateCcw className="size-4" aria-hidden /> Keep my account
            </Button>
            <Button type="submit" variant="danger" disabled={!matches} loading={busy}>
              Delete in {GRACE_DAYS} days
            </Button>
          </div>
        </form>
      </Dialog>
    </Card>
  );
}
