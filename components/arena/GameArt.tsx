"use client";

import { useId } from "react";
import { cn } from "@/lib/cn";
import type { ArenaGameId } from "@/lib/arena/views";

/**
 * Game tiles, Stake-style: one bold gradient, one big icon, a soft glow.
 * Crisp at 40px in the picker and at hero size, ~1KB each, static under
 * `prefers-reduced-motion`. The palette stays inside the house: mints for
 * the classics, gold for the premium tables.
 */

const TILE: Record<ArenaGameId, { from: string; to: string; glow: string; label: string }> = {
  crash: { from: "#0d3a2a", to: "#123f2e", glow: "#46f0a0", label: "Crash" },
  dice: { from: "#0e2f38", to: "#123a44", glow: "#4fd8ff", label: "Dice" },
  limbo: { from: "#12301f", to: "#173f2a", glow: "#b8f56a", label: "Limbo" },
  mines: { from: "#3a1420", to: "#451a28", glow: "#ff5d6c", label: "Mines" },
  plinko: { from: "#2a1a3e", to: "#33204a", glow: "#b27dff", label: "Plinko" },
  hilo: { from: "#1c2c3e", to: "#24374e", glow: "#7aa7ff", label: "Hi-Lo" },
  tower: { from: "#3a2c12", to: "#463618", glow: "#ffcb5c", label: "Tower" },
  keno: { from: "#123028", to: "#173c31", glow: "#52d98a", label: "Keno" },
  wheel: { from: "#3e1a30", to: "#4a2038", glow: "#ff4f8b", label: "Wheel" },
  blackjack: { from: "#0f2e2a", to: "#143a34", glow: "#4fc3f7", label: "Blackjack" },
};

export function GameArt({ game, className, still = false }: { game: ArenaGameId; className?: string; still?: boolean }) {
  const tile = TILE[game];
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const gid = `gg-${game}-${uid}`;
  const Icon = ICONS[game];

  return (
    <svg viewBox="0 0 120 80" className={cn("block", className)} aria-hidden>
      <defs>
        <linearGradient id={`${gid}-bg`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor={tile.from} />
          <stop offset="100%" stopColor={tile.to} />
        </linearGradient>
        <radialGradient id={`${gid}-glow`} cx="0.5" cy="0.42" r="0.65">
          <stop offset="0%" stopColor={tile.glow} stopOpacity="0.5" />
          <stop offset="60%" stopColor={tile.glow} stopOpacity="0.12" />
          <stop offset="100%" stopColor={tile.glow} stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect width="120" height="80" fill={`url(#${gid}-bg)`} />
      <rect width="120" height="80" fill={`url(#${gid}-glow)`} />
      <g className={still ? undefined : "es-art-idle"} style={{ transformOrigin: "60px 40px" }}>
        <Icon color={tile.glow} />
      </g>
      {/* Top sheen */}
      <rect width="120" height="26" fill="white" opacity="0.04" />
    </svg>
  );
}

/* ── Icons: big, geometric, readable at 30px ─────────────────────────────── */

type IconFn = (p: { color: string }) => React.ReactElement;

const ICONS: Record<ArenaGameId, IconFn> = {
  crash: ({ color }) => (
    <g fill="none" stroke={color} strokeWidth="4" strokeLinecap="round">
      <path d="M18 62 C 40 60, 66 50, 84 28" />
      <path d="M84 28 l 10 -12" strokeWidth="6" />
      <circle cx="84" cy="28" r="5" fill={color} stroke="none" />
      <path d="M18 62 L 84 62" opacity="0.35" strokeWidth="2" />
    </g>
  ),
  dice: ({ color }) => (
    <g>
      <rect x="38" y="22" width="36" height="36" rx="8" fill="none" stroke={color} strokeWidth="4" />
      {[["49", "33"], ["61", "45"], ["49", "47"], ["61", "33"], ["55", "40"]].map(([x, y], i) => (
        <circle key={i} cx={x} cy={y} r="3.2" fill={color} />
      ))}
    </g>
  ),
  limbo: ({ color }) => (
    <g stroke={color} strokeWidth="5" strokeLinecap="round" fill="none">
      <path d="M30 58 L 60 24" />
      <path d="M52 24 L 62 24 L 62 34" />
      <text x="66" y="60" fontSize="22" fontWeight="800" fill={color} stroke="none" fontFamily="ui-sans-serif, system-ui">2×</text>
    </g>
  ),
  mines: ({ color }) => (
    <g>
      {[0, 1, 2].map((r) =>
        [0, 1, 2].map((c) => (
          <rect key={`${r}${c}`} x={28 + c * 23} y={17 + r * 17} width="19" height="14" rx="3.5" fill="none" stroke={color} strokeWidth="2.5" opacity={r === 1 && c === 1 ? 1 : 0.45} />
        )),
      )}
      <circle cx="62" cy="40.5" r="5" fill={color} />
      <path d="M62 30 l0 -5 M62 51 l0 5 M52 40.5 l-5 0 M72 40.5 l5 0" stroke={color} strokeWidth="2.5" strokeLinecap="round" />
    </g>
  ),
  plinko: ({ color }) => (
    <g fill={color}>
      {[0, 1, 2].map((r) =>
        Array.from({ length: r + 3 }, (_, c) => (
          <circle key={`${r}${c}`} cx={60 + (c - (r + 2) / 2) * 14} cy={18 + r * 13} r="3" opacity={0.85} />
        )),
      )}
      <circle cx="60" cy="64" r="5.5" fill="white" opacity="0.92" />
    </g>
  ),
  hilo: ({ color }) => (
    <g>
      <rect x="34" y="20" width="26" height="38" rx="4" fill="none" stroke={color} strokeWidth="3.5" transform="rotate(-10 47 39)" />
      <rect x="52" y="22" width="26" height="38" rx="4" fill={color} opacity="0.92" transform="rotate(8 65 41)" />
      <text x="65" y="48" fontSize="17" fontWeight="800" fill="#0b1a12" stroke="none" fontFamily="ui-sans-serif, system-ui" transform="rotate(8 65 41)">A</text>
    </g>
  ),
  tower: ({ color }) => (
    <g>
      {[0, 1, 2].map((r) => (
        <rect key={r} x={30 + r * 6} y={18 + r * 17} width={54 - r * 12} height="13" rx="3" fill="none" stroke={color} strokeWidth="3" opacity={1 - r * 0.22} />
      ))}
      <path d="M57 62 l6 -8 l6 8 z" fill={color} />
    </g>
  ),
  keno: ({ color }) => (
    <g>
      {[0, 1, 2, 3].map((r) =>
        [0, 1, 2, 3, 4].map((c) => {
          const hot = (r === 1 && c === 2) || (r === 2 && c === 1) || (r === 2 && c === 3);
          return <circle key={`${r}${c}`} cx={30 + c * 15} cy={20 + r * 14} r="5" fill={hot ? color : "none"} stroke={color} strokeWidth="2" opacity={hot ? 1 : 0.4} />;
        }),
      )}
    </g>
  ),
  wheel: ({ color }) => (
    <g fill="none" stroke={color} strokeWidth="3.5">
      <circle cx="60" cy="40" r="21" />
      <circle cx="60" cy="40" r="4" fill={color} stroke="none" />
      {[0, 60, 120, 180, 240, 300].map((a) => {
        // Rounded to 3 dp: raw trigonometry serialises to different precision
        // on the server and client, which React reports as a hydration
        // mismatch it will not patch up.
        const x = (60 + 21 * Math.cos((a * Math.PI) / 180)).toFixed(3);
        const y = (40 + 21 * Math.sin((a * Math.PI) / 180)).toFixed(3);
        return <line key={a} x1="60" y1="40" x2={x} y2={y} opacity="0.55" strokeWidth="2.5" />;
      })}
      <path d="M60 12 l-5 7 h10 z" fill={color} stroke="none" />
    </g>
  ),
  blackjack: ({ color }) => (
    <g>
      <rect x="32" y="22" width="27" height="38" rx="4" fill="none" stroke={color} strokeWidth="3.5" transform="rotate(-8 45 41)" />
      <rect x="52" y="20" width="27" height="38" rx="4" fill={color} opacity="0.92" transform="rotate(7 65 39)" />
      <path d="M65 32 c-2.6-3.4-7-1.6-7 1.6 c0 2.8 4 5.4 7 8 c3-2.6 7-5.2 7-8 c0-3.2-4.4-5-7-1.6z" fill="#0b1a12" transform="rotate(7 65 39)" />
    </g>
  ),
};
