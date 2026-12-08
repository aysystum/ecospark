import { cn } from "@/lib/cn";

/**
 * Leaderboard medals — gold, silver and bronze for the podium. Laurel wreath,
 * ribbon and a metallic sheen; drawn once as SVG so it stays crisp at any
 * size. `place` is 1-based (1 = gold).
 */

const METAL: Record<1 | 2 | 3, { light: string; mid: string; deep: string; ribbon: string; label: string }> = {
  1: { light: "#ffe9a8", mid: "#ffcb5c", deep: "#c98a1d", ribbon: "#ff9a3d", label: "1st place" },
  2: { light: "#f2f5f7", mid: "#c3ccd4", deep: "#8b96a1", ribbon: "#aeb9c4", label: "2nd place" },
  3: { light: "#f7c9a5", mid: "#d98d52", deep: "#96562a", ribbon: "#b9713d", label: "3rd place" },
};

export function Medal({ place, size = 26, className }: { place: 1 | 2 | 3; size?: number; className?: string }) {
  const m = METAL[place];
  const gid = `medal-g-${place}`;
  const rid = `medal-r-${place}`;
  return (
    <svg viewBox="0 0 40 48" width={size} height={(size * 48) / 40} role="img" aria-label={m.label} className={cn("shrink-0 drop-shadow-[0_3px_6px_rgb(0_0_0/0.45)]", className)}>
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor={m.light} />
          <stop offset="45%" stopColor={m.mid} />
          <stop offset="100%" stopColor={m.deep} />
        </linearGradient>
        <linearGradient id={rid} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={m.ribbon} />
          <stop offset="100%" stopColor={m.deep} />
        </linearGradient>
      </defs>
      {/* Ribbon tails */}
      <path d="M14 1 L20 15 L8 19 Z" fill={`url(#${rid})`} />
      <path d="M26 1 L20 15 L32 19 Z" fill={`url(#${rid})`} opacity="0.85" />
      {/* Laurel wreath */}
      <g stroke={m.deep} strokeWidth="1.6" fill="none" strokeLinecap="round">
        <path d="M9 22 C 6 28, 7 34, 12 38" />
        <path d="M31 22 C 34 28, 33 34, 28 38" />
        {[0, 1, 2].map((i) => (
          <path key={`l${i}`} d={`M${8.6 - i * 0.4} ${26 + i * 4} q -3.2 -0.6 -4.2 -2.8 q 3.4 -0.4 4.2 2.8`} fill={m.mid} stroke="none" />
        ))}
        {[0, 1, 2].map((i) => (
          <path key={`r${i}`} d={`M${31.4 + i * 0.4} ${26 + i * 4} q 3.2 -0.6 4.2 -2.8 q -3.4 -0.4 -4.2 2.8`} fill={m.mid} stroke="none" />
        ))}
      </g>
      {/* Disc */}
      <circle cx="20" cy="30" r="11.5" fill={`url(#${gid})`} stroke={m.deep} strokeWidth="1.2" />
      <circle cx="20" cy="30" r="8" fill="none" stroke="#ffffff" strokeOpacity="0.55" strokeWidth="1" />
      {/* Sheen */}
      <ellipse cx="16.5" cy="26" rx="4.2" ry="2.4" fill="#ffffff" opacity="0.5" transform="rotate(-24 16.5 26)" />
      {/* Place number */}
      <text x="20" y="33.8" textAnchor="middle" fontSize="10.5" fontWeight="800" fill={m.deep} fontFamily="ui-sans-serif, system-ui">
        {place}
      </text>
    </svg>
  );
}
