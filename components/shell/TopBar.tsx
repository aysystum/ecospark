"use client";

import Link from "next/link";
import { AnimatePresence, motion } from "motion/react";
import { useEffect } from "react";
import { Bell, Lock } from "lucide-react";
import { AnimatedNumber } from "@/components/ui/AnimatedNumber";
import { LogoMark } from "@/components/ui/Logo";
import { SparkIcon } from "@/components/ui/SparkIcon";
import { getBrowserSupabase } from "@/lib/supabase/client";
import { formatSpark } from "@/lib/economy/format";
import { TIERS } from "@/lib/economy/tiers";
import type { Viewer } from "@/lib/data/types";
import { formatCountdown, StreakFlame, useMidnightCountdown } from "./StreakFlame";
import { useViewerStore } from "./viewerStore";
import { Avatar as AvatarPrimitive } from "@/components/ui/Avatar";

export function TopBar({ viewer, unread }: { viewer: Viewer; unread: number }) {
  const hydrate = useViewerStore((s) => s.hydrate);
  const applyWallet = useViewerStore((s) => s.applyWallet);
  const balance = useViewerStore((s) => (s.viewer ? s.balance : viewer.balance));
  const locked = useViewerStore((s) => (s.viewer ? s.locked : viewer.locked));
  const pulse = useViewerStore((s) => s.pulse);
  const left = useMidnightCountdown(viewer.timezone);

  useEffect(() => hydrate(viewer), [viewer, hydrate]);

  // Authoritative balance over Realtime CDC on the user's own wallet row (§8).
  useEffect(() => {
    if (viewer.mode !== "live") return;
    const supabase = getBrowserSupabase();
    if (!supabase) return;
    const channel = supabase
      .channel(`wallet:${viewer.id}`)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "wallets", filter: `user_id=eq.${viewer.id}` }, (payload) => {
        const row = payload.new as { balance: number; locked: number };
        applyWallet({ balance: Number(row.balance), locked: Number(row.locked) });
      })
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [viewer.mode, viewer.id, applyWallet]);

  const atRisk = left !== null && left < 4 * 36e5;

  return (
    <header className="sticky top-0 z-30 border-b border-line bg-ink-0/70 backdrop-blur-xl">
      <div className="flex h-16 items-center gap-2 px-4 md:px-6 lg:px-8">
        <Link href="/dashboard" className="rounded-lg md:hidden" aria-label="EcoSpark dashboard">
          <LogoMark className="size-8" />
        </Link>
        {viewer.mode === "demo" && (
          <span className="hidden items-center gap-1.5 rounded-full border border-spark/25 bg-spark/[0.08] px-2.5 py-1 text-[0.6875rem] font-medium text-spark sm:inline-flex">
            Demo account
          </span>
        )}
        <div className="ml-auto flex items-center gap-1.5 md:gap-2">
          <Link
            href="/wallet"
            className="group relative flex h-10 items-center gap-2 rounded-xl border border-spark/20 bg-spark/[0.06] px-3 transition-colors hover:border-spark/40"
            aria-label={`Balance ${formatSpark(balance)} Spark${locked ? `, ${formatSpark(locked)} locked` : ""}`}
          >
            <SparkIcon className="size-4" />
            <AnimatedNumber value={balance} className="text-sm font-semibold text-spark" />
            {locked > 0 && (
              <span className="hidden items-center gap-1 border-l border-spark/20 pl-2 text-xs text-text-3 sm:flex">
                <Lock className="size-3" aria-hidden />
                <span className="tabular">{formatSpark(locked)}</span>
              </span>
            )}
            <AnimatePresence>
              {pulse > 0 && (
                <motion.span
                  key={pulse}
                  initial={{ opacity: 0.8, scale: 0.9 }}
                  animate={{ opacity: 0, scale: 1.25 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.9 }}
                  className="pointer-events-none absolute inset-0 rounded-xl border-2 border-spark"
                />
              )}
            </AnimatePresence>
          </Link>

          <div
            className="flex h-10 items-center gap-1.5 rounded-xl border border-line px-2.5"
            title={left !== null ? `Streak decided in ${formatCountdown(left)}` : undefined}
          >
            <StreakFlame days={viewer.streakCurrent} size={20} />
            <span className="text-sm font-semibold tabular">{viewer.streakCurrent}</span>
            {left !== null && (
              <span className={`hidden text-xs tabular sm:inline ${atRisk ? "text-warn" : "text-text-3"}`}>· {formatCountdown(left)}</span>
            )}
          </div>

          <Link href="/notifications" className="relative grid size-10 place-items-center rounded-xl border border-line text-text-2 transition-colors hover:text-text-1" aria-label={`Notifications${unread ? `, ${unread} unread` : ""}`}>
            <Bell className="size-[18px]" aria-hidden />
            {unread > 0 && (
              <span className="absolute -right-1 -top-1 grid min-w-[18px] place-items-center rounded-full bg-accent px-1 text-[0.625rem] font-bold text-accent-ink">{unread}</span>
            )}
          </Link>

          <Link href={`/u/${viewer.username}`} className="flex items-center gap-2 rounded-xl py-1 pl-1 pr-1 transition-colors hover:bg-white/[0.04] md:pr-3" aria-label="Your profile">
            <Avatar viewer={viewer} />
            <span className="hidden text-left leading-tight md:block">
              <span className="block text-sm font-medium">{viewer.displayName}</span>
              <span className="block text-[0.6875rem] text-text-3">{TIERS[viewer.tier].name}</span>
            </span>
          </Link>
        </div>
      </div>
    </header>
  );
}

export function Avatar({
  viewer,
  size = 34,
}: {
  viewer: Pick<Viewer, "displayName" | "avatarUrl" | "tier" | "username"> & { frame?: Viewer["frame"] };
  size?: number;
}) {
  // An equipped frame wins over the tier ring: the member paid Spark for it,
  // so it must be the thing they see in the corner of every page.
  if (viewer.frame?.colors?.length) {
    return (
      <AvatarPrimitive
        username={viewer.username}
        displayName={viewer.displayName}
        avatarUrl={viewer.avatarUrl}
        size={size <= 32 ? "sm" : size <= 44 ? "md" : "lg"}
        frame={{ colors: viewer.frame.colors, style: viewer.frame.style as never, rarity: viewer.frame.rarity }}
      />
    );
  }
  const ring = ["#7fd4a3", "#46f0a0", "#2fd6b4", "#4fb6ff", "#b27dff", "#ffcb5c"][viewer.tier];
  return (
    <span
      className="relative grid shrink-0 place-items-center rounded-full font-display text-sm font-semibold text-accent-ink"
      style={{ width: size, height: size, background: `conic-gradient(from 210deg, ${ring}, var(--accent-2), ${ring})`, padding: 2 }}
    >
      <span className="grid size-full place-items-center overflow-hidden rounded-full bg-[linear-gradient(160deg,var(--accent-2),var(--accent))]">
        {viewer.avatarUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={viewer.avatarUrl} alt="" className="size-full object-cover" />
        ) : (
          viewer.displayName.slice(0, 1).toUpperCase()
        )}
      </span>
    </span>
  );
}

export function TopBarSkeleton() {
  return (
    <header className="sticky top-0 z-30 h-16 border-b border-line bg-ink-0/70 backdrop-blur-xl">
      <div className="flex h-full items-center justify-end gap-2 px-6">
        <div className="sheen h-10 w-28 rounded-xl bg-white/[0.04]" />
        <div className="sheen h-10 w-20 rounded-xl bg-white/[0.04]" />
        <div className="sheen size-10 rounded-xl bg-white/[0.04]" />
        <div className="sheen h-10 w-32 rounded-xl bg-white/[0.04]" />
      </div>
    </header>
  );
}
