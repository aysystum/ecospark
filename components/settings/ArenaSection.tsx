"use client";

import { useState } from "react";
import { CalendarClock, HeartPulse, LifeBuoy, PauseCircle, ShieldCheck, Timer } from "lucide-react";
import { setSelfExclusionAction } from "@/app/(app)/settings/actions";
import { Button } from "@/components/ui/Button";
import { Field } from "@/components/ui/Field";
import { useNow } from "@/lib/hooks/useNow";
import { cn } from "@/lib/cn";
import { EXCLUSION_OPTIONS, exclusionEnd, parseExclusion, wouldShorten } from "@/lib/settings/exclusion";
import { EXCLUSION_CONFIRM_PHRASE, SESSION_REMINDERS, type ExclusionPeriod, type SessionReminder, type SettingsPatch, type UserSettings } from "@/lib/settings/schema";
import { formatDateTime } from "@/lib/settings/time";
import { Card, ChoiceCards, Note, SectionHeader, Segmented } from "./controls";
import { useToast } from "./Toaster";
import type { Tracker } from "./SettingsView";

function plural(n: number, word: string) {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

/** "6 days, 4 hours left" / "3 hours, 12 minutes left" / "8 minutes left" */
export function formatRemaining(ms: number): string {
  const mins = Math.max(1, Math.ceil(ms / 60_000));
  const d = Math.floor(mins / 1440);
  const h = Math.floor((mins % 1440) / 60);
  const m = mins % 60;
  if (d > 0) return `${plural(d, "day")}${h ? `, ${plural(h, "hour")}` : ""} left`;
  if (h > 0) return `${plural(h, "hour")}${m ? `, ${plural(m, "minute")}` : ""} left`;
  return `${plural(m, "minute")} left`;
}

export function ArenaSection({
  timeZone,
  serverNow,
  exclusion,
  onExclusion,
  settings,
  save,
  track,
}: {
  timeZone: string;
  serverNow: number;
  exclusion: string | null;
  onExclusion: (until: string) => void;
  settings: UserSettings;
  save: (patch: SettingsPatch, success?: string) => void;
  track: Tracker;
}) {
  const toast = useToast();
  const now = useNow(60_000) ?? serverNow;
  const state = parseExclusion(exclusion, now);
  const [period, setPeriod] = useState<ExclusionPeriod | null>(null);
  const [confirm, setConfirm] = useState("");
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const phraseOk = confirm.trim().toLowerCase() === EXCLUSION_CONFIRM_PHRASE;
  const blocked = period ? wouldShorten(state, period, now) : true;
  const canSubmit = !!period && !blocked && phraseOk && !submitting;
  const extending = state.state === "active";

  async function submit() {
    if (!period || !canSubmit) return;
    setSubmitting(true);
    setFieldError(null);
    try {
      const res = await track(setSelfExclusionAction({ period, confirm }));
      if (!res.ok) {
        setFieldError(res.fields?.confirm ?? null);
        toast({ tone: "error", message: res.error });
        return;
      }
      onExclusion(res.data.until);
      setPeriod(null);
      setConfirm("");
      toast({
        message:
          res.data.until === "infinity"
            ? "The Arena is now closed on this account."
            : `The Arena is paused until ${formatDateTime(Date.parse(res.data.until), timeZone)}.`,
      });
    } catch {
      toast({ tone: "error", message: "We couldn't reach the server, so no break was set. Check your connection and try again." });
    } finally {
      setSubmitting(false);
    }
  }

  const chosen = EXCLUSION_OPTIONS.find((o) => o.id === period);
  const actionLabel = !chosen
    ? "Choose a break length"
    : chosen.id === "permanent"
      ? "Close the Arena for good"
      : extending
        ? `Extend my break to ${chosen.label}`
        : `Pause the Arena for ${chosen.label}`;

  return (
    <div className="space-y-5">
      <SectionHeader
        id="settings-arena-title"
        icon={HeartPulse}
        title="Arena and wellbeing"
        description="Spark has no cash value, but chance games can still pull at you. These tools keep play on your terms."
      />

      <StatusCard state={state} now={now} timeZone={timeZone} />

      <Card
        title="Take a break from the Arena"
        description="A break starts immediately and covers every casino game, perpetual and market. You can make a break longer, but never shorter, and it can't be lifted early. Tasks, Learn and rewards keep working."
      >
        {state.state === "permanent" ? (
          <Note tone="private" title="Nothing to extend">
            A permanent break is already in place on this account.
          </Note>
        ) : (
          <form
            className="space-y-5"
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
          >
            <ChoiceCards<ExclusionPeriod>
              name="exclusion"
              legend="Break length"
              tone="danger"
              value={period}
              onChange={setPeriod}
              className="sm:grid-cols-2"
              options={EXCLUSION_OPTIONS.map((o) => {
                const shorter = wouldShorten(state, o.id, now);
                const end = exclusionEnd(o.id, now);
                return {
                  value: o.id,
                  title: o.label,
                  disabled: shorter,
                  icon: o.id === "permanent" ? <ShieldCheck className="size-5" aria-hidden /> : <PauseCircle className="size-5" aria-hidden />,
                  body: shorter
                    ? "Shorter than your current break, so it can't be chosen."
                    : `${o.detail} ${Number.isFinite(end) ? `Ends ${formatDateTime(end, timeZone)}.` : ""}`.trim(),
                };
              })}
            />

            <div className="grid gap-x-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start">
              <Field
                label={`Type "${EXCLUSION_CONFIRM_PHRASE}" to confirm`}
                name="exclusion-confirm"
                id="settings-exclusion-confirm"
                value={confirm}
                autoComplete="off"
                spellCheck={false}
                placeholder={EXCLUSION_CONFIRM_PHRASE}
                onChange={(e) => {
                  setConfirm(e.target.value);
                  setFieldError(null);
                }}
                status={fieldError ? "invalid" : phraseOk ? "valid" : "idle"}
                message={fieldError ?? (period ? "This takes effect the moment you confirm." : "Pick a break length first.")}
              />
              <Button type="submit" variant="danger" className="sm:mt-[1.6rem]" disabled={!canSubmit} loading={submitting}>
                {actionLabel}
              </Button>
            </div>
          </form>
        )}
      </Card>

      <Card
        title={
          <span className="flex items-center gap-2">
            <Timer className="size-4 text-accent" aria-hidden /> Session reminders
          </span>
        }
        description="While you play, we pause to show how long you've been in the Arena and your net result for the session."
      >
        <Segmented<SessionReminder>
          name="session-reminder"
          legend="Remind me every"
          value={settings.arena.sessionReminderMinutes}
          onChange={(m) => save({ arena: { sessionReminderMinutes: m } }, `Check-ins every ${m} minutes while you play.`)}
          options={SESSION_REMINDERS.map((m) => ({ value: m, label: m === 60 ? "Every hour" : `Every ${m} min` }))}
        />
      </Card>

      <Note tone="info" title="Want to talk to someone?">
        <span className="inline-flex flex-wrap items-center gap-x-1">
          <LifeBuoy className="mr-1 inline size-3.5 text-info" aria-hidden />
          Gambling Therapy offers free, confidential support in many languages.{" "}
          <a href="https://www.gamblingtherapy.org" target="_blank" rel="noopener noreferrer" className="font-medium text-accent underline-offset-4 hover:underline">
            Visit gamblingtherapy.org
          </a>
        </span>
      </Note>
    </div>
  );
}

function StatusCard({ state, now, timeZone }: { state: ReturnType<typeof parseExclusion>; now: number; timeZone: string }) {
  const paused = state.state !== "none";
  return (
    <div
      className={cn(
        "glass grain relative flex items-center gap-4 overflow-hidden rounded-[var(--radius-xl)] p-5",
        paused ? "border-warn/25" : "border-accent/20",
      )}
      role="status"
    >
      <div aria-hidden className={cn("absolute inset-y-0 left-0 w-1", paused ? "bg-warn" : "bg-accent")} />
      <span className={cn("grid size-12 shrink-0 place-items-center rounded-2xl", paused ? "bg-warn/12 text-warn" : "bg-accent/12 text-accent")}>
        {paused ? <CalendarClock className="size-6" aria-hidden /> : <ShieldCheck className="size-6" aria-hidden />}
      </span>
      <div className="min-w-0">
        {state.state === "none" && (
          <>
            <p className="font-display text-lg font-semibold">The Arena is open to you</p>
            <p className="mt-0.5 text-sm text-text-2">No break is active. If play stops being fun, you can pause it below in seconds.</p>
          </>
        )}
        {state.state === "active" && (
          <>
            <p className="font-display text-lg font-semibold">Arena paused until {formatDateTime(state.until, timeZone)}</p>
            <p className="mt-0.5 text-sm text-text-2">
              <span className="tabular">{formatRemaining(state.until - now)}</span>. You can extend this break, but not end it early.
            </p>
          </>
        )}
        {state.state === "permanent" && (
          <>
            <p className="font-display text-lg font-semibold">The Arena is closed on this account</p>
            <p className="mt-0.5 text-sm text-text-2">You chose a permanent break. It can&apos;t be reversed. Everything outside the Arena works as before.</p>
          </>
        )}
      </div>
    </div>
  );
}
