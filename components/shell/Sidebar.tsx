"use client";

import { useEffect } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { motion } from "motion/react";
import { Lock, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { LogoMark } from "@/components/ui/Logo";
import { cn } from "@/lib/cn";
import { TIERS } from "@/lib/economy/tiers";
import { MOBILE_NAV, PRIMARY_NAV, SECONDARY_NAV, type NavItem } from "./nav";
import { useRailCollapsed } from "./railStore";
import { useViewerStore } from "./viewerStore";
import "./rail.css";

function isActive(pathname: string, href: string) {
  return pathname === href || pathname.startsWith(`${href}/`);
}

/**
 * Desktop rail. Two states the viewer controls: the compact 76px icon rail and
 * the 232px rail with labels. The choice is remembered per browser; on a first
 * visit the rail follows the breakpoint (icons below xl, labels at xl), which is
 * why the attribute stays unset until the stored preference is read.
 */
export function Sidebar() {
  const pathname = usePathname();
  const { collapsed, known, toggle } = useRailCollapsed();

  // "[" toggles the rail — the shortcut every dense app has.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "[" || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      e.preventDefault();
      toggle();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggle]);

  return (
    <aside
      className="es-rail sticky top-0 hidden h-[100dvh] shrink-0 flex-col border-r border-line bg-ink-1/60 px-3 py-4 backdrop-blur-xl md:flex"
      data-collapsed={known ? (collapsed ? "1" : "0") : undefined}
    >
      <div className="es-rail-head">
        <Link href="/dashboard" className="es-rail-brand" aria-label="EcoSpark dashboard">
          <LogoMark className="size-8 shrink-0" />
          <span className="es-rail-label font-display text-lg font-semibold tracking-tight">
            Eco<span className="text-accent-gradient">Spark</span>
          </span>
        </Link>
      </div>

      <nav aria-label="App" className="es-rail-nav">
        {PRIMARY_NAV.map((item) => (
          <SideLink key={item.href} item={item} active={isActive(pathname, item.href)} />
        ))}
        <div className="hairline-x my-3" />
        {SECONDARY_NAV.map((item) => (
          <SideLink key={item.href} item={item} active={isActive(pathname, item.href)} />
        ))}
      </nav>

      <button
        type="button"
        onClick={toggle}
        className="es-rail-toggle"
        aria-label={collapsed ? "Expand the sidebar" : "Collapse the sidebar"}
        aria-expanded={!collapsed}
        title={`${collapsed ? "Expand" : "Collapse"} sidebar · [ `}
      >
        {collapsed ? <PanelLeftOpen className="size-3.5" aria-hidden /> : <PanelLeftClose className="size-3.5" aria-hidden />}
        <span className="es-rail-toggle-label">{collapsed ? "Expand" : "Collapse"}</span>
      </button>
    </aside>
  );
}

function SideLink({ item, active }: { item: NavItem; active: boolean }) {
  const tier = useViewerStore((s) => s.viewer?.tier);
  const locked = item.minTier !== undefined && tier !== undefined && tier < item.minTier;
  const Icon = item.icon;
  const hint = locked ? `${item.label} — unlocks at ${TIERS[item.minTier!].name}` : item.label;
  return (
    <Link
      href={item.href}
      aria-current={active ? "page" : undefined}
      title={hint}
      aria-label={item.label}
      className={cn(
        "es-rail-link group relative flex h-11 items-center gap-3 rounded-xl px-3 text-sm font-medium transition-colors duration-200",
        active ? "text-text-1" : "text-text-3 hover:bg-white/[0.04] hover:text-text-1",
      )}
    >
      {active && (
        <motion.span
          layoutId="nav-active"
          className="absolute inset-0 rounded-xl border border-line-strong bg-white/[0.06] shadow-[inset_0_1px_0_rgb(255_255_255/0.06)]"
          transition={{ type: "spring", stiffness: 420, damping: 34 }}
        />
      )}
      {active && (
        <span aria-hidden className="es-rail-active-bar absolute -left-3 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-r-full bg-accent shadow-[0_0_12px_var(--accent)]" />
      )}
      <Icon className={cn("relative size-[18px] shrink-0 transition-transform duration-300 group-hover:scale-110", active && "text-accent")} aria-hidden />
      <span className="es-rail-label relative truncate">{item.label}</span>
      {locked && <Lock className="es-rail-lock relative ml-auto size-3.5 text-text-3" aria-label="Locked" />}
    </Link>
  );
}

/** Mobile tab bar — five destinations, thumb-reachable, safe-area aware. */
export function MobileNav() {
  const pathname = usePathname();
  const items = MOBILE_NAV.map((h) => PRIMARY_NAV.find((i) => i.href === h)!);
  return (
    <nav aria-label="App" className="glass fixed inset-x-3 bottom-3 z-40 flex h-16 items-center justify-around rounded-[22px] px-2 pb-[env(safe-area-inset-bottom)] md:hidden">
      {items.map((item) => {
        const active = isActive(pathname, item.href);
        const Icon = item.icon;
        return (
          <Link key={item.href} href={item.href} aria-current={active ? "page" : undefined} className="relative flex flex-1 flex-col items-center gap-1 py-2 text-[0.625rem] font-medium">
            {active && <motion.span layoutId="mnav-active" className="absolute inset-x-2 inset-y-1 rounded-xl bg-white/[0.07]" transition={{ type: "spring", stiffness: 420, damping: 34 }} />}
            <Icon className={cn("relative size-5", active ? "text-accent" : "text-text-3")} aria-hidden />
            <span className={cn("relative", active ? "text-text-1" : "text-text-3")}>{item.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}
