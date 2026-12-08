"use client";

import { useSyncExternalStore } from "react";
import { Bell, BellRing, Flame, Gift, ListChecks, Mail, ShieldCheck, Smartphone, Swords, Trophy, UsersRound } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/cn";
import { CHANNELS, NOTIFY_TOPICS, type Channel, type NotifyTopic, type SettingsPatch, type UserSettings } from "@/lib/settings/schema";
import { Card, Note, SectionHeader, Switch } from "./controls";
import { useToast } from "./Toaster";

const TOPICS: Record<NotifyTopic, { label: string; body: string; icon: typeof Bell; color: string }> = {
  task: { label: "Tasks", body: "Verifications, reviews and proof that needs another look.", icon: ListChecks, color: "var(--accent)" },
  streak: { label: "Streaks", body: "A warning before your streak breaks, and milestone rewards.", icon: Flame, color: "#ff8a3d" },
  leaderboard: { label: "Leaderboard", body: "Rank changes and your result when the week closes.", icon: Trophy, color: "var(--spark)" },
  social: { label: "Social", body: "New followers, Grove activity and replies to you.", icon: UsersRound, color: "var(--cat-community)" },
  arena: { label: "Arena", body: "Settled markets, liquidations and session check-ins.", icon: Swords, color: "var(--rarity-epic)" },
  event: { label: "Events and rewards", body: "World events, weekly prizes and referral bonuses.", icon: Gift, color: "var(--cat-nature)" },
  system: { label: "Account and security", body: "Sign-ins, password changes and account notices.", icon: ShieldCheck, color: "var(--info)" },
};

const CHANNEL_META: Record<Channel, { label: string; icon: typeof Bell; phrase: string }> = {
  inApp: { label: "In-app", icon: Bell, phrase: "in the app" },
  email: { label: "Email", icon: Mail, phrase: "by email" },
  push: { label: "Push", icon: Smartphone, phrase: "as push notifications" },
};

/* ── Browser push permission, as an external store ──────────────────────── */

type PushState = "unsupported" | NotificationPermission;
const pushListeners = new Set<() => void>();

function subscribePush(cb: () => void) {
  pushListeners.add(cb);
  let status: PermissionStatus | null = null;
  let cancelled = false;
  navigator.permissions
    ?.query({ name: "notifications" as PermissionName })
    .then((s) => {
      if (cancelled) return;
      status = s;
      s.addEventListener("change", cb);
    })
    .catch(() => {});
  return () => {
    cancelled = true;
    pushListeners.delete(cb);
    status?.removeEventListener("change", cb);
  };
}

const readPush = (): PushState => (typeof window === "undefined" || !("Notification" in window) ? "unsupported" : Notification.permission);

export function NotificationPrefsSection({ settings, save }: { settings: UserSettings; save: (patch: SettingsPatch, success?: string) => void }) {
  const toast = useToast();
  const push = useSyncExternalStore(subscribePush, readPush, (): PushState => "default");

  function toggle(topic: NotifyTopic, channel: Channel, on: boolean) {
    save({ notifications: { [topic]: { [channel]: on } } } as SettingsPatch);
  }

  async function askPermission() {
    try {
      const result = await Notification.requestPermission();
      pushListeners.forEach((l) => l());
      toast(
        result === "granted"
          ? { message: "Push is allowed in this browser." }
          : { tone: "error", message: "Push stays off in this browser. You can allow it later in your browser's site settings." },
      );
    } catch {
      toast({ tone: "error", message: "This browser couldn't ask for permission. Try again from your browser's site settings." });
    }
  }

  const anyPush = NOTIFY_TOPICS.some((t) => settings.notifications[t].push);

  return (
    <div className="space-y-5">
      <SectionHeader
        id="settings-notifications-title"
        icon={BellRing}
        title="Notifications"
        description="Pick what reaches you, and where. Account and security notices always arrive in the app and by email."
      />

      <Card title="Channels by topic">
        <div className="hidden grid-cols-[minmax(0,1fr)_repeat(3,5rem)] items-end gap-2 border-b border-line pb-3 text-xs font-medium text-text-3 md:grid">
          <span>Topic</span>
          {CHANNELS.map((c) => {
            const Icon = CHANNEL_META[c].icon;
            return (
              <span key={c} className="flex flex-col items-center gap-1">
                <Icon className="size-4" aria-hidden />
                {CHANNEL_META[c].label}
              </span>
            );
          })}
        </div>
        <ul className="divide-y divide-line">
          {NOTIFY_TOPICS.map((topic) => {
            const meta = TOPICS[topic];
            const prefs = settings.notifications[topic];
            return (
              <li key={topic} className="grid gap-3 py-4 md:grid-cols-[minmax(0,1fr)_repeat(3,5rem)] md:items-center md:gap-2">
                <div className="flex min-w-0 items-start gap-3">
                  <span
                    className="grid size-9 shrink-0 place-items-center rounded-xl"
                    style={{ background: `color-mix(in oklab, ${meta.color} 14%, transparent)`, color: meta.color }}
                  >
                    <meta.icon className="size-4" aria-hidden />
                  </span>
                  <div className="min-w-0">
                    <p className="font-medium">{meta.label}</p>
                    <p className="mt-0.5 text-sm leading-relaxed text-text-3">{meta.body}</p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-x-5 gap-y-2 pl-12 md:contents">
                  {CHANNELS.map((channel) => {
                    const locked = topic === "system" && channel !== "push";
                    return (
                      <div key={channel} className="flex items-center gap-2 md:justify-center">
                        <Switch
                          size="sm"
                          checked={prefs[channel]}
                          locked={locked}
                          label={locked ? `${meta.label} ${CHANNEL_META[channel].phrase}: always on` : `${meta.label} ${CHANNEL_META[channel].phrase}`}
                          onCheckedChange={(on) => toggle(topic, channel, on)}
                        />
                        <span className={cn("text-xs text-text-3 md:hidden", locked && "text-text-2")}>
                          {CHANNEL_META[channel].label}
                          {locked ? ", always on" : ""}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </li>
            );
          })}
        </ul>
      </Card>

      <Card
        title="Push on this browser"
        description="Push preferences follow your account. Each browser also needs your permission before anything can appear."
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="flex items-center gap-2 text-sm">
            <span
              aria-hidden
              className={cn(
                "size-2 rounded-full",
                push === "granted" ? "bg-accent shadow-[0_0_8px_var(--accent)]" : push === "denied" ? "bg-danger" : "bg-text-3",
              )}
            />
            {push === "granted" && "Allowed in this browser."}
            {push === "denied" && "Blocked in this browser. Allow it in your browser's site settings."}
            {push === "default" && "Not allowed yet."}
            {push === "unsupported" && "This browser doesn't support push notifications."}
          </p>
          {push === "default" && (
            <Button variant="secondary" onClick={askPermission}>
              <Smartphone className="size-4" aria-hidden /> Allow push here
            </Button>
          )}
        </div>
        {!anyPush && push === "granted" && (
          <Note tone="info" className="mt-4">
            Every push toggle above is off, so this browser stays quiet until you switch one on.
          </Note>
        )}
      </Card>
    </div>
  );
}
