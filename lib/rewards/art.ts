/**
 * Cosmetic art registry (§14) — pure data, safe for the client bundle.
 *
 * Every catalogue row in the database resolves to an art spec here, so the
 * shop, the collection, the studio, the case reel and the reveal all draw the
 * same object. Unknown slugs fall back to a deterministic palette derived
 * from the slug, so new admin-created items still look intentional.
 */

export type ArtDesign =
  | "weave"
  | "wave"
  | "bloom"
  | "aurora"
  | "crown"
  | "nova"
  | "laurel"
  | "circuit"
  | "kelp"
  | "canopy"
  | "glacier"
  | "ember"
  | "tidal"
  | "biolum"
  | "monochrome"
  | "prism"
  | "script"
  | "creature"
  | "bubble"
  | "globe";

export interface ArtSpec {
  /** Deepest shade — the object's shadow side. */
  deep: string;
  /** The body colour. */
  mid: string;
  /** The highlight / emitted light. */
  light: string;
  design: ArtDesign;
}

const FRAMES: Record<string, ArtSpec> = {
  "frame-moss-ring": { deep: "#142c20", mid: "#3f8f62", light: "#8ff0b4", design: "weave" },
  "frame-moss": { deep: "#142c20", mid: "#3f8f62", light: "#8ff0b4", design: "weave" },
  "frame-dew": { deep: "#10312a", mid: "#48b394", light: "#a9ffe0", design: "weave" },
  "frame-tidewire": { deep: "#0d2433", mid: "#2d7fa8", light: "#7fe0ff", design: "wave" },
  "frame-tide": { deep: "#0d2433", mid: "#2d7fa8", light: "#7fe0ff", design: "wave" },
  "frame-solar-bloom": { deep: "#3a2306", mid: "#d08b1f", light: "#ffe08a", design: "bloom" },
  "frame-ember": { deep: "#3a1a08", mid: "#d2661f", light: "#ffb066", design: "bloom" },
  "frame-aurora-veil": { deep: "#0d2336", mid: "#2f6fb5", light: "#a5e7ff", design: "aurora" },
  "frame-aurora": { deep: "#0d2336", mid: "#2f6fb5", light: "#a5e7ff", design: "aurora" },
  "frame-heartwood-crown": { deep: "#1d2a12", mid: "#7c9a3c", light: "#e2ff9a", design: "crown" },
  "frame-supernova": { deep: "#2a0714", mid: "#b0214f", light: "#ffa8d0", design: "nova" },
  "frame-eclipse": { deep: "#120a1c", mid: "#7a2b8f", light: "#ff9ad5", design: "nova" },
  "frame-laurel": { deep: "#1b2c17", mid: "#6f9e44", light: "#d9ff9c", design: "laurel" },
  "frame-path-energy": { deep: "#102439", mid: "#2f7ec9", light: "#93dcff", design: "circuit" },
  "frame-path-waste-circularity": { deep: "#2c1a10", mid: "#9b6a35", light: "#ffd9a0", design: "circuit" },
  "frame-path-food-systems": { deep: "#231d08", mid: "#9c8a2c", light: "#ffef9b", design: "circuit" },
};

const BANNERS: Record<string, ArtSpec> = {
  "banner-kelp-forest": { deep: "#04211d", mid: "#0f6b5c", light: "#6bf0c8", design: "kelp" },
  "banner-canopy": { deep: "#081f14", mid: "#1f6b40", light: "#8df0a6", design: "kelp" },
  "banner-night-canopy": { deep: "#0a1430", mid: "#1e3f7d", light: "#8fb4ff", design: "canopy" },
  "banner-glacier-dawn": { deep: "#12283a", mid: "#4f8fb5", light: "#ffe3c2", design: "glacier" },
  "banner-storm": { deep: "#141a33", mid: "#3c4f96", light: "#a9c2ff", design: "canopy" },
};

const THEMES: Record<string, ArtSpec> = {
  "theme-monochrome": { deep: "#101214", mid: "#4a5058", light: "#e8edf2", design: "monochrome" },
  "theme-ember": { deep: "#1b0d07", mid: "#8a3d16", light: "#ffb27a", design: "ember" },
  "theme-tidal": { deep: "#04141f", mid: "#12506b", light: "#7fe4ff", design: "tidal" },
  "theme-biolum": { deep: "#050f1c", mid: "#0f5566", light: "#8df6ff", design: "biolum" },
};

const NAMEPLATES: Record<string, ArtSpec> = {
  "nameplate-ember-script": { deep: "#2a1206", mid: "#a8542a", light: "#ffc08a", design: "script" },
  "nameplate-prism": { deep: "#1a1030", mid: "#6b4bb8", light: "#c9a8ff", design: "prism" },
  "nameplate-vine": { deep: "#14261a", mid: "#4a8a4a", light: "#b6f08a", design: "script" },
  "nameplate-shimmer": { deep: "#241633", mid: "#7a4fb0", light: "#d9b3ff", design: "prism" },
};

const SKINS: Record<string, ArtSpec> = {
  "skin-lumen-moonlit": { deep: "#0e1a2a", mid: "#3f6fa0", light: "#cfe8ff", design: "creature" },
  "skin-fern-autumn": { deep: "#2a1d08", mid: "#a07a2c", light: "#ffe19a", design: "creature" },
  "skin-rill-abyssal": { deep: "#04141c", mid: "#12606b", light: "#8df6ff", design: "creature" },
  "skin-volt-aurora": { deep: "#101a30", mid: "#4a6fd0", light: "#b6f0ff", design: "creature" },
};

const EMOTES: Record<string, ArtSpec> = {
  "emote-sprout-pop": { deep: "#14301e", mid: "#3f9a5c", light: "#a8f5b4", design: "bubble" },
  "emote-wave": { deep: "#0d2433", mid: "#2d7fa8", light: "#9fe4ff", design: "bubble" },
};

const GLOBES: Record<string, ArtSpec> = {
  "globe-topographic": { deep: "#0d2418", mid: "#3f8a5c", light: "#a8f0bc", design: "globe" },
  "globe-night-lights": { deep: "#080f1e", mid: "#2a3f7a", light: "#ffd88a", design: "globe" },
  "globe-cartographer": { deep: "#241a06", mid: "#9c7a2c", light: "#ffe6a0", design: "globe" },
};

const REGISTRY: Record<string, ArtSpec> = {
  ...FRAMES,
  ...BANNERS,
  ...THEMES,
  ...NAMEPLATES,
  ...SKINS,
  ...EMOTES,
  ...GLOBES,
};

const RARITY_HSL: Record<string, number> = {
  common: 148,
  uncommon: 138,
  rare: 202,
  epic: 268,
  legendary: 38,
  mythic: 330,
};

function hash(slug: string): number {
  let h = 2166136261;
  for (let i = 0; i < slug.length; i++) {
    h ^= slug.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

const DEFAULT_DESIGN: Record<string, ArtDesign> = {
  frame: "weave",
  banner: "kelp",
  theme: "tidal",
  title: "script",
  nameplate: "script",
  companion_skin: "creature",
  emote: "bubble",
  globe_skin: "globe",
  card_back: "prism",
};

/** The art spec for any catalogue slug — explicit, or a deterministic fallback. */
export function artFor(slug: string, type: string, rarity: string): ArtSpec {
  const hit = REGISTRY[slug];
  if (hit) return hit;
  const h = hash(slug);
  const hue = RARITY_HSL[rarity] ?? 160;
  const shift = (h % 40) - 20;
  return {
    deep: `hsl(${hue + shift} 55% 8%)`,
    mid: `hsl(${hue + shift} 52% 38%)`,
    light: `hsl(${hue + shift} 82% 72%)`,
    design: DEFAULT_DESIGN[type] ?? "weave",
  };
}

/** Which slot an item type occupies on the profile (null = display only). */
export function slotFor(type: string): string | null {
  switch (type) {
    case "frame":
    case "banner":
    case "theme":
    case "title":
    case "nameplate":
    case "companion_skin":
    case "globe_skin":
    case "card_back":
      return type;
    default:
      return null;
  }
}

export const TYPE_LABEL: Record<string, string> = {
  frame: "Frame",
  banner: "Banner",
  theme: "Theme",
  title: "Title",
  nameplate: "Nameplate",
  companion_skin: "Companion skin",
  emote: "Emote",
  globe_skin: "Globe skin",
  card_back: "Card back",
  loot_box: "Case",
};

export const SLOT_LABEL: Record<string, string> = {
  frame: "Avatar frame",
  banner: "Profile banner",
  theme: "Interface theme",
  title: "Title",
  nameplate: "Nameplate",
  companion_skin: "Companion",
  globe_skin: "Globe",
  card_back: "Card back",
};

/** Spark granted when a case rolls an item the account already owns (§14.2). */
export const DUPLICATE_SPARK: Record<string, number> = {
  common: 200,
  uncommon: 500,
  rare: 1_400,
  epic: 3_500,
  legendary: 9_000,
  mythic: 22_000,
};
