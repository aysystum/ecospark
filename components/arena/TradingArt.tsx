"use client";

import { useId } from "react";
import { cn } from "@/lib/cn";
import type { TradingClassId } from "@/lib/arena/trading";

/**
 * Trading class art, in the same painted-tile language as the game cards but
 * with its own motifs: a currency cross for forex, bullion for metals,
 * candlesticks for the Indian names, a benchmark line for the Nifty and a
 * chaincoin for crypto. ~1KB each, static under reduced motion.
 */

const TILE: Record<TradingClassId, { from: string; to: string; glow: string }> = {
  forex: { from: "#082736", to: "#0b3443", glow: "#4fd8ff" },
  metals: { from: "#3a2a08", to: "#46340d", glow: "#ffcb5c" },
  equities: { from: "#3a0f22", to: "#47142c", glow: "#ff8fab" },
  indices: { from: "#241041", to: "#2d1650", glow: "#b27dff" },
  crypto: { from: "#3b2203", to: "#482b05", glow: "#f7931a" },
};

export function TradingArt({ kind, className, still = false }: { kind: TradingClassId; className?: string; still?: boolean }) {
  const tile = TILE[kind];
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const gid = `ta-${kind}-${uid}`;

  return (
    <svg viewBox="0 0 120 80" className={cn("block", className)} aria-hidden>
      <defs>
        <linearGradient id={`${gid}-bg`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor={tile.from} />
          <stop offset="100%" stopColor={tile.to} />
        </linearGradient>
        <radialGradient id={`${gid}-glow`} cx="0.5" cy="0.44" r="0.68">
          <stop offset="0%" stopColor={tile.glow} stopOpacity="0.45" />
          <stop offset="62%" stopColor={tile.glow} stopOpacity="0.1" />
          <stop offset="100%" stopColor={tile.glow} stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`${gid}-shine`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.35" />
          <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
        </linearGradient>
      </defs>

      <rect width="120" height="80" fill={`url(#${gid}-bg)`} />
      <rect width="120" height="80" fill={`url(#${gid}-glow)`} />

      <g opacity="0.16" stroke={tile.glow} strokeWidth="0.6">
        <path d="M0 20h120M0 40h120M0 60h120" />
        <path d="M20 0v80M40 0v80M60 0v80M80 0v80M100 0v80" />
      </g>

      <g className={still ? undefined : "es-art-idle"} style={{ transformOrigin: "60px 40px" }}>
        <Motif kind={kind} color={tile.glow} shine={`url(#${gid}-shine)`} />
      </g>

      <rect width="120" height="24" fill="#ffffff" opacity="0.05" />
    </svg>
  );
}

function Motif({ kind, color, shine }: { kind: TradingClassId; color: string; shine: string }) {
  switch (kind) {
    case "forex":
      return (
        <g>
          <circle cx="49" cy="40" r="17" fill={color} opacity="0.14" stroke={color} strokeWidth="1.4" />
          <path d="M41 34h11l-3.4-3.4M57 46H46l3.4 3.4" stroke={color} strokeWidth="1.8" fill="none" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="73" cy="40" r="13" fill={color} opacity="0.1" stroke={color} strokeWidth="1.2" />
          <path d="M73 33v14M69 36.5h6.2a3.1 3.1 0 0 1 0 6.2H69" stroke={color} strokeWidth="1.6" fill="none" strokeLinecap="round" />
          <circle cx="49" cy="40" r="17" fill={shine} opacity="0.18" />
        </g>
      );
    case "metals":
      return (
        <g>
          <rect x="38" y="46" width="44" height="13" rx="3" fill={color} opacity="0.55" />
          <rect x="43" y="34" width="34" height="12" rx="3" fill={color} opacity="0.8" />
          <rect x="48" y="23" width="24" height="10" rx="2.5" fill={color} />
          <path d="M48 23h24v4H48z" fill={shine} />
          <path d="M62 18l1.4 3.1 3.1 1.4-3.1 1.4L62 27l-1.4-3.1-3.1-1.4 3.1-1.4z" fill="#fff" opacity="0.85" />
          <path d="M36 30l1 2.2 2.2 1-2.2 1-1 2.2-1-2.2-2.2-1 2.2-1z" fill="#fff" opacity="0.5" />
        </g>
      );
    case "equities":
      return (
        <g strokeLinecap="round">
          <path d="M40 30v22M40 34h8v12h-8z" fill={color} opacity="0.65" stroke={color} strokeWidth="1.2" />
          <path d="M56 24v30M56 30h9v16h-9z" fill={color} opacity="0.9" stroke={color} strokeWidth="1.2" />
          <path d="M73 32v20M73 38h8v10h-8z" fill={color} opacity="0.5" stroke={color} strokeWidth="1.2" />
          <path d="M33 52l14-9 10 4 20-14" stroke="#ffffff" strokeOpacity="0.55" strokeWidth="1.6" fill="none" />
        </g>
      );
    case "indices":
      return (
        <g>
          <path d="M26 56l16-12 12 6 16-14 10-8" stroke={color} strokeWidth="2.2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M26 56l16-12 12 6 16-14 10-8v26H26z" fill={color} opacity="0.18" />
          <circle cx="80" cy="28" r="3.4" fill={color} />
          <circle cx="80" cy="28" r="7" fill="none" stroke={color} strokeOpacity="0.35" strokeWidth="1.2" />
          <path d="M32 24h20M32 30h12" stroke={color} strokeOpacity="0.5" strokeWidth="1.4" strokeLinecap="round" />
        </g>
      );
    case "crypto":
      return (
        <g>
          <path d="M60 22l14 8v16l-14 8-14-8V34z" fill={color} opacity="0.18" stroke={color} strokeWidth="1.5" />
          <path d="M60 27l9.5 5.5v11L60 49l-9.5-5.5v-11z" fill={color} opacity="0.35" />
          <path d="M56 33v14M56 33h5.4a3.5 3.5 0 0 1 0 7H56M56 40h5.8a3.5 3.5 0 0 1 0 7H56M58.5 30v3M58.5 47v3" stroke="#fff" strokeWidth="1.6" fill="none" strokeLinecap="round" />
          <circle cx="76" cy="47" r="4" fill="none" stroke={color} strokeOpacity="0.6" strokeWidth="1.3" />
          <circle cx="44" cy="33" r="3" fill="none" stroke={color} strokeOpacity="0.4" strokeWidth="1.2" />
        </g>
      );
  }
}
