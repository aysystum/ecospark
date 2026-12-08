"use client";

import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { BookOpen, Bike, Clock3, Droplets, HeartHandshake, Recycle, Sprout, UserRound, Utensils, Zap } from "lucide-react";
import { saveProfileAction } from "@/app/(app)/settings/actions";
import { Companion, COMPANIONS, COMPANION_IDS } from "@/components/companions/Companion";
import { Button } from "@/components/ui/Button";
import { Field } from "@/components/ui/Field";
import { useNow } from "@/lib/hooks/useNow";
import { cn } from "@/lib/cn";
import { fieldIssues, firstIssue, profileSchema, TASK_CATEGORIES, type DailyGoal, type ProfileValues, type TaskCategoryId } from "@/lib/settings/schema";
import { formatClock, isValidTimeZone } from "@/lib/settings/time";
import type { AccountSettingsData } from "@/lib/settings/types";
import { Combobox, type ComboOption } from "./Combobox";
import { Card, ChoiceCards, SectionHeader, TextArea } from "./controls";
import { LocationPicker } from "./LocationPicker";
import { ProfileMedia } from "./ProfileMedia";
import { useToast } from "./Toaster";
import type { Tracker } from "./SettingsView";

const INTEREST_META: Record<TaskCategoryId, { label: string; icon: typeof Zap }> = {
  energy: { label: "Energy", icon: Zap },
  water: { label: "Water", icon: Droplets },
  waste: { label: "Waste", icon: Recycle },
  transport: { label: "Transport", icon: Bike },
  food: { label: "Food", icon: Utensils },
  nature: { label: "Nature", icon: Sprout },
  community: { label: "Community", icon: HeartHandshake },
  learning: { label: "Learning", icon: BookOpen },
};

const GOALS: { value: DailyGoal; title: string; body: string }[] = [
  { value: 1, title: "Gentle", body: "One task a day keeps your streak alive while the habit forms." },
  { value: 3, title: "Steady", body: "Three a day. The rhythm most people keep up for months." },
  { value: 6, title: "All in", body: "All six daily tasks, for anyone chasing the weekly board." },
];

/** Equality that ignores interest order, so re-toggling the same set isn't "unsaved". */
function profileKey(p: ProfileValues): string {
  return JSON.stringify({ ...p, interests: [...p.interests].sort() });
}

export function ProfileSection({
  data,
  saved,
  onSaved,
  track,
}: {
  data: AccountSettingsData;
  saved: ProfileValues;
  onSaved: (v: ProfileValues) => void;
  track: Tracker;
}) {
  const toast = useToast();
  const reduce = useReducedMotion();
  const now = useNow(30_000);
  const [draft, setDraft] = useState<ProfileValues>(saved);
  const [errors, setErrors] = useState<Partial<Record<string, string>>>({});
  const [saving, setSaving] = useState(false);
  const dirty = profileKey(draft) !== profileKey(saved);

  const zoneOptions = useMemo<ComboOption[]>(
    () => data.timeZones.map((z) => ({ value: z.id, label: z.city, detail: z.region, aside: z.offset, keywords: z.id.replaceAll("_", " ") })),
    [data.timeZones],
  );
  const countryOptions = useMemo<ComboOption[]>(
    () => [{ value: "", label: "Not set", detail: "Hidden from your profile" }, ...data.countries.map((c) => ({ value: c.code, label: c.name, aside: c.code }))],
    [data.countries],
  );

  // Leaving with unsaved edits asks first.
  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty]);

  function set<K extends keyof ProfileValues>(key: K, value: ProfileValues[K]) {
    setDraft((d) => ({ ...d, [key]: value }));
    if (errors[key]) setErrors((e) => ({ ...e, [key]: undefined }));
  }

  function toggleInterest(id: TaskCategoryId) {
    const on = draft.interests.includes(id);
    set("interests", on ? draft.interests.filter((x) => x !== id) : [...draft.interests, id]);
  }

  function detectZone() {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (tz && isValidTimeZone(tz) && data.timeZones.some((z) => z.id === tz)) {
      set("timezone", tz);
      toast({ tone: "info", message: `Timezone set to ${tz.replaceAll("_", " ")}. Save to keep it.` });
    } else {
      toast({ tone: "error", message: "Your browser didn't report a timezone we recognise. Pick one from the list." });
    }
  }

  async function save(e?: FormEvent) {
    e?.preventDefault();
    if (saving) return;
    const parsed = profileSchema.safeParse(draft);
    if (!parsed.success) {
      setErrors(fieldIssues(parsed.error));
      toast({ tone: "error", message: firstIssue(parsed.error) });
      return;
    }
    const previous = saved;
    const submitted = parsed.data;
    setErrors({});
    setDraft(submitted);
    onSaved(submitted); // optimistic: the save bar settles immediately
    setSaving(true);
    try {
      const res = await track(saveProfileAction(submitted));
      if (!res.ok) {
        onSaved(previous);
        setErrors(res.fields ?? {});
        toast({ tone: "error", message: res.error });
        return;
      }
      onSaved(res.data);
      setDraft((d) => (profileKey(d) === profileKey(submitted) ? res.data : d));
      toast({ message: res.demo ? "Profile saved to this demo session." : "Profile saved." });
    } catch {
      onSaved(previous);
      toast({ tone: "error", message: "We couldn't reach the server. Check your connection, then save again." });
    } finally {
      setSaving(false);
    }
  }

  const companion = COMPANIONS[draft.companion];

  return (
    <form onSubmit={save} noValidate className="space-y-5">
      <SectionHeader
        id="settings-profile-title"
        icon={UserRound}
        title="Profile"
        description="How you appear across EcoSpark, where your day starts and ends, and what your daily tasks lean toward."
      />

      <ProfileMedia account={data.account} />

      <Card title="About you" description="Shown on your public profile and next to your name on the boards.">
        <div className="grid gap-x-5 md:grid-cols-2">
          <Field
            label="Display name"
            name="displayName"
            id="settings-display-name"
            value={draft.displayName}
            maxLength={40}
            autoComplete="nickname"
            placeholder={data.account.username}
            onChange={(e) => set("displayName", e.target.value)}
            hint={<span className="tabular">{draft.displayName.length}/40</span>}
            status={errors.displayName ? "invalid" : "idle"}
            message={errors.displayName ?? "Leave empty to show your username."}
          />
          <Combobox
            id="settings-country"
            label="Country"
            value={draft.country}
            options={countryOptions}
            onChange={(v) => set("country", v)}
            placeholder="Not set"
            searchPlaceholder="Search countries"
            error={errors.country}
            hint="Appears on your profile only while your location light is on."
          />
        </div>
        <TextArea
          id="settings-bio"
          label="Bio"
          value={draft.bio}
          onChange={(v) => set("bio", v)}
          max={280}
          rows={3}
          placeholder="What are you working on? A line or two is plenty."
          error={errors.bio}
          hint="Line breaks are kept. Links aren't clickable."
        />
      </Card>

      <Card
        title="Time and place"
        description="Your streak and daily tasks reset at midnight in your timezone."
        aside={
          now !== null && isValidTimeZone(draft.timezone) ? (
            <span className="flex items-center gap-1.5 rounded-full border border-line px-3 py-1 text-xs text-text-2">
              <Clock3 className="size-3.5 text-accent" aria-hidden />
              <span className="tabular">{formatClock(now, draft.timezone)}</span> there now
            </span>
          ) : null
        }
      >
        <div className="grid gap-x-5 md:grid-cols-[minmax(0,1fr)_auto] md:items-start">
          <Combobox
            id="settings-timezone"
            label="Timezone"
            value={draft.timezone}
            options={zoneOptions}
            onChange={(v) => set("timezone", v)}
            searchPlaceholder="Search by city, region or GMT offset"
            emptyText="No timezone matches. Try a nearby major city."
            error={errors.timezone}
            hint="Search by the nearest large city."
          />
          <Button type="button" variant="secondary" className="mb-6 md:mt-[1.6rem]" onClick={detectZone}>
            Use this device&apos;s timezone
          </Button>
        </div>

        <div className="mt-2 border-t border-line pt-5">
          <h4 className="text-[0.9375rem] font-medium">Home location</h4>
          <p className="mb-4 mt-0.5 text-sm text-text-3">Roughly where you live, for your light on the globe.</p>
          <LocationPicker
            value={draft.home}
            onChange={(v) => set("home", v)}
            onError={(message) => toast({ tone: "error", message })}
            error={errors.home}
          />
        </div>
      </Card>

      <Card title="Interests" description="Your daily tasks lean toward these. Pick at least one.">
        <fieldset>
          <legend className="sr-only">Interests</legend>
          <div className="flex flex-wrap gap-2">
            {TASK_CATEGORIES.map((id) => {
              const on = draft.interests.includes(id);
              const meta = INTEREST_META[id];
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={on}
                  onClick={() => toggleInterest(id)}
                  className={cn(
                    "flex items-center gap-2 rounded-full border px-3.5 py-2 text-sm font-medium transition-[background-color,border-color,color,transform] duration-300 ease-[var(--ease-spring)] active:scale-95",
                    on ? "border-transparent text-text-1" : "border-line text-text-2 hover:border-line-strong hover:text-text-1",
                  )}
                  style={on ? { background: `color-mix(in oklab, var(--cat-${id}) 16%, transparent)`, boxShadow: `inset 0 0 0 1.5px var(--cat-${id})` } : undefined}
                >
                  <meta.icon className="size-4" style={{ color: `var(--cat-${id})` }} aria-hidden />
                  {meta.label}
                </button>
              );
            })}
          </div>
        </fieldset>
        <p aria-live="polite" className={cn("mt-3 text-xs", errors.interests ? "text-danger" : "text-text-3")}>
          {errors.interests ?? `${draft.interests.length} of ${TASK_CATEGORIES.length} selected.`}
        </p>
      </Card>

      <Card title="Daily goal" description="How many of today's tasks you aim to verify. You can change it any time.">
        <ChoiceCards
          name="dailyGoal"
          legend="Daily goal"
          value={draft.dailyGoal}
          onChange={(v) => set("dailyGoal", v)}
          className="md:grid-cols-3"
          options={GOALS.map((g) => ({
            value: g.value,
            title: g.title,
            body: g.body,
            icon: <span className="font-display text-lg font-semibold tabular">{g.value}</span>,
          }))}
        />
      </Card>

      <Card title="Companion" description="Your companion appears on your dashboard and profile, and each one brings a small perk.">
        <div className="grid gap-6 md:grid-cols-[minmax(0,17rem)_minmax(0,1fr)] md:items-center">
          <div
            className="relative grid aspect-square place-items-center overflow-hidden rounded-[var(--radius-xl)] border border-line"
            style={{ background: `radial-gradient(70% 60% at 50% 55%, color-mix(in oklab, ${companion.accent} 22%, transparent), transparent 70%), var(--ink-1)` }}
          >
            <div aria-hidden className="absolute inset-x-8 bottom-6 h-px bg-gradient-to-r from-transparent via-white/15 to-transparent" />
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={draft.companion}
                initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.85, y: 10 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.9, y: -6 }}
                transition={{ type: "spring", stiffness: 260, damping: 22 }}
              >
                <Companion id={draft.companion} size={220} title={`${companion.name}, the ${companion.element.toLowerCase()} companion`} />
              </motion.div>
            </AnimatePresence>
          </div>

          <div>
            <p className="font-display text-3xl font-semibold tracking-tight">{companion.name}</p>
            <p className="mt-1 text-sm" style={{ color: companion.accent }}>
              {companion.element} companion
            </p>
            <p className="mt-3 text-sm leading-relaxed text-text-2">{companion.perk}.</p>

            <fieldset className="mt-5">
              <legend className="sr-only">Choose a companion</legend>
              <div className="grid grid-cols-4 gap-2">
                {COMPANION_IDS.map((id) => {
                  const c = COMPANIONS[id];
                  const on = draft.companion === id;
                  return (
                    <label
                      key={id}
                      className={cn(
                        "group flex cursor-pointer flex-col items-center gap-1 rounded-2xl border p-2 pb-2.5 transition-[border-color,background-color] duration-300",
                        "has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent",
                        on ? "border-accent/55 bg-accent/[0.07]" : "border-line hover:border-line-strong hover:bg-white/[0.03]",
                      )}
                    >
                      <input type="radio" name="companion" value={id} checked={on} onChange={() => set("companion", id)} className="sr-only" />
                      <span className={cn("transition-transform duration-500 ease-[var(--ease-spring)]", on ? "scale-105" : "group-hover:scale-105")}>
                        <Companion id={id} size={58} still />
                      </span>
                      <span className={cn("text-xs font-medium", on ? "text-text-1" : "text-text-3")}>{c.name}</span>
                    </label>
                  );
                })}
              </div>
            </fieldset>
          </div>
        </div>
      </Card>

      <AnimatePresence>
        {dirty && (
          <motion.div
            initial={reduce ? { opacity: 0 } : { opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, y: 24 }}
            transition={{ type: "spring", stiffness: 380, damping: 32 }}
            className="sticky bottom-24 z-20 md:bottom-5"
          >
            <div className="glass flex flex-wrap items-center justify-between gap-3 rounded-2xl p-3 pl-4 shadow-[var(--shadow-float)]">
              <p className="text-sm text-text-2">You have unsaved profile changes.</p>
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => {
                    setDraft(saved);
                    setErrors({});
                  }}
                >
                  Discard
                </Button>
                <Button type="submit" loading={saving}>
                  Save changes
                </Button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </form>
  );
}
