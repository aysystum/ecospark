"use client";

import { useId } from "react";
import { cn } from "@/lib/cn";
import { artFor, type ArtDesign } from "@/lib/rewards/art";

/**
 * Cosmetic art (§14) — every catalogue item drawn as vector material rather
 * than a coloured circle: brushed metal ramps, layered ornaments, an animated
 * specular sweep and per-design silhouettes. Vector means one 3 KB definition
 * is sharp on a 24 px inventory chip and on the 420 px studio stage.
 *
 * Ids are namespaced per instance so two of the same frame can sit side by
 * side without sharing gradients.
 */

export interface CosmeticArtProps {
  slug: string;
  type: string;
  rarity: string;
  name: string;
  className?: string;
  /** Freezes every animation — used for reduced-motion and static snapshots. */
  still?: boolean;
}

export function CosmeticArt({ slug, type, rarity, name, className, still = false }: CosmeticArtProps) {
  const raw = useId().replace(/[^a-zA-Z0-9]/g, "");
  const art = artFor(slug, type, rarity);

  switch (type) {
    case "frame":
      return <FrameArt id={raw} art={art} className={className} still={still} />;
    case "banner":
      return <BannerArt id={raw} art={art} name={name} className={className} still={still} />;
    case "theme":
      return <ThemeArt id={raw} art={art} className={className} />;
    case "title":
      return <TitleArt id={raw} art={art} name={name} className={className} />;
    case "nameplate":
      return <NameplateArt id={raw} art={art} name={name} className={className} still={still} />;
    case "companion_skin":
      return <CreatureArt id={raw} art={art} className={className} still={still} />;
    case "emote":
      return <EmoteArt id={raw} art={art} slug={slug} className={className} />;
    case "globe_skin":
      return <GlobeArt id={raw} art={art} className={className} still={still} />;
    default:
      return <FrameArt id={raw} art={art} className={className} still={still} />;
  }
}

type Props = { id: string; art: ReturnType<typeof artFor>; className?: string; still: boolean };

/* ── Frames ────────────────────────────────────────────────────────────── */

function FrameArt({ id, art, className, still }: Props) {
  const { deep, mid, light, design } = art;
  return (
    <svg viewBox="0 0 120 120" className={cn("block size-full overflow-visible", className)} aria-hidden>
      <defs>
        <linearGradient id={`${id}-metal`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor={light} />
          <stop offset="28%" stopColor={mid} />
          <stop offset="52%" stopColor={deep} />
          <stop offset="74%" stopColor={mid} />
          <stop offset="100%" stopColor={light} stopOpacity="0.85" />
        </linearGradient>
        <linearGradient id={`${id}-sweep`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#fff" stopOpacity="0" />
          <stop offset="45%" stopColor="#fff" stopOpacity="0.9" />
          <stop offset="60%" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
        <radialGradient id={`${id}-glow`} cx="50%" cy="50%" r="50%">
          <stop offset="55%" stopColor={light} stopOpacity="0" />
          <stop offset="80%" stopColor={light} stopOpacity="0.28" />
          <stop offset="100%" stopColor={light} stopOpacity="0" />
        </radialGradient>
        <filter id={`${id}-soft`} x="-30%" y="-30%" width="160%" height="160%">
          <feGaussianBlur stdDeviation="2.2" result="b" />
          <feComposite in="SourceGraphic" in2="b" operator="over" />
        </filter>
        <mask id={`${id}-hole`}>
          <rect x="-20" y="-20" width="160" height="160" fill="#fff" />
          <circle cx="60" cy="60" r="40" fill="#000" />
        </mask>
        <clipPath id={`${id}-clip`}>
          <rect x="0" y="0" width="120" height="120" />
        </clipPath>
      </defs>

      <style>{`
        ${still ? "" : `@keyframes ${id}-spin { to { transform: rotate(360deg) } }`}
        ${still ? "" : `@keyframes ${id}-breathe { 0%,100% { opacity: .45 } 50% { opacity: 1 } }`}
        ${still ? "" : `@keyframes ${id}-sweep { 0% { transform: rotate(0deg) } 100% { transform: rotate(360deg) } }`}
      `}</style>

      {/* Ambient halo */}
      <circle cx="60" cy="60" r="58" fill={`url(#${id}-glow)`} />

      <g mask={`url(#${id}-hole)`} clipPath={`url(#${id}-clip)`}>
        {/* Main metal band */}
        <circle cx="60" cy="60" r="46" fill="none" stroke={`url(#${id}-metal)`} strokeWidth="7" filter={`url(#${id}-soft)`} />
        {/* Machined hairlines */}
        <circle cx="60" cy="60" r="49.4" fill="none" stroke={light} strokeWidth="0.6" opacity="0.55" />
        <circle cx="60" cy="60" r="42.8" fill="none" stroke={deep} strokeWidth="0.9" opacity="0.9" />
        <circle cx="60" cy="60" r="41.4" fill="none" stroke={light} strokeWidth="0.35" opacity="0.35" />

        {/* Travelling specular sweep */}
        <g
          style={still ? undefined : { animation: `${id}-sweep 7s linear infinite`, transformOrigin: "60px 60px" }}
          opacity="0.75"
        >
          <circle cx="60" cy="60" r="46" fill="none" stroke={`url(#${id}-sweep)`} strokeWidth="7" />
        </g>

        {/* Rarity ornament layer */}
        <g style={still ? undefined : { animation: `${id}-breathe ${design === "nova" ? 3 : 5}s ease-in-out infinite` }}>
          <Ornaments design={design} deep={deep} mid={mid} light={light} />
        </g>

        {/* Orbiting motes */}
        {!still && design !== "crown" && (
          <g style={{ animation: `${id}-spin ${design === "nova" ? 16 : 26}s linear infinite`, transformOrigin: "60px 60px" }}>
            {[0, 120, 240].map((a) => (
              <circle
                key={a}
                cx={r3(60 + 46 * Math.cos((a * Math.PI) / 180))}
                cy={r3(60 + 46 * Math.sin((a * Math.PI) / 180))}
                r="1.5"
                fill={light}
                opacity="0.9"
              />
            ))}
          </g>
        )}
      </g>
    </svg>
  );
}

/**
 * Trig coordinates are rounded before they reach an SVG attribute. Node and
 * the browser can disagree in the last binary digit for the same Math.sin
 * call (…8416 vs …8417), and React treats that string difference as a
 * hydration mismatch — so every derived coordinate is pinned to 3dp.
 */
const r3 = (v: number) => Math.round(v * 1000) / 1000;

function Ornaments({ design, deep, mid, light }: { design: ArtDesign; deep: string; mid: string; light: string }) {
  const petals = (n: number, rx: number, ry: number) =>
    Array.from({ length: n }, (_, i) => {
      const a = (i / n) * Math.PI * 2 - Math.PI / 2;
      return { a: r3(a), x: r3(60 + rx * Math.cos(a)), y: r3(60 + ry * Math.sin(a)) };
    });

  switch (design) {
    case "weave":
      return (
        <g>
          {petals(12, 46, 46).map(({ x, y, a }, i) => (
            <path
              key={i}
              d={`M ${x} ${y} q 3.2 -4.6 0 -8.4 q -3.2 3.8 0 8.4 Z`}
              fill={light}
              opacity={i % 2 ? 0.75 : 0.45}
              transform={`rotate(${(a * 180) / Math.PI + 90} ${x} ${y})`}
            />
          ))}
        </g>
      );
    case "wave":
      return (
        <g fill="none" strokeLinecap="round">
          {[0, 1, 2].map((k) => (
            <path
              key={k}
              d={`M 20 ${72 + k * 3} q 10 -7 20 0 t 20 0 t 20 0 t 20 0`}
              stroke={k === 1 ? light : mid}
              strokeWidth={k === 1 ? 1.4 : 0.8}
              opacity={0.55 - k * 0.12}
            />
          ))}
          {petals(6, 46, 46).map(({ x, y }, i) => (
            <circle key={i} cx={x} cy={y} r="1.9" fill={light} opacity="0.7" />
          ))}
        </g>
      );
    case "bloom":
      return (
        <g>
          {petals(10, 46, 46).map(({ x, y, a }, i) => (
            <ellipse
              key={i}
              cx={x}
              cy={y}
              rx="4.2"
              ry="2"
              fill={i % 3 === 0 ? light : mid}
              opacity="0.9"
              transform={`rotate(${(a * 180) / Math.PI + 90} ${x} ${y})`}
            />
          ))}
          <circle cx="60" cy="60" r="46" fill="none" stroke={light} strokeWidth="0.5" strokeDasharray="2 6" opacity="0.7" />
        </g>
      );
    case "aurora":
      return (
        <g fill="none" strokeLinecap="round">
          {[0, 1, 2].map((k) => (
            <path
              key={k}
              d={`M ${14 + k * 2} 60 C ${28 + k * 3} ${30 + k * 6}, ${92 - k * 3} ${90 - k * 6}, ${106 - k * 2} 60`}
              stroke={k === 1 ? light : mid}
              strokeWidth={k === 1 ? 2.4 : 1.2}
              opacity={0.4 + k * 0.16}
            />
          ))}
          {petals(8, 46, 46).map(({ x, y }, i) => (
            <circle key={i} cx={x} cy={y} r={i % 2 ? 1 : 1.8} fill={light} opacity="0.8" />
          ))}
        </g>
      );
    case "crown":
      return (
        <g>
          {petals(7, 46, 46).map(({ x, y, a }, i) => {
            const deg = (a * 180) / Math.PI + 90;
            return (
              <g key={i} transform={`rotate(${deg} ${x} ${y})`}>
                <path d={`M ${x} ${y - 7} L ${x + 3} ${y} L ${x} ${y + 4} L ${x - 3} ${y} Z`} fill={i % 2 ? mid : light} opacity="0.95" />
                <path d={`M ${x} ${y - 12} L ${x} ${y - 7}`} stroke={light} strokeWidth="1" opacity="0.8" />
              </g>
            );
          })}

        </g>
      );
    case "nova":
      return (
        <g>
          {Array.from({ length: 18 }, (_, i) => {
            const a = (i / 18) * Math.PI * 2;
            const long = i % 3 === 0;
            const r1 = 43;
            const r2 = long ? 53 : 49;
            return (
              <line
                key={i}
                x1={r3(60 + r1 * Math.cos(a))}
                y1={r3(60 + r1 * Math.sin(a))}
                x2={r3(60 + r2 * Math.cos(a))}
                y2={r3(60 + r2 * Math.sin(a))}
                stroke={long ? light : mid}
                strokeWidth={long ? 1.5 : 0.7}
                opacity={long ? 0.95 : 0.5}
                strokeLinecap="round"
              />
            );
          })}
          <circle cx="60" cy="60" r="46" fill="none" stroke={deep} strokeWidth="1.5" opacity="0.6" />
        </g>
      );
    case "laurel":
      return (
        <g>
          {[-1, 1].map((side) => (
            <g key={side} transform={`scale(${side} 1) translate(${side === 1 ? 0 : 120} 0)`}>
              {Array.from({ length: 7 }, (_, i) => {
                const t = i / 6;
                const a = -Math.PI * 0.86 + t * Math.PI * 0.72;
                const x = r3(60 + 45 * Math.cos(a));
                const y = r3(60 + 45 * Math.sin(a));
                return (
                  <ellipse
                    key={i}
                    cx={x}
                    cy={y}
                    rx="3.6"
                    ry="1.7"
                    fill={i % 2 ? mid : light}
                    opacity="0.92"
                    transform={`rotate(${(a * 180) / Math.PI + 100} ${x} ${y})`}
                  />
                );
              })}
            </g>
          ))}
          <circle cx="60" cy="60" r="46" fill="none" stroke={light} strokeWidth="0.4" opacity="0.4" />
        </g>
      );
    case "circuit":
      return (
        <g>
          {petals(8, 46, 46).map(({ x, y }, i) => (
            <g key={i}>
              <circle cx={x} cy={y} r="2.6" fill={deep} stroke={light} strokeWidth="0.9" />
              <circle cx={x} cy={y} r="0.9" fill={light} />
            </g>
          ))}
          <circle cx="60" cy="60" r="46" fill="none" stroke={mid} strokeWidth="0.7" strokeDasharray="6 4" opacity="0.8" />
          <circle cx="60" cy="60" r="49" fill="none" stroke={light} strokeWidth="0.4" strokeDasharray="2 7" opacity="0.5" />
        </g>
      );
    default:
      return <circle cx="60" cy="60" r="46" fill="none" stroke={light} strokeWidth="1" opacity="0.4" />;
  }
}

/* ── Banners ───────────────────────────────────────────────────────────── */

function BannerArt({ id, art, name, className, still }: { id: string; art: ReturnType<typeof artFor>; name: string; className?: string; still: boolean }) {
  const { deep, mid, light, design } = art;
  return (
    <svg viewBox="0 0 240 96" preserveAspectRatio="xMidYMid slice" className={cn("block size-full", className)} aria-label={name} role="img">
      <defs>
        <linearGradient id={`${id}-sky`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={deep} />
          <stop offset="58%" stopColor={mid} stopOpacity="0.85" />
          <stop offset="100%" stopColor={deep} />
        </linearGradient>
        <radialGradient id={`${id}-sun`} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor={light} stopOpacity="0.95" />
          <stop offset="55%" stopColor={light} stopOpacity="0.28" />
          <stop offset="100%" stopColor={light} stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`${id}-fade`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#000" stopOpacity="0" />
          <stop offset="100%" stopColor="#000" stopOpacity="0.55" />
        </linearGradient>
        <style>{still ? "" : `@keyframes ${id}-drift { from { transform: translateX(0) } to { transform: translateX(-40px) } }`}</style>
      </defs>
      <rect width="240" height="96" fill={`url(#${id}-sky)`} />
      <ellipse cx={design === "glacier" ? 186 : 120} cy={design === "glacier" ? 34 : 60} rx="70" ry="52" fill={`url(#${id}-sun)`} />

      {design === "kelp" && (
        <g stroke={light} strokeLinecap="round" fill="none" opacity="0.75">
          {Array.from({ length: 14 }, (_, i) => (
            <path
              key={i}
              d={`M ${10 + i * 17} 96 q ${i % 2 ? 9 : -9} -34 ${i % 2 ? -3 : 3} -${44 + (i % 4) * 9}`}
              strokeWidth={1.4 + (i % 3) * 0.5}
              opacity={0.22 + (i % 5) * 0.1}
            />
          ))}
        </g>
      )}
      {design === "canopy" && (
        <g>
          <circle cx="188" cy="26" r="12" fill={light} opacity="0.5" />
          <circle cx="188" cy="26" r="19" fill={light} opacity="0.12" />
          <path d="M0 96 C 24 58, 58 74, 78 96 Z M 60 96 C 84 50, 128 68, 148 96 Z M 140 96 C 166 58, 206 72, 240 96 Z" fill={deep} opacity="0.92" />
          {Array.from({ length: 22 }, (_, i) => (
            <circle key={i} cx={(i * 53) % 240} cy={(i * 31) % 70} r={i % 4 === 0 ? 1.1 : 0.7} fill={light} opacity={0.25 + (i % 4) * 0.16} />
          ))}
        </g>
      )}
      {design === "glacier" && (
        <g>
          <path d="M0 96 L 46 44 L 78 70 L 120 30 L 168 74 L 204 48 L 240 96 Z" fill={deep} opacity="0.85" />
          <path d="M0 96 L 46 44 L 78 70 L 120 30 L 168 74 L 204 48 L 240 96 Z" fill="none" stroke={light} strokeWidth="0.8" opacity="0.55" />
          <path d="M120 30 L 132 96 L 108 96 Z" fill={light} opacity="0.18" />
          <circle cx="186" cy="34" r="9" fill={light} opacity="0.85" />
        </g>
      )}
      <rect width="240" height="96" fill={`url(#${id}-fade)`} />
      <rect width="240" height="96" fill="none" stroke={light} strokeWidth="1" opacity="0.22" />
    </svg>
  );
}

/* ── Themes ────────────────────────────────────────────────────────────── */

function ThemeArt({ id, art, className }: { id: string; art: ReturnType<typeof artFor>; className?: string }) {
  const { deep, mid, light } = art;
  return (
    <svg viewBox="0 0 200 120" className={cn("block size-full", className)} aria-hidden>
      <defs>
        <linearGradient id={`${id}-bg`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor={deep} />
          <stop offset="100%" stopColor={mid} stopOpacity="0.55" />
        </linearGradient>
        <linearGradient id={`${id}-bar`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={light} />
          <stop offset="100%" stopColor={mid} />
        </linearGradient>
      </defs>
      <rect width="200" height="120" rx="10" fill={`url(#${id}-bg)`} />
      <rect x="6" y="6" width="188" height="108" rx="7" fill="#05080a" opacity="0.55" />
      <rect x="6" y="6" width="188" height="14" rx="7" fill={deep} opacity="0.9" />
      <g opacity="0.9">
        <circle cx="14" cy="13" r="2.2" fill={light} opacity="0.8" />
        <circle cx="21" cy="13" r="2.2" fill={mid} />
        <circle cx="28" cy="13" r="2.2" fill={deep} />
      </g>
      <rect x="12" y="26" width="40" height="82" rx="4" fill={mid} opacity="0.16" />
      {[0, 1, 2, 3, 4].map((i) => (
        <rect key={i} x="17" y={33 + i * 13} width={i === 0 ? 26 : 19} height="4" rx="2" fill={light} opacity={i === 0 ? 0.85 : 0.28} />
      ))}
      <g>
        {[26, 44, 34, 58, 48, 70].map((h, i) => (
          <rect key={i} x={64 + i * 20} y={102 - h} width="12" height={h} rx="2.5" fill={`url(#${id}-bar)`} opacity={0.55 + i * 0.07} />
        ))}
      </g>
      <rect x="64" y="30" width="118" height="26" rx="4" fill={light} opacity="0.09" />
      <rect x="70" y="38" width="56" height="4" rx="2" fill={light} opacity="0.7" />
      <rect x="70" y="46" width="34" height="3" rx="1.5" fill={light} opacity="0.35" />
      <circle cx="170" cy="43" r="7" fill={light} opacity="0.75" />
    </svg>
  );
}

/* ── Titles ────────────────────────────────────────────────────────────── */

function TitleArt({ id, art, name, className }: { id: string; art: ReturnType<typeof artFor>; name: string; className?: string }) {
  const { deep, mid, light } = art;
  return (
    <svg viewBox="0 0 240 80" className={cn("block size-full", className)} aria-label={name} role="img">
      <defs>
        <linearGradient id={`${id}-gold`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor={light} />
          <stop offset="45%" stopColor={mid} />
          <stop offset="100%" stopColor={light} stopOpacity="0.8" />
        </linearGradient>
      </defs>
      <rect width="240" height="80" rx="8" fill={deep} opacity="0.6" />
      <rect x="0.5" y="0.5" width="239" height="79" rx="8" fill="none" stroke={mid} strokeOpacity="0.45" />
      <line x1="18" y1="40" x2="62" y2="40" stroke={light} strokeWidth="1" opacity="0.5" />
      <line x1="178" y1="40" x2="222" y2="40" stroke={light} strokeWidth="1" opacity="0.5" />
      <path d="M 66 40 l 4 -4 l 4 4 l -4 4 Z" fill={light} opacity="0.8" />
      <path d="M 177 40 l -4 -4 l -4 4 l 4 4 Z" fill={light} opacity="0.8" />
      <text
        x="120"
        y="47"
        textAnchor="middle"
        fill={`url(#${id}-gold)`}
        style={{ fontFamily: "var(--font-display), ui-serif, Georgia, serif", fontSize: 19, fontWeight: 600, letterSpacing: "0.06em" }}
      >
        {name}
      </text>
    </svg>
  );
}

/* ── Nameplates ────────────────────────────────────────────────────────── */

function NameplateArt({ id, art, name, className, still }: { id: string; art: ReturnType<typeof artFor>; name: string; className?: string; still: boolean }) {
  const { deep, mid, light, design } = art;
  return (
    <svg viewBox="0 0 240 64" className={cn("block size-full", className)} aria-label={name} role="img">
      <defs>
        <linearGradient id={`${id}-plate`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor={deep} />
          <stop offset="35%" stopColor={mid} stopOpacity="0.75" />
          <stop offset="65%" stopColor={deep} stopOpacity="0.9" />
          <stop offset="100%" stopColor={mid} stopOpacity="0.5" />
        </linearGradient>
        <linearGradient id={`${id}-shine`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#fff" stopOpacity="0" />
          <stop offset="50%" stopColor="#fff" stopOpacity="0.55" />
          <stop offset="100%" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
        <style>{still ? "" : `@keyframes ${id}-sweep { 0% { transform: translateX(-240px) } 100% { transform: translateX(240px) } }`}</style>
      </defs>
      <rect x="4" y="8" width="232" height="48" rx="10" fill={`url(#${id}-plate)`} />
      <rect x="4.5" y="8.5" width="231" height="47" rx="10" fill="none" stroke={light} strokeOpacity="0.55" />
      <rect x="12" y="14" width="216" height="36" rx="7" fill="#000" opacity="0.35" />
      {design === "prism" && (
        <g>
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <rect key={i} x={16 + i * 38} y="8" width="16" height="48" fill={light} opacity={0.05 + (i % 3) * 0.04} />
          ))}
        </g>
      )}
      {!still && (
        <g style={{ animation: `${id}-sweep 5.5s ease-in-out infinite` }}>
          <rect x="0" y="8" width="60" height="48" fill={`url(#${id}-shine)`} opacity="0.35" />
        </g>
      )}
      <text
        x="120"
        y="38"
        textAnchor="middle"
        fill={light}
        style={{ fontFamily: "var(--font-display), ui-serif, Georgia, serif", fontSize: 20, fontWeight: 600, letterSpacing: "0.04em" }}
      >
        {name}
      </text>
    </svg>
  );
}

/* ── Companion skins ───────────────────────────────────────────────────── */

function CreatureArt({ id, art, className, still }: { id: string; art: ReturnType<typeof artFor>; className?: string; still: boolean }) {
  const { deep, mid, light } = art;
  return (
    <svg viewBox="0 0 120 120" className={cn("block size-full", className)} aria-hidden>
      <defs>
        <radialGradient id={`${id}-body`} cx="38%" cy="30%" r="75%">
          <stop offset="0%" stopColor={light} />
          <stop offset="52%" stopColor={mid} />
          <stop offset="100%" stopColor={deep} />
        </radialGradient>
        <radialGradient id={`${id}-aura`} cx="50%" cy="50%" r="50%">
          <stop offset="45%" stopColor={light} stopOpacity="0.35" />
          <stop offset="100%" stopColor={light} stopOpacity="0" />
        </radialGradient>
        <style>{still ? "" : `@keyframes ${id}-float { 0%,100% { transform: translateY(0) } 50% { transform: translateY(-4px) } }`}</style>
      </defs>
      <circle cx="60" cy="62" r="56" fill={`url(#${id}-aura)`} />
      <g style={still ? undefined : { animation: `${id}-float 4.5s ease-in-out infinite` }}>
        <ellipse cx="60" cy="96" rx="26" ry="6" fill="#000" opacity="0.4" />
        <path d="M60 26 C 82 26, 96 44, 94 62 C 92 82, 78 92, 60 92 C 42 92, 28 82, 26 62 C 24 44, 38 26, 60 26 Z" fill={`url(#${id}-body)`} />
        <ellipse cx="48" cy="46" rx="10" ry="7" fill="#fff" opacity="0.18" />
        <g fill={deep}>
          <ellipse cx="49" cy="62" rx="4.4" ry="5.4" />
          <ellipse cx="71" cy="62" rx="4.4" ry="5.4" />
        </g>
        <g fill="#fff" opacity="0.92">
          <circle cx="50.4" cy="60.4" r="1.6" />
          <circle cx="72.4" cy="60.4" r="1.6" />
        </g>
        <path d="M56 72 q 4 3.4 8 0" stroke={deep} strokeWidth="1.6" fill="none" strokeLinecap="round" />
        <path d="M60 26 q -3 -10 2 -14 q 4 2 2 8" stroke={light} strokeWidth="1.6" fill="none" opacity="0.7" strokeLinecap="round" />
      </g>
    </svg>
  );
}

/* ── Emotes ────────────────────────────────────────────────────────────── */

function EmoteArt({ id, art, slug, className }: { id: string; art: ReturnType<typeof artFor>; slug: string; className?: string }) {
  const { deep, mid, light } = art;
  const sprout = slug.includes("sprout");
  return (
    <svg viewBox="0 0 120 120" className={cn("block size-full", className)} aria-hidden>
      <defs>
        <linearGradient id={`${id}-bub`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor={mid} stopOpacity="0.35" />
          <stop offset="100%" stopColor={deep} stopOpacity="0.9" />
        </linearGradient>
      </defs>
      <path d="M18 30 q 0 -12 12 -12 h 60 q 12 0 12 12 v 36 q 0 12 -12 12 h -30 l -16 14 l 2 -14 h -16 q -12 0 -12 -12 Z" fill={`url(#${id}-bub)`} stroke={light} strokeOpacity="0.6" strokeWidth="1.4" />
      {sprout ? (
        <g>
          <path d="M60 62 v -14" stroke={light} strokeWidth="2.4" strokeLinecap="round" />
          <path d="M60 52 q -12 -2 -14 -12 q 12 -1 14 12 Z" fill={light} opacity="0.9" />
          <path d="M60 48 q 12 -3 15 -13 q -12 0 -15 13 Z" fill={mid} />
        </g>
      ) : (
        <g stroke={light} strokeWidth="2.6" fill="none" strokeLinecap="round">
          <path d="M44 56 v -12 M52 58 v -16 M60 52 v -8" />
          <path d="M40 52 q 4 10 12 10 q 8 0 12 -10" />
        </g>
      )}
      <circle cx="92" cy="30" r="2" fill={light} opacity="0.7" />
    </svg>
  );
}

/* ── Globe skins ───────────────────────────────────────────────────────── */

function GlobeArt({ id, art, className, still }: { id: string; art: ReturnType<typeof artFor>; className?: string; still: boolean }) {
  const { deep, mid, light } = art;
  return (
    <svg viewBox="0 0 120 120" className={cn("block size-full", className)} aria-hidden>
      <defs>
        <radialGradient id={`${id}-sph`} cx="34%" cy="30%" r="80%">
          <stop offset="0%" stopColor={light} stopOpacity="0.55" />
          <stop offset="45%" stopColor={mid} stopOpacity="0.75" />
          <stop offset="100%" stopColor={deep} />
        </radialGradient>
        <clipPath id={`${id}-circle`}>
          <circle cx="60" cy="60" r="42" />
        </clipPath>
        <style>{still ? "" : `@keyframes ${id}-slide { from { transform: translateX(0) } to { transform: translateX(-84px) } }`}</style>
      </defs>
      <circle cx="60" cy="60" r="52" fill={light} opacity="0.07" />
      <circle cx="60" cy="60" r="42" fill={`url(#${id}-sph)`} stroke={light} strokeOpacity="0.35" />
      <g clipPath={`url(#${id}-circle)`}>
        <g style={still ? undefined : { animation: `${id}-slide 18s linear infinite` }}>
          {[0, 1, 2].map((k) => (
            <g key={k} transform={`translate(${k * 84} 0)`}>
              <path d="M6 44 q 22 -10 40 2 q 16 10 34 -2 v 14 q -18 12 -34 2 q -18 -12 -40 -2 Z" fill={light} opacity="0.5" />
              <path d="M2 74 q 20 -8 36 2 q 18 10 34 0 q 10 -6 18 -4 v 10 q -8 -2 -18 4 q -16 10 -34 0 q -16 -10 -36 -2 Z" fill={mid} opacity="0.8" />
            </g>
          ))}
        </g>
        <g stroke={light} strokeOpacity="0.18" fill="none">
          {[-24, -12, 0, 12, 24].map((y) => (
            <ellipse key={y} cx="60" cy={60 + y} rx={Math.sqrt(Math.max(0, 42 * 42 - y * y))} ry="4" />
          ))}
          {[-28, -14, 0, 14, 28].map((x) => (
            <ellipse key={x} cx={60 + x} cy="60" rx={Math.abs(x) * 0.4 + 4} ry="42" />
          ))}
        </g>
      </g>
      <circle cx="60" cy="60" r="42" fill="none" stroke={light} strokeWidth="1" opacity="0.6" />
      <ellipse cx="45" cy="40" rx="14" ry="9" fill="#fff" opacity="0.12" transform="rotate(-26 45 40)" />
    </svg>
  );
}
