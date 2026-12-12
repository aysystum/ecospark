"use client";

import Image from "next/image";
import { cn } from "@/lib/cn";

/**
 * The one avatar (Q6): every surface that shows a person renders their
 * profile photo through this component, and accounts without one get the
 * EcoSpark default — initials on the brand gradient. A bare username where
 * an avatar belongs is a defect; this is the fix.
 */

const SIZES = { xs: 24, sm: 32, md: 40, lg: 56, xl: 88 } as const;

export function Avatar({
  username,
  displayName,
  avatarUrl,
  size = "md",
  className,
}: {
  username: string;
  displayName?: string | null;
  avatarUrl?: string | null;
  size?: keyof typeof SIZES;
  className?: string;
}) {
  const px = SIZES[size];
  const label = (displayName || username || "?").trim();
  const initials = label.slice(0, 2).toUpperCase();
  return (
    <span
      className={cn("relative inline-grid shrink-0 place-items-center overflow-hidden rounded-full border border-line-strong bg-gradient-to-br from-ink-3 to-ink-2 text-accent select-none", className)}
      style={{ width: px, height: px }}
      aria-hidden={false}
      role="img"
      aria-label={`${label}'s avatar`}
    >
      {avatarUrl ? (
        <Image src={avatarUrl} alt="" width={px} height={px} unoptimized className="absolute inset-0 size-full object-cover" />
      ) : (
        <span className="font-bold" style={{ fontSize: Math.max(10, px * 0.32) }}>
          {initials}
        </span>
      )}
    </span>
  );
}
