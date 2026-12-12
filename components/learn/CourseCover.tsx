import { useId } from "react";
import type { CourseCoverSpec } from "@/lib/data/types";
import { cn } from "@/lib/cn";

/**
 * Generative course covers — illustrated, not photographic, and deterministic.
 *
 * Each cover is three layers deep so it reads as art even at 44px: a tinted
 * sky, a soft light bloom off-centre, a filled motif with its own highlight
 * gradient, then a vignette and a whisper of grain. Nothing here fetches a
 * network image, so a cover is correct on the first paint, crisp at any
 * density, and a couple of kilobytes rather than a couple of megabytes.
 */
export function CourseCover({ cover, className }: { cover: CourseCoverSpec; className?: string }) {
  const id = useId().replace(/:/g, "");
  const h = cover.hue;
  const h2 = (h + 42) % 360;
  const sky0 = `hsl(${h} 62% 22%)`;
  const sky1 = `hsl(${h} 48% 10%)`;
  const accent = `hsl(${h} 88% 64%)`;
  const accent2 = `hsl(${h2} 86% 60%)`;

  return (
    <svg viewBox="0 0 120 120" className={cn("block", className)} aria-hidden>
      <defs>
        {/* Sky: deep at the corners, luminous where the motif sits. */}
        <radialGradient id={`${id}-sky`} cx="34%" cy="22%" r="96%">
          <stop offset="0%" stopColor={sky0} />
          <stop offset="62%" stopColor={`hsl(${h} 44% 14%)`} />
          <stop offset="100%" stopColor={sky1} />
        </radialGradient>
        {/* Bloom: the light source behind the motif. */}
        <radialGradient id={`${id}-bloom`} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor={accent} stopOpacity="0.55" />
          <stop offset="70%" stopColor={accent} stopOpacity="0.08" />
          <stop offset="100%" stopColor={accent} stopOpacity="0" />
        </radialGradient>
        {/* The motif's own fill: bright at the leading edge, deep behind. */}
        <linearGradient id={`${id}-fill`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor={accent} stopOpacity="0.95" />
          <stop offset="55%" stopColor={accent} stopOpacity="0.55" />
          <stop offset="100%" stopColor={accent2} stopOpacity="0.3" />
        </linearGradient>
        <linearGradient id={`${id}-line`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.9" />
          <stop offset="100%" stopColor={accent} stopOpacity="0.85" />
        </linearGradient>
        {/* Vignette keeps the tile from feeling flat against the card. */}
        <radialGradient id={`${id}-vig`} cx="50%" cy="46%" r="72%">
          <stop offset="60%" stopColor="#000" stopOpacity="0" />
          <stop offset="100%" stopColor="#000" stopOpacity="0.42" />
        </radialGradient>
        {/* Grain: a static turbulence, cheap and never animated. */}
        <filter id={`${id}-grain`} x="0" y="0" width="100%" height="100%">
          <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed={h} result="n" />
          <feColorMatrix in="n" type="saturate" values="0" />
          <feComponentTransfer><feFuncA type="linear" slope="0.06" /></feComponentTransfer>
        </filter>
      </defs>

      <rect width="120" height="120" fill={`url(#${id}-sky)`} />
      <ellipse cx="58" cy="58" rx="54" ry="50" fill={`url(#${id}-bloom)`} />
      <g fill="none" stroke={`url(#${id}-line)`} strokeLinecap="round" strokeLinejoin="round">
        <Motif motif={cover.motif} fill={`url(#${id}-fill)`} accent={accent} />
      </g>
      <rect width="120" height="120" fill={`url(#${id}-vig)`} />
      <rect width="120" height="120" filter={`url(#${id}-grain)`} opacity="0.5" />
      <rect x="0.5" y="0.5" width="119" height="119" rx="1" fill="none" stroke="#fff" strokeOpacity="0.09" />
    </svg>
  );
}

function Motif({ motif, fill, accent }: { motif: CourseCoverSpec["motif"]; fill: string; accent: string }) {
  switch (motif) {
    case "orbits":
      return (
        <>
          {[17, 29, 42].map((r, i) => (
            <g key={r}>
              <ellipse cx="60" cy="60" rx={r} ry={r * 0.42} strokeWidth={2.4 - i * 0.5} opacity={1 - i * 0.22} transform={`rotate(${-24 + i * 18} 60 60)`} />
              <circle cx={60 + r * 0.92} cy={60 - r * 0.14} r={1.9 - i * 0.3} fill={accent} stroke="none" transform={`rotate(${-24 + i * 18} 60 60)`} />
            </g>
          ))}
          <circle cx="60" cy="60" r="9" fill={fill} strokeWidth="1.6" />
          <circle cx="57.5" cy="57" r="2.6" fill="#fff" stroke="none" opacity="0.75" />
        </>
      );
    case "waves":
      return (
        <>
          {[0, 1, 2, 3, 4].map((i) => (
            <path
              key={i}
              d={`M-5 ${34 + i * 13} C 20 ${22 + i * 13}, 40 ${46 + i * 13}, 60 ${34 + i * 13} S 100 ${22 + i * 13}, 125 ${34 + i * 13}`}
              strokeWidth={3 - i * 0.42}
              opacity={1 - i * 0.16}
            />
          ))}
          <path d="M-5 90 C 20 78, 40 102, 60 90 S 100 78, 125 90 V 120 H -5 Z" fill={fill} opacity="0.5" stroke="none" />
        </>
      );
    case "ripples":
      return (
        <>
          {[7, 16, 27, 40, 55].map((r, i) => (
            <circle key={r} cx="60" cy="64" r={r} strokeWidth={2.6 - i * 0.4} opacity={1 - i * 0.17} />
          ))}
          <circle cx="60" cy="64" r="5" fill={accent} stroke="none" />
        </>
      );
    case "loops":
      return (
        <>
          <path d="M30 60 C30 36 60 36 60 60 C60 84 90 84 90 60 C90 36 60 36 60 60 C60 84 30 84 30 60 Z" strokeWidth="3" fill={fill} fillOpacity="0.35" />
          <path d="M20 60 C20 26 60 26 60 60 C60 94 100 94 100 60" strokeWidth="1.4" opacity="0.5" />
          <circle cx="60" cy="60" r="3.4" fill={accent} stroke="none" />
        </>
      );
    case "seeds":
      return (
        <>
          {Array.from({ length: 9 }, (_, i) => {
            const a = (i / 9) * Math.PI * 2;
            const x = 60 + Math.cos(a) * 27;
            const y = 60 + Math.sin(a) * 27;
            return (
              <ellipse
                key={i}
                cx={x}
                cy={y}
                rx="5.2"
                ry="9.4"
                transform={`rotate(${(a * 180) / Math.PI + 90} ${x} ${y})`}
                strokeWidth="1.9"
                fill={i % 2 ? fill : "none"}
                fillOpacity="0.55"
              />
            );
          })}
          <circle cx="60" cy="60" r="9.5" fill={fill} strokeWidth="1.8" />
        </>
      );
    case "leaves":
      return (
        <>
          <path d="M60 100 C58 72 62 46 60 20" strokeWidth="2.6" />
          {[32, 48, 64, 80].map((y, i) => (
            <g key={y}>
              <path d={`M60 ${y} C ${74 + i * 2} ${y - 14}, ${88 - i * 3} ${y - 8}, ${90 - i * 4} ${y - 2} C 80 ${y + 4}, 68 ${y + 2}, 60 ${y}`} strokeWidth="1.7" fill={fill} fillOpacity="0.6" />
              <path d={`M60 ${y + 7} C ${46 - i * 2} ${y - 7}, ${32 + i * 3} ${y - 1}, ${30 + i * 4} ${y + 5} C 40 ${y + 11}, 52 ${y + 9}, 60 ${y + 7}`} strokeWidth="1.7" fill={fill} fillOpacity="0.42" />
            </g>
          ))}
        </>
      );
    case "grid":
      return (
        <>
          {[0, 1, 2, 3].map((r) =>
            [0, 1, 2, 3].map((c) => (
              <rect
                key={`${r}-${c}`}
                x={22 + c * 20}
                y={22 + r * 20}
                width="14"
                height="14"
                rx="3.5"
                strokeWidth="1.8"
                fill={(r + c) % 3 === 0 ? fill : "none"}
                fillOpacity="0.7"
                opacity={(r + c) % 3 === 0 ? 1 : 0.42}
              />
            )),
          )}
        </>
      );
    case "bars":
      return (
        <>
          {[26, 44, 34, 58, 48, 72].map((h, i) => (
            <rect key={i} x={20 + i * 14} y={96 - h} width="8" height={h} rx="3" strokeWidth="1.6" fill={fill} fillOpacity={0.35 + i * 0.09} opacity={0.7 + i * 0.05} />
          ))}
          <path d="M18 70 L44 56 L62 62 L100 30" strokeWidth="2.8" />
          <circle cx="100" cy="30" r="3.2" fill={accent} stroke="none" />
        </>
      );
  }
}
