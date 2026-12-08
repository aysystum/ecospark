"use client";

import { useId, type CSSProperties } from "react";
import { cn } from "@/lib/cn";

/**
 * EcoSpark companions — original characters, drawn as layered vector art so
 * they stay razor-sharp from a 28px avatar to a 320px hero, cost ~3KB each,
 * and animate on the compositor (transform/opacity only).
 *
 * Every companion shares one construction: ground shadow → aura → body with
 * key light from the upper left, subsurface glow from below and a rim light
 * → species features → eyes with twin speculars that blink on their own
 * rhythm. Motion is CSS (see globals.css `es-*` keyframes) and stops under
 * prefers-reduced-motion.
 */

import type { CompanionId } from "@/lib/data/types";

export type { CompanionId };
export type CompanionMood = "idle" | "happy";

export const COMPANIONS: Record<CompanionId, { name: string; element: string; perk: string; accent: string; deep: string; glow: string }> = {
  fern: { name: "Fern", element: "Nature", perk: "+5% Spark on nature tasks", accent: "#7ef0b0", deep: "#147a52", glow: "rgb(70 240 160 / 0.55)" },
  rill: { name: "Rill", element: "Water", perk: "+5% Spark on water tasks", accent: "#8ce9ff", deep: "#1660c9", glow: "rgb(90 200 255 / 0.55)" },
  volt: { name: "Volt", element: "Energy", perk: "+1 daily task slot at level 10", accent: "#ffd66b", deep: "#e0661a", glow: "rgb(255 190 80 / 0.55)" },
  lumen: { name: "Lumen", element: "Light", perk: "A free weekly reroll", accent: "#fff1b8", deep: "#ff6f9c", glow: "rgb(255 170 190 / 0.5)" },
};

export const COMPANION_IDS = Object.keys(COMPANIONS) as CompanionId[];

export function isCompanionId(v: unknown): v is CompanionId {
  return typeof v === "string" && v in COMPANIONS;
}

interface Props {
  id: CompanionId;
  size?: number;
  mood?: CompanionMood;
  /** Static render: no idle motion (thumbnails, reduced data). */
  still?: boolean;
  className?: string;
  title?: string;
}

export function Companion({ id, size = 120, mood = "idle", still, className, title }: Props) {
  const uid = useId().replace(/:/g, "");
  const c = COMPANIONS[id];
  const anim = (name: string, dur: number, delay = 0): CSSProperties =>
    still ? {} : { animation: `${name} ${dur}s ease-in-out ${delay}s infinite`, transformBox: "fill-box", transformOrigin: "center" };

  return (
    <svg
      viewBox="0 0 200 200"
      width={size}
      height={size}
      className={cn("shrink-0 overflow-visible", className)}
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
    >
      <defs>
        <radialGradient id={`${uid}-aura`} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor={c.accent} stopOpacity="0.55" />
          <stop offset="60%" stopColor={c.accent} stopOpacity="0.12" />
          <stop offset="100%" stopColor={c.accent} stopOpacity="0" />
        </radialGradient>
        <radialGradient id={`${uid}-body`} cx="36%" cy="30%" r="78%">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.95" />
          <stop offset="18%" stopColor={c.accent} />
          <stop offset="72%" stopColor={c.deep} />
          <stop offset="100%" stopColor={shade(c.deep, -0.35)} />
        </radialGradient>
        <radialGradient id={`${uid}-sss`} cx="50%" cy="100%" r="70%">
          <stop offset="0%" stopColor={c.accent} stopOpacity="0.85" />
          <stop offset="100%" stopColor={c.accent} stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`${uid}-rim`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.9" />
          <stop offset="45%" stopColor="#ffffff" stopOpacity="0" />
          <stop offset="85%" stopColor={c.accent} stopOpacity="0.9" />
        </linearGradient>
        <filter id={`${uid}-soft`} x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="6" />
        </filter>
        <filter id={`${uid}-glow`} x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="2.2" result="b" />
          <feMerge>
            <feMergeNode in="b" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
        <clipPath id={`${uid}-clip`}>
          <path d={BODY[id]} />
        </clipPath>
      </defs>

      {/* Ground shadow breathes opposite the bob */}
      <ellipse cx="100" cy="186" rx="40" ry="7" fill="#000" opacity="0.35" filter={`url(#${uid}-soft)`} style={anim("es-shadow", 4.2)} />

      <g style={anim("es-bob", 4.2)}>
        <circle cx="100" cy="100" r="92" fill={`url(#${uid}-aura)`} style={anim("es-pulse", 4.2)} />

        {id === "lumen" && <LumenCorona uid={uid} still={still} />}
        {id === "rill" && <ellipse cx="100" cy="120" rx="74" ry="16" fill="none" stroke={c.accent} strokeOpacity="0.5" strokeWidth="2.5" style={anim("es-ring", 6)} />}
        {id === "volt" && <VoltOrbit c={c} still={still} />}

        {/* Body */}
        <path d={BODY[id]} fill={`url(#${uid}-body)`} />
        <g clipPath={`url(#${uid}-clip)`}>
          <ellipse cx="100" cy="190" rx="90" ry="60" fill={`url(#${uid}-sss)`} />
          {id === "rill" && <RillInterior c={c} still={still} />}
          {id === "volt" && <path d="M70 70 L100 52 L130 70 L100 96 Z" fill="#fff" opacity="0.18" />}
          {/* Key-light highlight */}
          <ellipse cx="74" cy="72" rx="24" ry="15" fill="#fff" opacity="0.32" transform="rotate(-28 74 72)" />
        </g>
        <path d={BODY[id]} fill="none" stroke={`url(#${uid}-rim)`} strokeWidth="2.4" />

        {id === "fern" && <FernCrown c={c} still={still} />}
        {id === "volt" && <VoltBolt c={c} uid={uid} still={still} />}
        {id === "lumen" && <LumenWings c={c} still={still} />}

        <Face id={id} mood={mood} still={still} />
      </g>

      {/* Ambient motes */}
      {!still &&
        MOTES[id].map((m, i) => (
          <circle key={i} cx={m[0]} cy={m[1]} r={m[2]} fill={c.accent} filter={`url(#${uid}-glow)`} style={{ animation: `es-mote ${3.2 + i * 0.7}s ease-in-out ${i * 0.9}s infinite` }} />
        ))}
    </svg>
  );
}

/* ── Shapes ─────────────────────────────────────────────────────────────── */

const BODY: Record<CompanionId, string> = {
  // A seed: full and round below, tapering to a soft point at the crown.
  fern: "M100 38 C122 52 152 84 152 122 C152 154 128 172 100 172 C72 172 48 154 48 122 C48 84 78 52 100 38 Z",
  // A droplet: the classic tear, slightly fuller.
  rill: "M100 30 C112 58 156 90 156 126 C156 156 131 174 100 174 C69 174 44 156 44 126 C44 90 88 58 100 30 Z",
  // A cut gem with softened corners.
  volt: "M100 40 Q108 40 114 45 L146 72 Q152 77 151 85 L146 134 Q145 142 138 147 L108 168 Q100 173 92 168 L62 147 Q55 142 54 134 L49 85 Q48 77 54 72 L86 45 Q92 40 100 40 Z",
  // A sun orb.
  lumen: "M100 46 C134 46 156 72 156 106 C156 140 134 166 100 166 C66 166 44 140 44 106 C44 72 66 46 100 46 Z",
};

const MOTES: Record<CompanionId, [number, number, number][]> = {
  fern: [[38, 70, 2.2], [164, 96, 1.8], [150, 46, 1.5]],
  rill: [[34, 120, 2], [168, 70, 2.4], [56, 50, 1.4]],
  volt: [[30, 96, 1.8], [170, 120, 2.2], [146, 40, 1.6]],
  lumen: [[40, 52, 2.4], [166, 84, 2], [52, 150, 1.6]],
};

/* ── Faces ──────────────────────────────────────────────────────────────── */

function Face({ id, mood, still }: { id: CompanionId; mood: CompanionMood; still?: boolean }) {
  const y = id === "lumen" ? 106 : id === "volt" ? 108 : 118;
  const blink: CSSProperties = still ? {} : { animation: `es-blink ${id === "volt" ? 3.6 : id === "rill" ? 4.8 : 4.2}s ease-in-out infinite`, transformBox: "fill-box", transformOrigin: "center" };
  const cheek = id === "volt" ? "#ff8a4c" : id === "rill" ? "#7cc9ff" : id === "lumen" ? "#ff8fb6" : "#ff9fb0";
  return (
    <g>
      <ellipse cx="72" cy={y + 14} rx="9" ry="5" fill={cheek} opacity="0.45" />
      <ellipse cx="128" cy={y + 14} rx="9" ry="5" fill={cheek} opacity="0.45" />
      {mood === "happy" ? (
        <g fill="none" stroke="#0b1a14" strokeWidth="4.5" strokeLinecap="round">
          <path d={`M75 ${y + 2} Q83 ${y - 8} 91 ${y + 2}`} />
          <path d={`M109 ${y + 2} Q117 ${y - 8} 125 ${y + 2}`} />
        </g>
      ) : (
        <g style={blink}>
          {[83, 117].map((x) => (
            <g key={x}>
              <ellipse cx={x} cy={y} rx="9.5" ry="11.5" fill="#0b1a14" />
              <circle cx={x + 3.2} cy={y - 4.2} r="3.4" fill="#fff" />
              <circle cx={x - 3} cy={y + 4} r="1.6" fill="#fff" opacity="0.8" />
            </g>
          ))}
        </g>
      )}
      <path d={mood === "happy" ? `M90 ${y + 18} Q100 ${y + 28} 110 ${y + 18}` : `M93 ${y + 19} Q100 ${y + 24} 107 ${y + 19}`} fill="none" stroke="#0b1a14" strokeWidth="3.2" strokeLinecap="round" />
    </g>
  );
}

/* ── Species features ───────────────────────────────────────────────────── */

type C = (typeof COMPANIONS)[CompanionId];

function FernCrown({ c, still }: { c: C; still?: boolean }) {
  const sway = (d: number, delay: number): CSSProperties =>
    still ? {} : { animation: `es-sway ${d}s ease-in-out ${delay}s infinite`, transformOrigin: "100px 44px" };
  return (
    <g>
      <g style={sway(3.8, 0)}>
        <path d="M100 44 C96 18 118 4 142 8 C140 30 124 46 100 44 Z" fill={c.accent} />
        <path d="M100 44 C96 18 118 4 142 8 C140 30 124 46 100 44 Z" fill="none" stroke={c.deep} strokeOpacity="0.35" strokeWidth="1.5" />
        <path d="M102 42 C112 30 124 20 138 11" fill="none" stroke={c.deep} strokeOpacity="0.5" strokeWidth="2" strokeLinecap="round" />
      </g>
      <g style={sway(3.2, 0.4)}>
        <path d="M99 46 C88 32 70 30 58 38 C66 52 84 54 99 46 Z" fill={shade(c.accent, -0.12)} />
        <path d="M97 45 C86 41 74 39 62 39" fill="none" stroke={c.deep} strokeOpacity="0.45" strokeWidth="1.6" strokeLinecap="round" />
      </g>
    </g>
  );
}

function RillInterior({ c, still }: { c: C; still?: boolean }) {
  return (
    <g>
      {/* A sloshing inner surface line */}
      <path
        d="M30 112 C60 100 80 124 100 112 C120 100 140 124 170 112 L170 200 L30 200 Z"
        fill="#ffffff"
        opacity="0.12"
        style={still ? undefined : { animation: "es-slosh 5s ease-in-out infinite" }}
      />
      {[[78, 150, 4], [118, 160, 3], [104, 140, 2.4], [132, 138, 2]].map(([x, y, r], i) => (
        <circle
          key={i}
          cx={x}
          cy={y}
          r={r}
          fill="none"
          stroke="#fff"
          strokeOpacity="0.7"
          strokeWidth="1.4"
          style={still ? undefined : { animation: `es-bubble ${3 + i * 0.6}s ease-in ${i * 0.8}s infinite` }}
        />
      ))}
      <path d="M126 70 C134 82 140 94 142 106" fill="none" stroke={c.accent} strokeOpacity="0.8" strokeWidth="3" strokeLinecap="round" />
    </g>
  );
}

function VoltBolt({ c, uid, still }: { c: C; uid: string; still?: boolean }) {
  return (
    <g filter={`url(#${uid}-glow)`} style={still ? undefined : { animation: "es-flicker 2.6s steps(1) infinite" }}>
      <path d="M104 6 L90 30 L101 30 L94 48 L114 22 L103 22 Z" fill="#fff6c8" stroke={c.deep} strokeWidth="1.5" strokeLinejoin="round" />
    </g>
  );
}

function VoltOrbit({ c, still }: { c: C; still?: boolean }) {
  return (
    <g transform="rotate(-18 100 106)">
      <ellipse cx="100" cy="106" rx="80" ry="26" fill="none" stroke={c.accent} strokeOpacity="0.35" strokeWidth="1.6" strokeDasharray="4 7" />
      <g style={still ? undefined : { animation: "es-orbit 5s linear infinite", transformOrigin: "100px 106px" }}>
        <circle cx="180" cy="106" r="5" fill="#fff6c8" />
        <circle cx="20" cy="106" r="3.5" fill={c.accent} />
      </g>
    </g>
  );
}

function LumenCorona({ uid, still }: { uid: string; still?: boolean }) {
  return (
    <g style={still ? undefined : { animation: "es-spin 24s linear infinite", transformOrigin: "100px 106px" }} opacity="0.85">
      {Array.from({ length: 12 }, (_, i) => (
        <path
          key={i}
          // Rays live beyond the orb's 60-unit radius so they read as corona.
          d={i % 2 ? "M100 22 Q106 36 100 46 Q94 36 100 22 Z" : "M100 10 Q109 30 100 46 Q91 30 100 10 Z"}
          fill={i % 2 ? "#ffb3c9" : "#ffe28a"}
          opacity={i % 2 ? 0.75 : 0.95}
          transform={`rotate(${i * 30} 100 106)`}
          filter={`url(#${uid}-glow)`}
        />
      ))}
    </g>
  );
}

function LumenWings({ c, still }: { c: C; still?: boolean }) {
  const flap = (dir: 1 | -1): CSSProperties =>
    still ? {} : { animation: `es-flap 1.6s ease-in-out infinite`, transformOrigin: dir === 1 ? "60px 104px" : "140px 104px" };
  return (
    <g opacity="0.75">
      <ellipse cx="34" cy="92" rx="26" ry="13" fill={c.accent} fillOpacity="0.35" stroke="#fff" strokeOpacity="0.6" strokeWidth="1.2" transform="rotate(-24 34 92)" style={flap(1)} />
      <ellipse cx="166" cy="92" rx="26" ry="13" fill={c.accent} fillOpacity="0.35" stroke="#fff" strokeOpacity="0.6" strokeWidth="1.2" transform="rotate(24 166 92)" style={flap(-1)} />
    </g>
  );
}

/* ── Colour helper ──────────────────────────────────────────────────────── */

function shade(hex: string, amount: number): string {
  const n = parseInt(hex.slice(1), 16);
  const f = (v: number) => Math.round(Math.min(255, Math.max(0, amount < 0 ? v * (1 + amount) : v + (255 - v) * amount)));
  const r = f((n >> 16) & 255);
  const g = f((n >> 8) & 255);
  const b = f(n & 255);
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, "0")}`;
}
