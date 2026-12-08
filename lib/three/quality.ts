/**
 * Runtime capability probe — spec §24.2.
 *
 * Picks one of four quality tiers at startup from MAX_TEXTURE_SIZE,
 * deviceMemory, hardwareConcurrency, devicePixelRatio and the GPU renderer
 * string. Scenes then refine it live with a frame-time monitor (drei's
 * <PerformanceMonitor>) and step down when the budget is blown for ~2s.
 * A manual override (settings.quality) always wins.
 */

export type QualityTier = "low" | "medium" | "high" | "ultra";
export const QUALITY_TIERS: readonly QualityTier[] = ["low", "medium", "high", "ultra"];

export interface QualityProfile {
  tier: QualityTier;
  /** Globe base texture width in px. */
  globeTexture: 1024 | 2048 | 4096 | 8192;
  particles: number;
  postprocessing: "none" | "bloom" | "full";
  dpr: [number, number];
  antialias: boolean;
}

export const QUALITY_PROFILES: Record<QualityTier, QualityProfile> = {
  ultra: { tier: "ultra", globeTexture: 8192, particles: 250_000, postprocessing: "full", dpr: [1, 2], antialias: true },
  high: { tier: "high", globeTexture: 4096, particles: 100_000, postprocessing: "full", dpr: [1, 1.75], antialias: true },
  medium: { tier: "medium", globeTexture: 2048, particles: 25_000, postprocessing: "bloom", dpr: [1, 1.5], antialias: false },
  low: { tier: "low", globeTexture: 1024, particles: 5_000, postprocessing: "none", dpr: [0.75, 1], antialias: false },
};

export interface CapabilityReport {
  webgl: boolean;
  maxTextureSize: number;
  deviceMemory: number | null;
  cores: number | null;
  dpr: number;
  renderer: string | null;
  mobile: boolean;
}

export function probeCapabilities(): CapabilityReport {
  const report: CapabilityReport = {
    webgl: false,
    maxTextureSize: 0,
    deviceMemory: null,
    cores: null,
    dpr: 1,
    renderer: null,
    mobile: false,
  };
  if (typeof window === "undefined") return report;

  const nav = navigator as Navigator & { deviceMemory?: number; userAgentData?: { mobile?: boolean } };
  report.deviceMemory = nav.deviceMemory ?? null;
  report.cores = nav.hardwareConcurrency ?? null;
  report.dpr = window.devicePixelRatio || 1;
  report.mobile = nav.userAgentData?.mobile ?? /Android|iPhone|iPad|iPod/i.test(nav.userAgent);

  try {
    const canvas = document.createElement("canvas");
    const gl = (canvas.getContext("webgl2") ?? canvas.getContext("webgl")) as WebGLRenderingContext | null;
    if (gl) {
      report.webgl = true;
      report.maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
      const dbg = gl.getExtension("WEBGL_debug_renderer_info");
      report.renderer = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : null;
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    }
  } catch {
    report.webgl = false;
  }
  return report;
}

const SOFTWARE_RENDERER = /swiftshader|llvmpipe|software|basic render/i;
const HIGH_END_GPU = /rtx|radeon rx [67]|apple m[2-9]|apple m1 (pro|max|ultra)|arc a7/i;

export function pickTier(c: CapabilityReport): QualityTier {
  if (!c.webgl || (c.renderer && SOFTWARE_RENDERER.test(c.renderer))) return "low";
  if (c.maxTextureSize < 4096) return "low";
  const mem = c.deviceMemory ?? (c.mobile ? 3 : 8);
  const cores = c.cores ?? 4;
  if (c.mobile) return mem >= 6 && cores >= 8 ? "medium" : "low";
  if (c.maxTextureSize >= 16384 && mem >= 8 && cores >= 8 && c.renderer && HIGH_END_GPU.test(c.renderer)) return "ultra";
  if (c.maxTextureSize >= 8192 && mem >= 4) return "high";
  return "medium";
}

/**
 * Texture resolution is bounded by memory, not frame time: once uploaded, a
 * mipmapped 8K map samples about as fast as a 2K one. So it is chosen once
 * from capability and never stepped down by the frame-time monitor, which
 * only trades render cost (pixel ratio, post-processing).
 */
export function pickTextureTier(c: CapabilityReport): QualityTier {
  if (!c.webgl || (c.renderer && SOFTWARE_RENDERER.test(c.renderer))) return "low";
  const mem = c.deviceMemory ?? (c.mobile ? 3 : 8);
  if (c.mobile) return c.maxTextureSize >= 8192 && mem >= 4 ? "high" : "medium";
  if (c.maxTextureSize >= 16384 && mem >= 8) return "ultra";
  if (c.maxTextureSize >= 8192 && mem >= 4) return "high";
  return "medium";
}

export function stepDown(tier: QualityTier): QualityTier {
  const i = QUALITY_TIERS.indexOf(tier);
  return QUALITY_TIERS[Math.max(0, i - 1)];
}

export function stepUp(tier: QualityTier): QualityTier {
  const i = QUALITY_TIERS.indexOf(tier);
  return QUALITY_TIERS[Math.min(QUALITY_TIERS.length - 1, i + 1)];
}

const OVERRIDE_KEY = "es:quality";

export function readQualityOverride(): QualityTier | null {
  if (typeof window === "undefined") return null;
  const v = window.localStorage.getItem(OVERRIDE_KEY);
  return v && (QUALITY_TIERS as readonly string[]).includes(v) ? (v as QualityTier) : null;
}

export function writeQualityOverride(tier: QualityTier | null) {
  if (tier) window.localStorage.setItem(OVERRIDE_KEY, tier);
  else window.localStorage.removeItem(OVERRIDE_KEY);
}

export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.dataset.motion === "reduced";
}

/** Resolve the starting tier: override → probe. Memoised per page load. */
let cached: QualityTier | null = null;
let cachedTextures: QualityTier | null = null;
let probe: CapabilityReport | null = null;
const capabilities = () => (probe ??= probeCapabilities());

export function initialTier(): QualityTier {
  if (cached) return cached;
  cached = readQualityOverride() ?? pickTier(capabilities());
  return cached;
}

/** Starting texture tier: override → capability. Memoised per page load. */
export function initialTextureTier(): QualityTier {
  if (cachedTextures) return cachedTextures;
  cachedTextures = readQualityOverride() ?? pickTextureTier(capabilities());
  return cachedTextures;
}
