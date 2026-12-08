import { useId } from "react";
import type { CourseCoverSpec } from "@/lib/data/types";
import { cn } from "@/lib/cn";

/**
 * Generative course covers — no stock photography. Each learning path has a
 * motif and a hue; the art is deterministic SVG, crisp at any size and a few
 * hundred bytes.
 */
export function CourseCover({ cover, className }: { cover: CourseCoverSpec; className?: string }) {
  const id = useId().replace(/:/g, "");
  const h = cover.hue;
  const c1 = `hsl(${h} 85% 62%)`;
  const c2 = `hsl(${(h + 40) % 360} 80% 55%)`;
  const deep = `hsl(${h} 45% 12%)`;
  return (
    <svg viewBox="0 0 120 120" className={cn("block", className)} aria-hidden>
      <defs>
        <radialGradient id={`${id}-bg`} cx="30%" cy="25%" r="90%">
          <stop offset="0%" stopColor={`hsl(${h} 60% 26%)`} />
          <stop offset="100%" stopColor={deep} />
        </radialGradient>
        <linearGradient id={`${id}-fg`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor={c1} />
          <stop offset="100%" stopColor={c2} />
        </linearGradient>
      </defs>
      <rect width="120" height="120" fill={`url(#${id}-bg)`} />
      <g fill="none" stroke={`url(#${id}-fg)`} strokeLinecap="round">
        <Motif motif={cover.motif} />
      </g>
      <rect width="120" height="120" fill="none" stroke="#fff" strokeOpacity="0.06" />
    </svg>
  );
}

function Motif({ motif }: { motif: CourseCoverSpec["motif"] }) {
  switch (motif) {
    case "orbits":
      return (
        <>
          {[18, 30, 44].map((r, i) => (
            <ellipse key={r} cx="60" cy="60" rx={r} ry={r * 0.42} strokeWidth={2.2 - i * 0.4} transform={`rotate(${-24 + i * 18} 60 60)`} opacity={0.95 - i * 0.2} />
          ))}
          <circle cx="60" cy="60" r="7" strokeWidth="3" />
        </>
      );
    case "waves":
      return (
        <>
          {[0, 1, 2, 3, 4].map((i) => (
            <path key={i} d={`M-5 ${38 + i * 12} C 20 ${26 + i * 12}, 40 ${50 + i * 12}, 60 ${38 + i * 12} S 100 ${26 + i * 12}, 125 ${38 + i * 12}`} strokeWidth={2.4 - i * 0.3} opacity={1 - i * 0.16} />
          ))}
        </>
      );
    case "ripples":
      return (
        <>
          {[8, 18, 30, 44, 60].map((r, i) => (
            <circle key={r} cx="60" cy="66" r={r} strokeWidth={2.4 - i * 0.35} opacity={1 - i * 0.17} />
          ))}
        </>
      );
    case "loops":
      return (
        <>
          <path d="M30 60 C30 36 60 36 60 60 C60 84 90 84 90 60 C90 36 60 36 60 60 C60 84 30 84 30 60 Z" strokeWidth="2.6" />
          <path d="M22 60 C22 28 60 28 60 60 C60 92 98 92 98 60" strokeWidth="1.4" opacity="0.5" />
        </>
      );
    case "seeds":
      return (
        <>
          {Array.from({ length: 9 }, (_, i) => {
            const a = (i / 9) * Math.PI * 2;
            const x = 60 + Math.cos(a) * 28;
            const y = 60 + Math.sin(a) * 28;
            return <ellipse key={i} cx={x} cy={y} rx="5" ry="9" transform={`rotate(${(a * 180) / Math.PI + 90} ${x} ${y})`} strokeWidth="2" />;
          })}
          <circle cx="60" cy="60" r="9" strokeWidth="2.6" />
        </>
      );
    case "leaves":
      return (
        <>
          <path d="M60 98 C58 70 62 46 60 22" strokeWidth="2.4" />
          {[34, 50, 66, 82].map((y, i) => (
            <g key={y}>
              <path d={`M60 ${y} C ${74 + i * 2} ${y - 14}, ${88 - i * 3} ${y - 8}, ${90 - i * 4} ${y - 2} C ${80} ${y + 4}, 68 ${y + 2}, 60 ${y}`} strokeWidth="2" />
              <path d={`M60 ${y + 6} C ${46 - i * 2} ${y - 8}, ${32 + i * 3} ${y - 2}, ${30 + i * 4} ${y + 4} C ${40} ${y + 10}, 52 ${y + 8}, 60 ${y + 6}`} strokeWidth="2" />
            </g>
          ))}
        </>
      );
    case "grid":
      return (
        <>
          {[0, 1, 2, 3].map((r) =>
            [0, 1, 2, 3].map((c) => <rect key={`${r}-${c}`} x={22 + c * 20} y={22 + r * 20} width="14" height="14" rx="3.5" strokeWidth="2" opacity={((r + c) % 3 === 0 ? 1 : 0.45)} />),
          )}
        </>
      );
    case "bars":
      return (
        <>
          {[26, 44, 34, 58, 48, 72].map((h, i) => (
            <rect key={i} x={20 + i * 14} y={96 - h} width="8" height={h} rx="3" strokeWidth="2" opacity={0.55 + i * 0.08} />
          ))}
          <path d="M18 70 L44 56 L62 62 L100 30" strokeWidth="2.6" />
        </>
      );
  }
}
