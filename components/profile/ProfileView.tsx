"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { motion } from "motion/react";
import { CalendarDays, CheckCircle2, Flame, Globe2, Leaf, Lock, LockOpen, Pencil, Share2, ShieldCheck, Sparkles, Trophy, Zap } from "lucide-react";
import type { PublicProfileResult } from "@/lib/settings/types";
import type { BannerScene, ProfileIdentity, PublicProfile } from "@/lib/settings/types";
import { ImpactCalendar } from "./ImpactCalendar";
import { computeAchievements } from "@/lib/achievements/engine";
import { formatSpark } from "@/lib/economy/format";
import { TIERS } from "@/lib/economy/tiers";
import { FollowButton } from "@/components/social/FollowButton";
import { FollowListModal } from "@/components/social/FollowListModal";
import { GrowthRings } from "@/components/ui/GrowthRings";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/cn";

/**
 * The profile (§16): a cover that hashes the username into its own gradient,
 * the companion + growth-crest identity block, real stat tiles, and four tabs
 * — Activity, Impact, Achievements, About. Private profiles degrade to an
 * identity card with the one action that changes what you can see: follow.
 */

type Tab = "activity" | "impact" | "achievements" | "about";

export function ProfileView({ result, username }: { result: PublicProfileResult; username: string }) {
  if (result.kind === "not_found") {
    return (
      <div className="mx-auto max-w-3xl px-4 py-20 text-center">
        <p className="font-display text-3xl font-semibold">No one grows here</p>
        <p className="mt-2 text-text-2">There&apos;s no profile named @{username}.</p>
        <Button asChild variant="secondary" className="mt-6">
          <Link href="/community">Back to the community</Link>
        </Button>
      </div>
    );
  }

  if (result.kind === "restricted") {
    return <RestrictedProfile result={result} />;
  }
  return <FullProfile profile={result.profile} viewer={result.viewer} />;
}

/* ── Restricted: private / followers-only ───────────────────────────────── */

function RestrictedProfile({ result }: { result: Extract<PublicProfileResult, { kind: "restricted" }> }) {
  const { identity, viewer, reason } = result;
  return (
    <div className="mx-auto max-w-4xl px-4 pb-16 pt-2 md:px-6">
      <Cover username={identity.username} bannerUrl={identity.bannerUrl} tier={identity.tier} scene={identity.cosmetics.banner?.scene ?? null} />
      <div className="relative z-10 -mt-14 px-2 md:px-6">
        <IdentityBlock identity={identity} large />
        <div className="mt-5 flex flex-wrap items-center gap-3">
          {!viewer.isSelf && <FollowButton username={identity.username} initial={viewer.isFollowing} />}
          {!viewer.isSelf && <ShareButton username={identity.username} />}
        </div>
        <div className="glass grain mt-8 rounded-3xl p-10 text-center">
          <span className="mx-auto grid size-12 place-items-center rounded-2xl bg-accent/10 text-accent">
            {reason === "private" ? <Lock className="size-6" aria-hidden /> : <LockOpen className="size-6" aria-hidden />}
          </span>
          <p className="mt-4 font-display text-xl font-semibold">{reason === "private" ? "This garden is private" : "Followers only"}</p>
          <p className="mx-auto mt-2 max-w-md text-sm text-text-2">
            {reason === "private"
              ? `${identity.displayName} keeps their impact, activity and achievements to themselves.`
              : `Follow ${identity.displayName} to see their impact, activity and achievements.`}
          </p>
        </div>
      </div>
    </div>
  );
}

/* ── Full profile ───────────────────────────────────────────────────────── */

function FullProfile({ profile, viewer }: { profile: PublicProfile; viewer: Extract<PublicProfileResult, { kind: "full" }>["viewer"] }) {
  const [tab, setTab] = useState<Tab>("activity");
  const [listModal, setListModal] = useState<null | "followers" | "following">(null);

  const engineBadges = useMemo(
    () =>
      computeAchievements({
        tasksCompleted: profile.stats.tasksVerified,
        streakCurrent: profile.streakCurrent,
        lifetimeSpark: profile.lifetimePoints,
        co2Kg: profile.stats.co2Grams / 1000,
        followers: profile.stats.followers,
        lessonsCompleted: profile.stats.coursesCompleted * 3,
      }),
    [profile],
  );

  const unlockedCount = engineBadges.filter((b) => b.unlocked).length;

  return (
    <div className="mx-auto max-w-4xl px-4 pb-16 pt-2 md:px-6">
      <Cover username={profile.username} bannerUrl={profile.bannerUrl} tier={profile.tier} scene={profile.cosmetics.banner?.scene ?? null} />
      <div className="relative z-10 -mt-14 px-2 md:px-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <IdentityBlock identity={profile} />
          <div className="flex flex-wrap items-center gap-2">
            {viewer.isSelf ? (
              <Button asChild variant="secondary" size="sm">
                <Link href="/settings">
                  <Pencil className="size-3.5" aria-hidden /> Edit profile
                </Link>
              </Button>
            ) : (
              <FollowButton username={profile.username} initial={viewer.isFollowing} size="sm" />
            )}
            <ShareButton username={profile.username} />
          </div>
        </div>

        {profile.bio && <p className="mt-4 max-w-2xl text-sm leading-relaxed text-text-2">{profile.bio}</p>}

        {/* Stat tiles */}
        <div className="mt-6 grid grid-cols-3 gap-2.5 sm:max-w-md">
          <StatTile onClick={() => setListModal("followers")} value={profile.stats.followers.toLocaleString()} label="Followers" />
          <StatTile onClick={() => setListModal("following")} value={profile.stats.following.toLocaleString()} label="Following" />
          <StatTile value={formatSpark(profile.lifetimePoints)} label="Lifetime" tone="spark" />
        </div>

        {/* Tabs */}
        <div role="tablist" aria-label="Profile sections" className="mt-7 flex gap-1 overflow-x-auto rounded-2xl border border-line bg-ink-2/70 p-1">
          {(
            [
              ["activity", "Activity"],
              ["impact", "Impact"],
              ["achievements", `Achievements${unlockedCount ? ` · ${unlockedCount}` : ""}`],
              ["about", "About"],
            ] as [Tab, string][]
          ).map(([id, label]) => (
            <button
              key={id}
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              className={cn(
                "flex-1 whitespace-nowrap rounded-xl px-4 py-2 text-sm font-semibold transition-colors",
                tab === id ? "bg-accent/15 text-accent" : "text-text-3 hover:text-text-2",
              )}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="mt-5">
          {tab === "activity" && <ActivityTab profile={profile} isSelf={viewer.isSelf} />}
          {tab === "impact" && <ImpactTab profile={profile} />}
          {tab === "achievements" && <AchievementsTab profile={profile} badges={engineBadges} />}
          {tab === "about" && <AboutTab profile={profile} />}
        </div>
      </div>

      {listModal && (
        <FollowListModal
          username={profile.username}
          displayName={profile.displayName}
          initialKind={listModal}
          viewerIsSelf={viewer.isSelf}
          onClose={() => setListModal(null)}
        />
      )}
    </div>
  );
}

/* ── Pieces ─────────────────────────────────────────────────────────────── */

function tierName(tier: string | number): string {
  const t = typeof tier === "number" ? TIERS[tier] : TIERS.find((x) => x.name.toLowerCase() === String(tier).toLowerCase() || String(tier) === String(x.id));
  return t?.name ?? String(tier);
}

function hashHue(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h % 360;
}

const SCENE_TINT: Record<BannerScene, string> = {
  kelp: "radial-gradient(90% 150% at 18% 125%, rgba(70,240,160,0.42), transparent 62%)",
  canopy: "radial-gradient(90% 150% at 72% -25%, rgba(255,203,92,0.36), transparent 62%)",
  glacier: "radial-gradient(95% 160% at 50% 125%, rgba(79,216,255,0.4), transparent 64%)",
};

/**
 * The cover: an uploaded banner when there is one, otherwise a gradient
 * hashed from the username and tinted by the equipped banner cosmetic. The
 * growth crest now reflects the real tier instead of a fixed ring count.
 */
function Cover({ username, bannerUrl, tier, scene }: { username: string; bannerUrl: string | null; tier: number; scene: BannerScene | null }) {
  const hue = hashHue(username);
  // A stored URL can 404 (the object was replaced or removed). Falling back to
  // the generated cover is the difference between a broken image icon and a
  // page that still looks finished.
  const [broken, setBroken] = useState(false);
  const showBanner = Boolean(bannerUrl) && !broken;
  return (
    <div className="relative h-40 overflow-hidden rounded-3xl border border-line md:h-52">
      {showBanner ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={bannerUrl ?? ""} alt="" onError={() => setBroken(true)} className="absolute inset-0 size-full object-cover" />
      ) : (
        <div
          aria-hidden
          className="absolute inset-0"
          style={{
            background: `
              radial-gradient(120% 180% at 85% -20%, hsl(${(hue + 40) % 360} 60% 22% / 0.55), transparent 55%),
              radial-gradient(100% 150% at 15% 120%, hsl(${hue} 55% 18% / 0.6), transparent 60%),
              linear-gradient(160deg, var(--ink-2), var(--ink-0))`,
          }}
        />
      )}
      {!showBanner && scene && <div aria-hidden className="absolute inset-0 mix-blend-screen" style={{ background: SCENE_TINT[scene] }} />}
      <div aria-hidden className={cn("absolute inset-0", showBanner ? "bg-gradient-to-t from-ink-0/85 via-ink-0/15 to-transparent" : "grain")} />
      <div aria-hidden className="absolute right-6 top-1/2 -translate-y-1/2 text-[var(--accent)] opacity-25">
        <GrowthRings tier={Math.max(1, Math.min(5, tier)) as 1 | 2 | 3 | 4 | 5} size={110} />
      </div>
      <div className="absolute left-6 top-5 flex items-center gap-1.5 rounded-full border border-line-strong bg-ink-0/50 px-3 py-1 text-[0.625rem] font-semibold uppercase tracking-[0.16em] text-text-3 backdrop-blur">
        <Leaf className="size-3 text-accent" aria-hidden /> EcoSpark profile
      </div>
    </div>
  );
}

function IdentityBlock({ identity, large = false }: { identity: ProfileIdentity; large?: boolean }) {
  const [broken, setBroken] = useState(false);
  const showAvatar = Boolean(identity.avatarUrl) && !broken;
  const frame = identity.cosmetics.frame;
  const title = identity.cosmetics.title;
  const ring = frame ? { background: `conic-gradient(from 210deg, ${[...frame.colors, frame.colors[0]].join(", ")})` } : undefined;
  return (
    <div className="flex items-end gap-4">
      <span className={cn("relative grid shrink-0 place-items-center rounded-full", frame ? "p-[3px]" : "p-0")} style={ring}>
        <span
          className={cn(
            "grid size-24 place-items-center overflow-hidden rounded-full border-4 border-ink-0 bg-gradient-to-br from-ink-3 to-ink-2 font-display font-bold text-accent",
            !frame && "shadow-[0_0_40px_-8px_var(--accent-glow)]",
          )}
        >
          {showAvatar ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={identity.avatarUrl ?? ""}
              alt={`${identity.displayName}'s profile photo`}
              onError={() => setBroken(true)}
              className="size-full object-cover"
            />
          ) : (
            identity.displayName.slice(0, 2).toUpperCase()
          )}
        </span>
      </span>
      <div className="min-w-0 pb-1">
        {title && (
          <span className="mb-1 inline-block rounded-full border border-[var(--spark)]/30 bg-[var(--spark)]/10 px-2 py-0.5 text-[0.5625rem] font-bold uppercase tracking-[0.14em] text-[var(--spark)]">
            {title.text}
          </span>
        )}
        <h1 className={cn("truncate font-display font-semibold tracking-tight text-text-1", large ? "text-2xl md:text-3xl" : "text-2xl md:text-3xl")}>
          {identity.displayName}
        </h1>
        <p className="mt-0.5 flex flex-wrap items-center gap-2 text-sm text-text-3">
          <span>@{identity.username}</span>
          <span className="rounded-full border border-accent/30 bg-accent/10 px-2 py-0.5 text-[0.625rem] font-bold uppercase tracking-wider text-accent">
            {tierName(identity.tier)}
          </span>
          {identity.prestige > 0 && (
            <span className="rounded-full border border-[var(--spark)]/30 bg-[var(--spark)]/10 px-2 py-0.5 text-[0.625rem] font-bold uppercase tracking-wider text-[var(--spark)]">
              ✦ {identity.prestige} prestige
            </span>
          )}
        </p>
      </div>
    </div>
  );
}

function StatTile({ value, label, tone = "plain", onClick }: { value: string; label: string; tone?: "plain" | "spark"; onClick?: () => void }) {
  const inner = (
    <>
      <span className={cn("tabular font-display text-xl font-bold", tone === "spark" ? "text-[var(--spark)]" : "text-text-1")}>{value}</span>
      <span className="text-[0.625rem] uppercase tracking-[0.14em] text-text-3">{label}</span>
    </>
  );
  const className = "flex flex-col items-start rounded-2xl border border-line bg-ink-2/50 px-3.5 py-2.5 text-left transition-colors hover:border-accent/35";
  return onClick ? (
    <button type="button" onClick={onClick} className={className}>
      {inner}
    </button>
  ) : (
    <div className={className}>{inner}</div>
  );
}

function ShareButton({ username }: { username: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      variant="secondary"
      size="sm"
      onClick={async () => {
        const url = `${location.origin}/u/${username}`;
        try {
          await navigator.clipboard.writeText(url);
        } catch {
          /* clipboard can be blocked; the URL is still in the address bar */
        }
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1800);
      }}
    >
      <Share2 className="size-3.5" aria-hidden /> {copied ? "Copied!" : "Share"}
    </Button>
  );
}

function ActivityTab({ profile, isSelf }: { profile: PublicProfile; isSelf: boolean }) {
  void isSelf;
  if (profile.recent.length === 0) {
    return (
      <EmptyTab
        icon={<CheckCircle2 className="size-7" aria-hidden />}
        title="No verified actions yet"
        body="When tasks get verified they appear here — a living log of real work."
      />
    );
  }
  return (
    <ul className="space-y-2">
      {profile.recent.map((r, i) => (
        <motion.li
          key={r.id}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: Math.min(i * 0.04, 0.2) }}
          className="flex items-center gap-3 rounded-2xl border border-line bg-ink-2/50 px-4 py-3"
        >
          <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-accent/10 text-accent">
            <CheckCircle2 className="size-4.5" aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium text-text-1">{r.title}</p>
            <p className="text-xs text-text-3">
              {new Date(r.verifiedAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })} · {(r.co2Grams / 1000).toFixed(1)} kg CO₂e
            </p>
          </div>
        </motion.li>
      ))}
    </ul>
  );
}

function ImpactTab({ profile }: { profile: PublicProfile }) {
  const co2Kg = profile.stats.co2Grams / 1000;
  const cards = [
    { icon: Globe2, label: "CO₂e averted", value: `${co2Kg < 10 ? co2Kg.toFixed(1) : Math.round(co2Kg).toLocaleString()} kg`, tint: "text-[var(--cat-water)]" },
    { icon: CheckCircle2, label: "Actions verified", value: profile.stats.tasksVerified.toLocaleString(), tint: "text-accent" },
    { icon: Zap, label: "Lifetime Spark", value: formatSpark(profile.lifetimePoints), tint: "text-[var(--spark)]" },
    { icon: Trophy, label: "Best weekly rank", value: profile.stats.bestWeeklyRank ? `#${profile.stats.bestWeeklyRank}` : "—", tint: "text-[var(--cat-learning)]" },
  ];
  return (
    <div className="space-y-4">
      <ImpactCalendar impact={profile.impact} />
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        {cards.map((c) => (
          <div key={c.label} className="rounded-2xl border border-line bg-ink-2/50 p-4">
            <c.icon className={cn("size-5", c.tint)} aria-hidden />
            <p className="tabular mt-2 font-display text-xl font-bold text-text-1">{c.value}</p>
            <p className="text-[0.6875rem] uppercase tracking-wider text-text-3">{c.label}</p>
          </div>
        ))}
      </div>
      <div className="rounded-2xl border border-line bg-ink-2/50 p-5">
        <p className="flex items-center gap-2 text-sm font-semibold text-text-1">
          <Sparkles className="size-4 text-accent" aria-hidden /> What this means
        </p>
        <p className="mt-2 text-sm leading-relaxed text-text-2">
          {co2Kg >= 100
            ? `That's roughly the carbon of not driving a petrol car for ${Math.round(co2Kg / 4.6)} days. Verified, line by line, in the ledger.`
            : co2Kg >= 10
              ? "Ten kilograms of CO₂e is a week of car-free commuting — every gram here was verified, never self-reported."
              : "Every gram here was verified by a photo, a timer or a quiz — never self-reported. The number grows with every completed task."}
        </p>
      </div>
    </div>
  );
}

function AchievementsTab({ profile, badges }: { profile: PublicProfile; badges: ReturnType<typeof computeAchievements> }) {
  const dbUnlocked = profile.achievements;
  // Pinned = the three most recent unlocks. "All badges" then lists the rest,
  // so a badge is never rendered twice (it used to be).
  const pinned = badges.filter((b) => b.unlocked).slice(0, 3);
  const pinnedIds = new Set(pinned.map((b) => b.id));
  return (
    <div>
      {pinned.length > 0 && (
        <>
          <p className="mb-2 text-xs font-semibold uppercase tracking-[0.16em] text-text-3">Pinned · {pinned.length} of {badges.filter((b) => b.unlocked).length} earned</p>
          <div className="grid gap-2.5 sm:grid-cols-3">
            {pinned.map((b) => (
              <BadgeCard key={b.id} badge={b} />
            ))}
          </div>
        </>
      )}
      <p className="mt-6 mb-2 text-xs font-semibold uppercase tracking-[0.16em] text-text-3">All badges</p>
      <div className="grid gap-2.5 sm:grid-cols-2">
        {badges.filter((b) => !pinnedIds.has(b.id)).map((b) => (
          <BadgeCard key={b.id} badge={b} />
        ))}
      </div>
      {dbUnlocked.length > 0 && (
        <>
          <p className="mt-6 mb-2 text-xs font-semibold uppercase tracking-[0.16em] text-text-3">Honours earned on the record</p>
          <ul className="space-y-2">
            {dbUnlocked.map((a) => (
              <li key={a.slug} className="flex items-center gap-3 rounded-2xl border border-line bg-ink-2/50 px-4 py-3">
                <span className="grid size-9 place-items-center rounded-xl bg-[var(--spark)]/10 text-[var(--spark)]">
                  <ShieldCheck className="size-4.5" aria-hidden />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-text-1">{a.name}</p>
                  <p className="truncate text-xs text-text-3">{a.description}</p>
                </div>
                {a.unlockedAt && <span className="shrink-0 text-[0.625rem] text-text-3">{new Date(a.unlockedAt).toLocaleDateString("en-US", { month: "short", year: "numeric" })}</span>}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

function BadgeCard({ badge }: { badge: ReturnType<typeof computeAchievements>[number] }) {
  return (
    <div
      className={cn(
        "relative overflow-hidden rounded-2xl border p-4",
        badge.unlocked ? "border-accent/30 bg-accent/[0.06]" : "border-line bg-ink-2/40 opacity-80",
      )}
    >
      {badge.unlocked && <span aria-hidden className="absolute -right-3 -top-3 size-16 rounded-full bg-accent/15 blur-xl" />}
      <div className="flex items-center gap-3">
        <span
          className={cn("grid size-10 shrink-0 place-items-center rounded-xl", badge.unlocked ? "bg-accent/15 text-accent" : "bg-white/5 text-text-3")}
          style={badge.unlocked ? { boxShadow: "0 0 24px -6px var(--accent-glow)" } : undefined}
        >
          <BadgeIcon name={badge.icon} />
        </span>
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-text-1">{badge.name}</p>
          <p className="truncate text-xs text-text-3">{badge.desc}</p>
        </div>
      </div>
      {!badge.unlocked && (
        <div className="mt-3">
          <div className="h-1.5 overflow-hidden rounded-full bg-ink-3">
            <div className="h-full rounded-full bg-accent/60" style={{ width: `${Math.round(badge.progress * 100)}%` }} />
          </div>
          <p className="tabular mt-1 text-[0.625rem] text-text-3">
            {Math.min(badge.value, badge.goal).toLocaleString()} / {badge.goal.toLocaleString()}
          </p>
        </div>
      )}
    </div>
  );
}

function BadgeIcon({ name }: { name: string }) {
  const icons: Record<string, React.ComponentType<{ className?: string }>> = { Sprout: Leaf, Recycle: Leaf, Medal: Trophy, Flame, Trophy, Zap, Gem: Sparkles, Globe: Globe2, Handshake: Users2, Sparkles, GraduationCap: Trophy };
  const Icon = icons[name] ?? Sparkles;
  return <Icon className="size-5" aria-hidden />;
}

function Users2({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </svg>
  );
}

function AboutTab({ profile }: { profile: PublicProfile }) {
  const rows: [string, React.ReactNode][] = [
    ["Joined", <span key="j" className="flex items-center gap-1.5"><CalendarDays className="size-3.5 text-text-3" aria-hidden /> {new Date(profile.joinedAt).toLocaleDateString("en-US", { month: "long", year: "numeric" })}</span>],
    ["Tier", <span key="t" className="font-semibold text-accent">{tierName(profile.tier)}</span>],
    ["Streak", <span key="s" className="flex items-center gap-1.5"><Flame className="size-3.5 text-[var(--warn)]" aria-hidden /> {profile.streakCurrent} days · best {profile.streakBest}</span>],
    ["Country", profile.country ? profile.country.name : null],
    ["Grove", profile.guild ? <Link key="g" href="/community" className="text-accent hover:underline">{profile.guild.name}</Link> : null],
    ["Visibility", <span key="v" className="capitalize">{profile.visibility === "public" ? "Public profile" : profile.visibility === "followers" ? "Followers only" : "Private"}</span>],
  ];
  return (
    <div className="rounded-3xl border border-line bg-ink-2/40 p-6">
      <dl className="grid gap-x-8 gap-y-4 sm:grid-cols-2">
        {rows.filter(([, v]) => v != null).map(([k, v]) => (
          <div key={k}>
            <dt className="text-xs uppercase tracking-wider text-text-3">{k}</dt>
            <dd className="mt-0.5 text-sm text-text-1">{v}</dd>
          </div>
        ))}
      </dl>
      {!profile.bio && <p className="mt-5 border-t border-line pt-4 text-sm italic text-text-3">This grower hasn&apos;t written a bio yet.</p>}
    </div>
  );
}

function EmptyTab({ icon, title, body }: { icon: React.ReactNode; title: string; body: string }) {
  return (
    <div className="rounded-3xl border border-dashed border-line px-6 py-14 text-center">
      <span className="mx-auto grid size-12 place-items-center rounded-2xl bg-white/5 text-text-3">{icon}</span>
      <p className="mt-3 font-display text-lg font-semibold text-text-1">{title}</p>
      <p className="mx-auto mt-1 max-w-sm text-sm text-text-3">{body}</p>
    </div>
  );
}
