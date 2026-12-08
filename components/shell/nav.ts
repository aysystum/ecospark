import {
  Bell,
  Gift,
  GraduationCap,
  LayoutDashboard,
  ListChecks,
  MessageCircle,
  Newspaper,
  Settings,
  Swords,
  Target,
  Trophy,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import type { TierId } from "@/lib/economy/tiers";

export interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  minTier?: TierId;
  /** Build-plan phase (§26) in which the section ships. */
  phase: number;
}

export const PRIMARY_NAV: NavItem[] = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard, phase: 4 },
  { href: "/tasks", label: "Tasks", icon: ListChecks, phase: 2 },
  { href: "/learn", label: "Learn", icon: GraduationCap, phase: 9 },
  { href: "/leaderboard", label: "Leaderboard", icon: Trophy, phase: 5 },
  { href: "/rewards", label: "Rewards", icon: Gift, phase: 5 },
  { href: "/wallet", label: "Wallet", icon: Wallet, phase: 2 },
  { href: "/arena", label: "Arena", icon: Swords, minTier: 1, phase: 6 },
  { href: "/duels", label: "Duels", icon: Target, minTier: 1, phase: 7 },
  { href: "/community", label: "Community", icon: Users, phase: 7 },
  { href: "/messages", label: "Messages", icon: MessageCircle, phase: 7 },
  { href: "/news", label: "News", icon: Newspaper, phase: 5 },
];

export const SECONDARY_NAV: NavItem[] = [
  { href: "/notifications", label: "Notifications", icon: Bell, phase: 2 },
  { href: "/settings", label: "Settings", icon: Settings, phase: 1 },
];

/** The five destinations that earn a slot in the mobile tab bar. */
export const MOBILE_NAV = ["/dashboard", "/tasks", "/arena", "/leaderboard", "/wallet"];
