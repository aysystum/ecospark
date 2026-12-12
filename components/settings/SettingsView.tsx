"use client";

import Link from "next/link";
import { MotionConfig, motion } from "motion/react";
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { AlertTriangle, Archive, BellRing, Check, Eye, HeartPulse, KeyRound, MonitorSmartphone, UserRound, type LucideIcon } from "lucide-react";
import { saveSettingsAction } from "@/app/(app)/settings/actions";
import { Avatar } from "@/components/shell/TopBar";
import { cn } from "@/lib/cn";
import { TIERS } from "@/lib/economy/tiers";
import { storeMotionPreference, storeNo3d } from "@/lib/settings/client-prefs";
import { applySettingsPatch } from "@/lib/settings/defaults";
import type { ProfileValues, SettingsPatch, UserSettings } from "@/lib/settings/schema";
import { formatDate } from "@/lib/settings/time";
import type { AccountSettingsData } from "@/lib/settings/types";
import { AccountSection, type AccountState } from "./AccountSection";
import { ArenaSection } from "./ArenaSection";
import { Note } from "./controls";
import { DataSection } from "./DataSection";
import { GraphicsSection } from "./GraphicsSection";
import { NotificationPrefsSection } from "./NotificationPrefsSection";
import { PrivacySection } from "./PrivacySection";
import { ProfileSection } from "./ProfileSection";
import { ToastProvider, useToast } from "./Toaster";
import { useHashSection } from "./useHashSection";

/** Wraps a server action so the page-level save indicator knows something is in flight. */
export type Tracker = <T>(p: Promise<T>) => Promise<T>;

type SectionId = "profile" | "account" | "privacy" | "notifications" | "graphics" | "arena" | "data";

const SECTIONS: { id: SectionId; label: string; short: string; hint: string; icon: LucideIcon }[] = [
  { id: "profile", label: "Profile", short: "Profile", hint: "Name, home and companion", icon: UserRound },
  { id: "account", label: "Account", short: "Account", hint: "Username, email and sessions", icon: KeyRound },
  { id: "privacy", label: "Privacy", short: "Privacy", hint: "Who sees your profile", icon: Eye },
  { id: "notifications", label: "Notifications", short: "Notifications", hint: "What reaches you, and where", icon: BellRing },
  { id: "graphics", label: "Graphics and motion", short: "Graphics", hint: "Quality, motion and 3D", icon: MonitorSmartphone },
  { id: "arena", label: "Arena and wellbeing", short: "Wellbeing", hint: "Breaks and session reminders", icon: HeartPulse },
  { id: "data", label: "Your data", short: "Data", hint: "Export or delete your account", icon: Archive },
];
const SECTION_IDS = SECTIONS.map((s) => s.id);

/** Other names that deep links use for the same sections. */
const ALIASES: Readonly<Record<string, SectionId>> = {
  wellbeing: "arena",
  "self-exclusion": "arena",
  motion: "graphics",
  display: "graphics",
  quality: "graphics",
  export: "data",
  delete: "data",
  deletion: "data",
  security: "account",
  username: "account",
  password: "account",
};

const GRACE_MS = 30 * 864e5;

const isFailure = (r: unknown) => typeof r === "object" && r !== null && "ok" in r && (r as { ok: unknown }).ok === false;

let patchSeq = 0;

export function SettingsView({ data }: { data: AccountSettingsData }) {
  return (
    <ToastProvider>
      <SettingsShell data={data} />
    </ToastProvider>
  );
}

function SettingsShell({ data }: { data: AccountSettingsData }) {
  const toast = useToast();
  const [active, select] = useHashSection(SECTION_IDS, ALIASES, "profile");

  const [profile, setProfile] = useState<ProfileValues>(data.profile);
  const [account, setAccount] = useState<AccountState>({ username: data.account.username, usernameChangedAt: data.account.usernameChangedAt });
  const [exclusion, setExclusion] = useState(data.arena.selfExcludedUntil);
  const [deletedAt, setDeletedAt] = useState(data.deletion.deletedAt);

  /* ── Save tracking ── */
  const [inflight, setInflight] = useState(0);
  const [last, setLast] = useState<"none" | "ok" | "error">("none");
  const track = useCallback<Tracker>(async (p) => {
    setInflight((n) => n + 1);
    try {
      const r = await p;
      setLast(isFailure(r) ? "error" : "ok");
      return r;
    } catch (e) {
      setLast("error");
      throw e;
    } finally {
      setInflight((n) => n - 1);
    }
  }, []);

  /* ── Optimistic settings document ──
     `confirmed` is the last document the server returned; `pending` holds
     patches still in flight, layered on top for display. Saves run one at a
     time so the server applies them in the order they were made, and a
     failed patch drops out on its own without undoing later ones. */
  const [confirmed, setConfirmed] = useState<UserSettings>(data.settings);
  const [pending, setPending] = useState<{ id: number; patch: SettingsPatch }[]>([]);
  const settings = useMemo(() => pending.reduce((s, p) => applySettingsPatch(s, p.patch), confirmed), [confirmed, pending]);
  const chain = useRef<Promise<unknown>>(Promise.resolve());

  const save = useCallback(
    (patch: SettingsPatch, success?: string, onError?: () => void) => {
      const id = ++patchSeq;
      setPending((p) => [...p, { id, patch }]);
      const run = async (): Promise<{ ok: boolean }> => {
        try {
          const res = await saveSettingsAction(patch);
          if (res.ok) {
            setConfirmed(res.data);
            if (success) toast({ message: success });
            return { ok: true };
          }
          onError?.();
          toast({ tone: "error", message: res.error });
          return { ok: false };
        } catch {
          onError?.();
          toast({ tone: "error", message: "We couldn't reach the server, so that change wasn't saved. Check your connection and try again." });
          return { ok: false };
        } finally {
          setPending((p) => p.filter((x) => x.id !== id));
        }
      };
      const next = chain.current.then(run);
      chain.current = next;
      void track(next);
    },
    [toast, track],
  );

  // Motion and 3D follow the account: mirror the saved choice onto this device once on arrival.
  const initialSettings = useRef(data.settings);
  useEffect(() => {
    storeMotionPreference(initialSettings.current.motion);
    storeNo3d(initialSettings.current.graphics.no3d);
  }, []);

  // Leaving while a save is still in flight asks first.
  const busy = inflight > 0;
  useEffect(() => {
    if (!busy) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [busy]);

  /* ── Navigation ── */
  const contentRef = useRef<HTMLDivElement>(null);
  const choose = useCallback(
    (id: SectionId) => {
      select(id);
      const el = contentRef.current;
      // Scrolled deep into a long section? Start the next one from its top.
      if (el && el.getBoundingClientRect().top < 0) el.scrollIntoView({ block: "start" });
    },
    [select],
  );

  const editHome = useCallback(() => {
    select("profile");
    window.requestAnimationFrame(() => {
      const map = document.querySelector<HTMLElement>('[aria-roledescription="location map"]');
      map?.scrollIntoView({ block: "center" });
      map?.focus({ preventScroll: true });
    });
  }, [select]);

  function onTabKey(e: KeyboardEvent<HTMLButtonElement>, orientation: "vertical" | "horizontal") {
    const n = SECTION_IDS.length;
    const i = SECTION_IDS.indexOf(active);
    const back = orientation === "vertical" ? "ArrowUp" : "ArrowLeft";
    const forward = orientation === "vertical" ? "ArrowDown" : "ArrowRight";
    const j = e.key === forward ? (i + 1) % n : e.key === back ? (i - 1 + n) % n : e.key === "Home" ? 0 : e.key === "End" ? n - 1 : -1;
    if (j < 0) return;
    e.preventDefault();
    const id = SECTION_IDS[j];
    select(id);
    e.currentTarget.closest('[role="tablist"]')?.querySelector<HTMLButtonElement>(`[data-section="${id}"]`)?.focus();
  }

  const displayName = profile.displayName || account.username;
  const saveState = busy ? "saving" : last === "ok" ? "saved" : last === "error" ? "error" : "idle";

  return (
    <MotionConfig reducedMotion={settings.motion === "reduced" ? "always" : "user"}>
      <div className="relative">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-0">
            <h1 className="font-display text-3xl font-semibold tracking-tight md:text-4xl">Settings</h1>
            <p className="mt-1.5 max-w-xl text-text-2">
              {data.mode === "demo"
                ? "You're exploring the demo account. Everything works, and changes last for this browser session."
                : "Your profile, privacy, and how EcoSpark looks and behaves on every device."}
            </p>
          </div>
          <SaveStatus state={saveState} />
        </header>

        {deletedAt && (
          <Note tone="danger" className="mt-5" title="Your account is scheduled for deletion">
            Your profile is hidden, and everything will be erased on {formatDate(Date.parse(deletedAt) + GRACE_MS, profile.timezone)}.{" "}
            <button type="button" onClick={() => choose("data")} className="font-medium text-accent underline-offset-4 hover:underline">
              Review or cancel
            </button>
          </Note>
        )}

        <div className="mt-6 lg:grid lg:grid-cols-[15.5rem_minmax(0,1fr)] lg:gap-8 xl:grid-cols-[17rem_minmax(0,1fr)] xl:gap-10">
          {/* Desktop rail */}
          <aside className="hidden lg:block">
            <div className="sticky top-24 space-y-4">
              <div className="panel grain relative overflow-hidden rounded-[var(--radius-xl)] p-4">
                <div aria-hidden className="pointer-events-none absolute -right-10 -top-12 size-32 rounded-full bg-accent/10 blur-2xl" />
                <div className="relative flex items-center gap-3">
                  <Avatar viewer={{ displayName, username: account.username, avatarUrl: data.account.avatarUrl, tier: data.account.tier }} size={44} />
                  <div className="min-w-0">
                    <p className="truncate font-display font-semibold">{displayName}</p>
                    <p className="truncate text-sm text-text-3">@{account.username}</p>
                  </div>
                </div>
                <div className="relative mt-3 flex items-center justify-between gap-2 border-t border-line pt-3 text-xs">
                  <span className="text-text-3">{TIERS[data.account.tier].name} tier</span>
                  <Link href={`/u/${account.username}`} className="font-medium text-accent underline-offset-4 hover:underline">
                    View public profile
                  </Link>
                </div>
              </div>

              <div role="tablist" aria-orientation="vertical" aria-label="Settings sections" className="flex flex-col gap-1">
                {SECTIONS.map((s) => {
                  const on = active === s.id;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      role="tab"
                      data-section={s.id}
                      aria-selected={on}
                      aria-controls={`settings-panel-${s.id}`}
                      tabIndex={on ? 0 : -1}
                      onClick={() => choose(s.id)}
                      onKeyDown={(e) => onTabKey(e, "vertical")}
                      className={cn(
                        "group relative flex items-center gap-3 rounded-2xl px-3 py-2.5 text-left transition-colors",
                        on ? "text-text-1" : "text-text-2 hover:bg-white/[0.03] hover:text-text-1",
                      )}
                    >
                      {on && (
                        <motion.span
                          layoutId="settings-rail-active"
                          transition={{ type: "spring", stiffness: 420, damping: 36 }}
                          aria-hidden
                          className="absolute inset-0 rounded-2xl border border-line-strong bg-white/[0.06] shadow-[inset_0_1px_0_rgb(255_255_255/0.06)]"
                        />
                      )}
                      <span
                        className={cn(
                          "relative grid size-9 shrink-0 place-items-center rounded-xl border transition-colors",
                          on ? "border-accent/30 bg-accent/12 text-accent shadow-[0_0_24px_-8px_var(--accent-glow)]" : "border-line bg-ink-2 text-text-3 group-hover:text-text-2",
                        )}
                      >
                        <s.icon className="size-[18px]" aria-hidden />
                      </span>
                      <span className="relative min-w-0">
                        <span className="block truncate text-sm font-medium">{s.label}</span>
                        <span className="block truncate text-xs text-text-3">{s.hint}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </aside>

          {/* Mobile and tablet segmented control */}
          <MobileTabs active={active} onChoose={choose} onKey={onTabKey} />

          <div ref={contentRef} className="min-w-0 scroll-mt-36 pt-5 lg:scroll-mt-24 lg:pt-0">
            {SECTIONS.map((s) => (
              <section key={s.id} id={`settings-panel-${s.id}`} role="tabpanel" aria-labelledby={`settings-${s.id}-title`} hidden={active !== s.id}>
                {s.id === "profile" && <ProfileSection data={data} saved={profile} onSaved={setProfile} track={track} />}
                {s.id === "account" && <AccountSection data={data} account={account} onAccountChange={setAccount} track={track} />}
                {s.id === "privacy" && (
                  <PrivacySection settings={settings} save={save} username={account.username} hasHome={profile.home !== null} onEditHome={editHome} />
                )}
                {s.id === "notifications" && <NotificationPrefsSection settings={settings} save={save} />}
                {s.id === "graphics" && <GraphicsSection settings={settings} save={save} companion={profile.companion} />}
                {s.id === "arena" && (
                  <ArenaSection
                    timeZone={profile.timezone}
                    serverNow={data.now}
                    exclusion={exclusion}
                    onExclusion={setExclusion}
                    settings={settings}
                    save={save}
                    track={track}
                  />
                )}
                {s.id === "data" && (
                  <DataSection
                    mode={data.mode}
                    serverNow={data.now}
                    timeZone={profile.timezone}
                    username={account.username}
                    deletedAt={deletedAt}
                    onDeletion={setDeletedAt}
                    track={track}
                  />
                )}
              </section>
            ))}
          </div>
        </div>
      </div>
    </MotionConfig>
  );
}

function MobileTabs({
  active,
  onChoose,
  onKey,
}: {
  active: SectionId;
  onChoose: (id: SectionId) => void;
  onKey: (e: KeyboardEvent<HTMLButtonElement>, orientation: "vertical" | "horizontal") => void;
}) {
  const listRef = useRef<HTMLDivElement>(null);

  // Keep the active pill in view when a deep link or arrow key selects an off-screen section.
  useEffect(() => {
    const list = listRef.current;
    const tab = list?.querySelector<HTMLElement>(`[data-section="${active}"]`);
    if (!list || !tab || list.clientWidth === 0) return;
    const left = tab.offsetLeft - (list.clientWidth - tab.clientWidth) / 2;
    list.scrollTo({ left: Math.max(0, left) });
  }, [active]);

  return (
    <div className="sticky top-16 z-20 -mx-4 border-b border-line bg-ink-0/75 px-4 py-2.5 backdrop-blur-xl md:-mx-6 md:px-6 lg:hidden">
      <div
        ref={listRef}
        role="tablist"
        aria-orientation="horizontal"
        aria-label="Settings sections"
        className="flex gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {SECTIONS.map((s) => {
          const on = active === s.id;
          return (
            <button
              key={s.id}
              type="button"
              role="tab"
              data-section={s.id}
              aria-selected={on}
              aria-controls={`settings-panel-${s.id}`}
              tabIndex={on ? 0 : -1}
              onClick={() => onChoose(s.id)}
              onKeyDown={(e) => onKey(e, "horizontal")}
              className={cn(
                "relative flex shrink-0 items-center gap-2 rounded-xl px-3.5 py-2 text-sm font-medium transition-colors",
                on ? "text-text-1" : "text-text-3 hover:text-text-1",
              )}
            >
              {on && (
                <motion.span
                  layoutId="settings-tabs-active"
                  transition={{ type: "spring", stiffness: 420, damping: 36 }}
                  aria-hidden
                  className="absolute inset-0 rounded-xl border border-line-strong bg-white/[0.07]"
                />
              )}
              <s.icon className={cn("relative size-4", on ? "text-accent" : "")} aria-hidden />
              <span className="relative">{s.short}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function SaveStatus({ state }: { state: "idle" | "saving" | "saved" | "error" }) {
  return (
    <p
      role="status"
      className={cn(
        "flex h-9 items-center gap-2 rounded-full border px-3.5 text-sm transition-colors duration-300",
        state === "saving" && "border-line-strong text-text-2",
        state === "saved" && "border-accent/25 bg-accent/[0.06] text-accent",
        state === "error" && "border-danger/30 bg-danger/[0.07] text-danger",
        state === "idle" && "border-line text-text-3",
      )}
    >
      {state === "saving" && (
        <>
          <span aria-hidden className="size-3.5 animate-spin rounded-full border-2 border-current border-r-transparent" /> Saving
        </>
      )}
      {state === "saved" && (
        <>
          <Check className="size-4" aria-hidden /> All changes saved
        </>
      )}
      {state === "error" && (
        <>
          <AlertTriangle className="size-4" aria-hidden /> Last change didn&apos;t save
        </>
      )}
      {state === "idle" && "Up to date"}
    </p>
  );
}
