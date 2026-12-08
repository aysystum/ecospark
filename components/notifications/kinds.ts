import { Bell, CalendarHeart, Flame, Gift, ListChecks, ShieldCheck, Swords, Trophy, UsersRound, type LucideIcon } from "lucide-react";
import type { NotificationFilterId, NotificationKind } from "@/lib/settings/notifications";

/** How each notification kind looks: icon, colour and a spoken label (colour is never the only cue). */
export const KIND_META: Record<NotificationKind, { label: string; icon: LucideIcon; color: string }> = {
  task: { label: "Task", icon: ListChecks, color: "var(--accent)" },
  streak: { label: "Streak", icon: Flame, color: "#ff8a3d" },
  leaderboard: { label: "Leaderboard", icon: Trophy, color: "var(--spark)" },
  social: { label: "Social", icon: UsersRound, color: "var(--cat-community)" },
  arena: { label: "Arena", icon: Swords, color: "var(--rarity-epic)" },
  reward: { label: "Reward", icon: Gift, color: "var(--rarity-legendary)" },
  event: { label: "World event", icon: CalendarHeart, color: "var(--cat-nature)" },
  system: { label: "Account", icon: ShieldCheck, color: "var(--info)" },
};

export const FILTER_ICON: Record<NotificationFilterId, LucideIcon> = {
  all: Bell,
  task: ListChecks,
  streak: Flame,
  leaderboard: Trophy,
  social: UsersRound,
  arena: Swords,
  system: ShieldCheck,
};

/** What an empty filter says, and where it sends you instead. */
export const FILTER_EMPTY: Record<Exclude<NotificationFilterId, "all">, { title: string; body: string; cta: string; href: string }> = {
  task: {
    title: "No task updates yet",
    body: "Verifications and proof reviews land here. Submit a task and you'll hear back in seconds.",
    cta: "Open today's tasks",
    href: "/tasks",
  },
  streak: {
    title: "No streak alerts",
    body: "We'll warn you here before a streak is at risk, and celebrate the milestones.",
    cta: "Keep the streak going",
    href: "/tasks",
  },
  leaderboard: {
    title: "No leaderboard news",
    body: "Rank changes and your weekly result appear here once you're on the board.",
    cta: "See this week's board",
    href: "/leaderboard",
  },
  social: {
    title: "No social activity yet",
    body: "New followers, Grove invites and replies show up here. Follow a few people to get things moving.",
    cta: "Find people to follow",
    href: "/community",
  },
  arena: {
    title: "No Arena notices",
    body: "Settled markets, liquidations and session check-ins appear here when you play.",
    cta: "Visit the Arena",
    href: "/arena",
  },
  system: {
    title: "No account notices",
    body: "Sign-in alerts, prizes and world events appear here. Nothing needs your attention.",
    cta: "Review account security",
    href: "/settings#account",
  },
};
