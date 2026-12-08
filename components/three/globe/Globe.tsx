"use client";

import { OrbitControls, PerformanceMonitor } from "@react-three/drei";
import { Canvas, useFrame, useThree, type RootState } from "@react-three/fiber";
import { Bloom, EffectComposer, Vignette } from "@react-three/postprocessing";
import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { createPortal } from "react-dom";
import * as THREE from "three";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
import { Cloud, Crosshair, Lightbulb, Minus, MousePointer2, Orbit, Plus, Sun, Waves, X } from "lucide-react";
import { initialTextureTier, initialTier, prefersReducedMotion, QUALITY_PROFILES, stepDown, type QualityTier } from "@/lib/three/quality";
import { formatLatLon, gmst, latLonToXYZ, subsolarPoint, sunDirection, type LatLon } from "@/lib/three/sun";
import { cn } from "@/lib/cn";
import { Earth, type EarthHandle } from "./Earth";
import { GlobePoster } from "./Poster";
import { Pulses, Sky, UserLight, type Pulse } from "./Sky";
import { useEarthTextures, useStarMap } from "./textures";

export type GlobeVariant = "card" | "hero" | "panel";

export interface GlobeProps {
  variant?: GlobeVariant;
  quality?: QualityTier | "auto";
  userLocation?: LatLon | null;
  pulses?: Pulse[];
  explorable?: boolean;
  /** Point the globe at this location first (defaults to the user, then India). */
  focus?: LatLon | null;
  className?: string;
  onQualityChange?: (tier: QualityTier) => void;
  /** Rendered above the canvas inside the card (chips, labels). */
  overlay?: React.ReactNode;
  /** Corner radius of the frame the globe sits in, px. */
  radius?: number;
}

const INDIA: LatLon = { lat: 20.6, lon: 78.9 };
// Closest explorer orbit: ~770 km up, where NASA's 500 m Blue Marble tiles resolve 1:1.
const EXPLORE_MIN_D = 1.12;
const TILT = new THREE.Euler(0.16, 0, -0.38); // classic presentation tilt
// Key light from the upper left and slightly behind: ~70% of the disc lit,
// with the terminator and the first city lights on the right limb.
const CINEMATIC_SUN = new THREE.Vector3(-0.92, 0.3, 0.26).normalize();

const PRESETS: Record<GlobeVariant, { distance: number; fov: number; spin: number; interactive: boolean; minD: number; maxD: number; lookY: number }> = {
  card: { distance: 4.05, fov: 34, spin: 0.045, interactive: true, minD: 2.2, maxD: 6, lookY: 0 },
  hero: { distance: 3.7, fov: 34, spin: 0.04, interactive: true, minD: 2.0, maxD: 6, lookY: 0 },
  // A horizon view: the camera looks above the planet so it rises from the bottom of the frame.
  panel: { distance: 2.3, fov: 38, spin: 0.028, interactive: false, minD: 2.3, maxD: 2.3, lookY: 0.86 },
};

interface ExpandState {
  active: boolean;
  /** Progress 0 (card) → 1 (fullscreen). Written once per frame, by the same
   *  callback that moves the camera, so the clip and the projection can never
   *  disagree by a frame — that seam is what read as flicker. */
  p: number;
  from: { x: number; y: number; w: number; h: number };
  fromP: number;
  toP: number;
  startedAt: number;
  dur: number;
  onDone: (() => void) | null;
}

type Phase = "idle" | "opening" | "open" | "closing";

export default function Globe({
  variant = "card",
  quality = "auto",
  userLocation = null,
  pulses = [],
  explorable = true,
  focus,
  className,
  onQualityChange,
  overlay,
  radius = 28,
}: GlobeProps) {
  const preset = PRESETS[variant];
  // Two separate dials: render cost adapts to frame time; texture detail is fixed by capability.
  const [tier, setTier] = useState<QualityTier>(() => (quality === "auto" ? initialTier() : quality));
  const [textureTier] = useState<QualityTier>(() => (quality === "auto" ? initialTextureTier() : quality));
  const mountedAt = useRef(0);
  useEffect(() => {
    mountedAt.current = performance.now();
  }, []);
  const [reduced] = useState(() => prefersReducedMotion());
  const [phase, setPhase] = useState<Phase>("idle");
  const [live, setLive] = useState(false);
  const [layers, setLayers] = useState({ clouds: true, lights: true, activity: true });
  const [visible, setVisible] = useState(true);
  // The poster sits above the canvas until the Earth has actually painted, then
  // fades out. Unmounting it the moment WebGL exists is what showed a black
  // frame on every load, before the first texture landed.
  const [earthPainted, setEarthPainted] = useState(false);
  const [showPoster, setShowPoster] = useState(true);
  const lastBox = useRef<{ l: number; t: number; w: number; h: number } | null>(null);

  const anchor = useRef<HTMLDivElement>(null);
  // Scroll position when the explorer opened, restored on close so expanding
  // and collapsing never moves the page under the user.
  const savedScroll = useRef(0);
  // Set when the frame-time monitor wants a step-down mid-transition; applied
  // once the explorer is idle again.
  const pendingDrop = useRef(false);
  // The stage lives in a body-level host, never inside the page tree: ancestors
  // with transform/filter/backdrop-filter would otherwise trap "fixed" and
  // overflow:hidden would clip the fullscreen explorer. In card mode the host
  // is absolutely positioned over the anchor in document coordinates, so it
  // scrolls with the page natively (no jitter).
  const [host] = useState(() => {
    const d = document.createElement("div");
    d.dataset.globeHost = "";
    return d;
  });
  // The WebGL canvas mounts only once the card has a real size — mounting into
  // a zero-size host makes R3F fall back to window-sized buffers and races its
  // own resize machinery (white/stale frames, occasional dead scenes).
  const [ready, setReady] = useState(false);
  const readyRef = useRef(false);
  const stage = useRef<HTMLDivElement>(host as unknown as HTMLDivElement);
  const phaseRef = useRef<Phase>("idle");
  const r3f = useRef<RootState | null>(null);
  const expand = useRef<ExpandState>({ active: false, p: 0, from: { x: 0, y: 0, w: 1, h: 1 }, fromP: 0, toP: 1, startedAt: 0, dur: 0, onDone: null });
  // The still that covers a resize lives outside React state: it has to be in
  // the DOM in the same tick as the resize, or the one frame React needs to
  // re-render is a frame of black canvas.
  const cameraCmd = useRef<CameraCommand | null>(null);
  const exploring = phase !== "idle";
  const target = focus ?? userLocation ?? INDIA;

  useLayoutEffect(() => {
    document.body.appendChild(host);
    // The stage is a body-level, JS-positioned box wrapping a WebGL canvas.
    // Without its own compositor layer, Chromium can keep presenting the layer
    // captured when the box last moved: the drawing buffer holds a live Earth
    // (readable via drawImage) while the page shows a black or stale card, and
    // every re-position refreshes it for a frame — the flicker.
    // A permanent translation promotes it to a layer the compositor keeps
    // sampling, so the canvas is drawn straight to screen.
    Object.assign(host.style, {
      willChange: "transform",
      transform: "translateZ(0)",
      backfaceVisibility: "hidden",
    });
    return () => host.remove();
  }, [host]);

  const sync = useCallback(() => {
    const a = anchor.current;
    if (!a || phaseRef.current !== "idle") return;
    const r = a.getBoundingClientRect();
    const st = host.style;
    // A zero-size frame means the card hasn't laid out yet (dashboard data
    // streams in behind Suspense, a tab just switched, print layout). Only a
    // host that has never shown anything may be hidden: flipping a live canvas
    // to display:none is a black flash, and it used to happen on any transient
    // zero-size layout — then the next tick brought it back.
    if (r.width < 40 || r.height < 40) {
      if (!readyRef.current) st.display = "none";
      return;
    }
    // Quantise to whole pixels and skip no-op writes. Sub-pixel reflows (a font
    // landing, a scrollbar, an animated sibling) used to rewrite a fractional
    // width on every 750 ms tick; each write that changes the host box resizes
    // the drawing buffer, and a resize clears it. That repaint at ~1.3 Hz is
    // the steady flicker on the card and panel globes.
    const l = Math.round(r.left + window.scrollX);
    const t = Math.round(r.top + window.scrollY);
    const w = Math.round(r.width);
    const h = Math.round(r.height);
    const last = lastBox.current;
    if (last && last.l === l && last.t === t && last.w === w && last.h === h && st.position === "absolute" && st.clipPath === "") return;
    const sizeChanged = !last || last.w !== w || last.h !== h;
    lastBox.current = { l, t, w, h };
    st.position = "absolute";
    st.left = "0px";
    st.top = "0px";
    st.width = `${w}px`;
    st.height = `${h}px`;
    st.zIndex = "20";
    st.borderRadius = `${radius}px`;
    st.overflow = "hidden";
    st.clipPath = "";
    st.display = "block";
    // Move by transform only. Writing left/top on a promoted layer forces the
    // compositor to re-rasterise it, and every scroll (fractional zoom, a
    // scrolling ancestor) produced one of those — the card's flicker. A
    // translate is a compositor-only change and never touches the buffer.
    st.transform = `translate3d(${l}px, ${t}px, 0)`;
    // Only a real size change needs the renderer to re-measure; a position-only
    // move must not dispatch a resize, because that resizes (and clears) the
    // WebGL drawing buffer.
    if (sizeChanged) window.dispatchEvent(new Event("resize"));
    if (!readyRef.current) {
      readyRef.current = true;
      setReady(true);
    }
  }, [host, radius]);

  // Drop the poster only once the surface has painted, so the handover is a
  // cross-fade from still to live, never a cut through an empty buffer.
  useEffect(() => {
    if (!earthPainted) return;
    const id = window.setTimeout(() => setShowPoster(false), 520);
    return () => window.clearTimeout(id);
  }, [earthPainted]);

  useLayoutEffect(() => {
    sync();
    const ro = new ResizeObserver(sync);
    if (anchor.current) ro.observe(anchor.current);
    ro.observe(document.body); // layout shifts above the card move it
    window.addEventListener("resize", sync);
    // Re-anchor on scroll synchronously: the interval below alone lets the
    // card lag a fast scroll for up to 750 ms, which reads as jitter.
    window.addEventListener("scroll", sync, { passive: true });
    const id = window.setInterval(sync, 750);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", sync);
      window.removeEventListener("scroll", sync);
      window.clearInterval(id);
    };
  }, [sync]);

  // Pause rendering only until the globe has been seen once. Toggling the
  // frameloop back to "never" on every scroll boundary re-presents a buffer
  // the GPU may already have discarded — that is the black flash you get
  // scrolling a globe in and out. One-way: unseen → seen.
  useEffect(() => {
    const el = anchor.current;
    if (!el) return;
    const io = new IntersectionObserver(
      ([e]) => {
        if (e.isIntersecting) setVisible(true);
      },
      { rootMargin: "240px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  /**
   * Starts a clip transition. The renderer's own frame loop owns the progress
   * (see `Scene`), so the clip on the host and the camera's view offset are
   * written on the same tick. Driving the clip from a second rAF loop — as
   * this used to — let them disagree by a frame, and that seam is exactly the
   * flicker you see on open and close.
   */
  const transition = useCallback(
    (fromP: number, toP: number, done: () => void) => {
      const dur = reduced ? 1 : 760;
      expand.current = { ...expand.current, active: true, fromP, toP, startedAt: performance.now(), dur, onDone: done };
      // Safety net: a GPU stall can starve frames for seconds (texture uploads,
      // a tier step-down). Never leave the frame half-clipped.
      window.setTimeout(() => {
        const ex = expand.current;
        if (!ex.active) return;
        ex.active = false;
        ex.p = toP;
        const cb = ex.onDone;
        ex.onDone = null;
        cb?.();
      }, dur + 2_500);
    },
    [reduced],
  );

  /** Resolves once the renderer has actually produced a frame at the new size —
   *  the safe moment to swap the still snapshot for the live canvas. Falls back
   *  after a timeout so a stalled GPU can never leave the snapshot up. */
  const whenRendered = useCallback((st: RootState, minFrame: number, done: () => void) => {
    const check = () => {
      if (st.gl.info.render.frame > minFrame) done();
      else requestAnimationFrame(check);
    };
    requestAnimationFrame(check);
    window.setTimeout(done, 2000);
  }, []);

  const open = useCallback(() => {
    const a = anchor.current;
    const st = r3f.current;
    if (!a || !st || phase !== "idle") return;
    const rect = a.getBoundingClientRect();
    savedScroll.current = window.scrollY;

    // Cover the resize in the same tick, imperatively: a React state update
    // would land a frame later, which is one frame of cleared buffer.
    const frameBefore = st.gl.info.render.frame;
    const still = captureRect(st, null);
    const overlay = still ? showStill(still, rect, radius) : null;

    // Go fullscreen clipped to the card in one synchronous style write, so not
    // a single frame shows the canvas outside the card.
    {
      const W = window.innerWidth;
      const H = window.innerHeight;
      phaseRef.current = "opening";
      Object.assign(host.style, {
        position: "fixed",
        left: "0px",
        top: "0px",
        width: "100vw",
        height: "100vh",
        zIndex: "90",
        borderRadius: "0px",
        transform: "none",
        clipPath: `inset(${rect.top}px ${W - rect.right}px ${H - rect.bottom}px ${rect.left}px round ${radius}px)`,
      });
    }
    expand.current = {
      ...expand.current,
      active: false,
      p: 0,
      from: { x: rect.left, y: rect.top, w: rect.width, h: rect.height },
    };
    document.documentElement.style.overflow = "hidden";
    setPhase("opening");
    setLive(true);

    // Grow the clip only once the renderer has painted its first fullscreen
    // frame — swapping earlier is what reads as a flicker on slow GPUs.
    whenRendered(st, frameBefore, () => {
      hideStill(overlay);
      // Dolly in as the frame grows, so the planet fills the screen.
      cameraCmd.current = { kind: "distance", d: 3.45 };
      transition(0, 1, () => {
        expand.current.active = false;
        host.style.clipPath = "";
        phaseRef.current = "open";
        setPhase("open");
        // Focus the stage so Esc works no matter where focus came from.
        st.gl.domElement.parentElement?.setAttribute("tabindex", "0");
        (st.gl.domElement.parentElement as HTMLElement | null)?.focus({ preventScroll: true });
      });
    });
  }, [phase, host, radius, transition, whenRendered]);

  const close = useCallback(() => {
    if (phase !== "open") return;
    const a = anchor.current;
    if (a) {
      const r = a.getBoundingClientRect();
      expand.current.from = { x: r.left, y: r.top, w: r.width, h: r.height };
    }
    phaseRef.current = "closing";
    setPhase("closing");
    setLive(false);
    cameraCmd.current = { kind: "reset" };
    transition(1, 0, () => {
      const st = r3f.current;
      // Crop the card's region out of the still-fullscreen frame — this is the
      // last frame before the canvas is resized back down, so it is the only
      // moment the pixels exist.
      const before = anchor.current?.getBoundingClientRect();
      const still = st && before ? captureRect(st, before) : null;
      const frameBefore = st ? st.gl.info.render.frame : 0;
      expand.current.active = false;
      document.documentElement.style.overflow = "";
      // The scrollbar returns with overflow — put the page back where it was.
      window.scrollTo({ top: savedScroll.current, behavior: "instant" as ScrollBehavior });
      phaseRef.current = "idle";
      sync();
      setPhase("idle");
      // The card rect moved with the scroll restore; place the same pixels there
      // and hold them until the renderer has painted at the new size.
      const after = anchor.current?.getBoundingClientRect();
      const overlay = still && after ? showStill(still, after, radius) : null;
      if (st) whenRendered(st, frameBefore, () => hideStill(overlay));
      if (pendingDrop.current) {
        pendingDrop.current = false;
        setTier((t) => {
          const next = t === "medium" || t === "low" ? t : stepDown(t);
          if (next !== t) onQualityChange?.(next);
          return next;
        });
      }
    });
  }, [onQualityChange, phase, radius, sync, transition, whenRendered]);

  useEffect(() => {
    if (!exploring) return;
    // Capture phase: the explorer must close even when focus sits somewhere
    // that swallows or stops key events.
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) {
        e.preventDefault();
        close();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [exploring, close]);
  useEffect(() => () => void (document.documentElement.style.overflow = ""), []);
  // Release the WebGL context on unmount: browsers cap live contexts per tab,
  // and an evicted context is exactly what reads as the globe going white or
  // black after a few navigations.
  useEffect(
    () => () => {
      const gl = r3f.current?.gl;
      if (gl) {
        gl.dispose();
        (gl.getContext() as WebGL2RenderingContext | WebGLRenderingContext | null)?.getExtension("WEBGL_lose_context")?.loseContext();
      }
      r3f.current = null;
    },
    [],
  );

  const handleEarthPainted = useCallback(() => setEarthPainted(true), []);

  const profile = QUALITY_PROFILES[tier];

  const stageEl = (
    <div
      className="absolute inset-0 bg-[#02040a]"
      tabIndex={variant === "panel" ? -1 : 0}
      role="img"
      aria-label="Interactive 3D Earth with NASA imagery. Arrow keys rotate, plus and minus zoom."
      onKeyDown={(e) => {
        const map: Record<string, CameraCommand> = {
          ArrowLeft: { kind: "orbit", dx: -0.18, dy: 0 },
          ArrowRight: { kind: "orbit", dx: 0.18, dy: 0 },
          ArrowUp: { kind: "orbit", dx: 0, dy: -0.12 },
          ArrowDown: { kind: "orbit", dx: 0, dy: 0.12 },
          "+": { kind: "zoom", factor: 0.85 },
          "=": { kind: "zoom", factor: 0.85 },
          "-": { kind: "zoom", factor: 1.18 },
        };
        const cmd = map[e.key];
        if (cmd && preset.interactive) {
          e.preventDefault();
          cameraCmd.current = cmd;
        }
      }}
    >
      {ready && (
        <Canvas
          dpr={profile.dpr}
          // preserveDrawingBuffer keeps the last presented frame readable: the
          // expand/collapse transition captures it as a still so the resize
          // never shows an empty or half-drawn buffer, and the composer's
          // output is what gets captured (calling gl.render() here would skip
          // post-processing and read as a lighting flash).
          gl={{ antialias: profile.antialias, powerPreference: "high-performance", alpha: false, stencil: false, preserveDrawingBuffer: true }}
          camera={{ position: [0, 0, preset.distance], fov: preset.fov, near: 0.05, far: 200 }}
          frameloop={visible || exploring ? "always" : "never"}
          resize={{ debounce: 0, scroll: false }}
          onCreated={(state) => {
            r3f.current = state;
            if (process.env.NODE_ENV === "development") (window as unknown as { __globe?: RootState }).__globe = state;
            state.gl.setClearColor("#02040a", 1);
            state.gl.toneMapping = THREE.ACESFilmicToneMapping;
            state.gl.toneMappingExposure = 1.06;
          }}
        >
          <PerformanceMonitor
            flipflops={2}
            onDecline={() => {
              // Ignore the first seconds: shader compiles and 8K uploads stall a few frames on every GPU.
              if (performance.now() - mountedAt.current < 8000) return;
              // Never step quality mid-transition: a dpr or composer swap while
              // the frame is expanding is visible as a hard flash (and stalls the
              // clip animation). Defer until the explorer is fully idle.
              if (phaseRef.current !== "idle") {
                pendingDrop.current = true;
                return;
              }
              setTier((t) => {
                // The live monitor never drops below medium; "low" is reserved for devices that start there.
                const next = t === "medium" || t === "low" ? t : stepDown(t);
                if (next !== t) onQualityChange?.(next);
                return next;
              });
            }}
          />
          {/* No AdaptiveDpr: it wobbles the drawing-buffer resolution during
              interaction and regression, and that resize is visible as a
              flicker. Sustained decline is handled by the tier step-downs below,
              which are monotonic (they never step back up) and so resize the
              buffer at most a couple of times per session. */}
          <Scene
            tier={textureTier}
            preset={preset}
            live={live}
            exploring={exploring}
            reduced={reduced}
            layers={layers}
            userLocation={userLocation}
            pulses={pulses}
            focus={target}
            expand={expand}
            cameraCmd={cameraCmd}
            stage={stage}
            radius={radius}
            onEarthReady={handleEarthPainted}
          />
          {profile.postprocessing !== "none" && (
            <EffectComposer multisampling={0}>
              <Bloom mipmapBlur intensity={0.55} luminanceThreshold={0.86} luminanceSmoothing={0.2} radius={0.72} />
              <Vignette eskil={false} offset={0.32} darkness={exploring ? 0.6 : 0.45} />
            </EffectComposer>
          )}
        </Canvas>
      )}

      {showPoster && (
        <div
          aria-hidden
          className={cn(
            "pointer-events-none absolute inset-0 z-[5] transition-opacity duration-500 ease-out",
            earthPainted ? "opacity-0" : "opacity-100",
          )}
        >
          <GlobePoster variant={variant} />
        </div>
      )}

      {phase === "idle" && overlay && (
        <div className="pointer-events-none absolute inset-0 z-10 [&_a]:pointer-events-auto [&_button]:pointer-events-auto">{overlay}</div>
      )}

      {explorable && variant !== "panel" && phase === "idle" && (
        <button
          onClick={open}
          className="absolute bottom-4 right-4 z-10 inline-flex items-center gap-2 rounded-full border border-white/15 bg-black/40 px-4 py-2 text-sm font-medium text-white backdrop-blur-xl transition-transform duration-300 ease-[var(--ease-spring)] hover:-translate-y-0.5 hover:bg-black/55"
        >
          <Orbit className="size-4 text-accent" aria-hidden /> Explore
        </button>
      )}

      <AnimatePresence>
        {phase === "open" && (
          <ExploreHud
            live={live}
            setLive={setLive}
            layers={layers}
            setLayers={setLayers}
            onClose={close}
            onZoom={(f) => (cameraCmd.current = { kind: "zoom", factor: f })}
            onFocus={() => (cameraCmd.current = { kind: "focus", to: userLocation ?? INDIA })}
            focusLabel={userLocation ? "My location" : "Focus India"}
          />
        )}
      </AnimatePresence>
    </div>
  );

  return (
    <div ref={anchor} className={cn("relative h-full w-full bg-[#02040a]", className)} style={{ borderRadius: radius }}>
      {createPortal(stageEl, host)}
    </div>
  );
}

/**
 * Puts the captured frame on screen synchronously, at `rect`, above everything.
 * A plain <img> in the body — not React state — because the caller resizes the
 * WebGL buffer in the same tick and React would paint it a frame too late.
 */
function showStill(url: string, rect: { left: number; top: number; width: number; height: number }, radius: number): HTMLImageElement | null {
  try {
    const img = document.createElement("img");
    img.src = url;
    img.alt = "";
    img.setAttribute("aria-hidden", "true");
    Object.assign(img.style, {
      position: "fixed",
      left: `${rect.left}px`,
      top: `${rect.top}px`,
      width: `${rect.width}px`,
      height: `${rect.height}px`,
      borderRadius: `${radius}px`,
      objectFit: "cover",
      zIndex: "95",
      pointerEvents: "none",
      opacity: "1",
      transition: "opacity 200ms ease-out",
      willChange: "opacity",
    });
    document.body.appendChild(img);
    return img;
  } catch {
    return null;
  }
}

/** Cross-fades a still out, then takes it off the page. */
function hideStill(img: HTMLImageElement | null) {
  if (!img || !img.isConnected) return;
  img.style.opacity = "0";
  window.setTimeout(() => img.remove(), 240);
}

/** Copy the last presented frame (or a CSS-pixel rect of it) to a data URL.
 *  The canvas is created with preserveDrawingBuffer, so the buffer still holds
 *  exactly what the composer drew — no extra render, no lighting mismatch. */
function captureRect(st: RootState, rect: DOMRect | null): string | null {
  try {
    const src = st.gl.domElement;
    if (!rect) return src.toDataURL("image/jpeg", 0.92);
    const dpr = st.gl.getPixelRatio();
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(rect.width * dpr));
    c.height = Math.max(1, Math.round(rect.height * dpr));
    c.getContext("2d")?.drawImage(src, rect.left * dpr, rect.top * dpr, rect.width * dpr, rect.height * dpr, 0, 0, c.width, c.height);
    return c.toDataURL("image/jpeg", 0.92);
  } catch {
    return null; // snapshots are cosmetic
  }
}

/* ── Scene ─────────────────────────────────────────────────────────────── */

type CameraCommand =
  | { kind: "distance"; d: number }
  | { kind: "orbit"; dx: number; dy: number }
  | { kind: "zoom"; factor: number }
  | { kind: "focus"; to: LatLon }
  | { kind: "reset" };

function Scene({
  tier,
  preset,
  live,
  exploring,
  reduced,
  layers,
  userLocation,
  pulses,
  focus,
  expand,
  cameraCmd,
  stage,
  radius,
  onEarthReady,
}: {
  tier: QualityTier;
  preset: (typeof PRESETS)[GlobeVariant];
  live: boolean;
  exploring: boolean;
  reduced: boolean;
  layers: { clouds: boolean; lights: boolean; activity: boolean };
  userLocation: LatLon | null;
  pulses: Pulse[];
  focus: LatLon;
  expand: MutableRefObject<ExpandState>;
  cameraCmd: MutableRefObject<CameraCommand | null>;
  /** The host element whose clip-path runs the expand transition. */
  stage: MutableRefObject<HTMLDivElement | null>;
  radius: number;
  onEarthReady?: () => void;
}) {
  const maps = useEarthTextures(tier);
  const stars = useStarMap(tier);

  // Two frames after the maps exist: the surface has actually been presented,
  // so the poster can fade.
  useEffect(() => {
    if (!maps || !onEarthReady) return;
    let a = 0;
    let b = 0;
    a = requestAnimationFrame(() => {
      b = requestAnimationFrame(onEarthReady);
    });
    return () => {
      cancelAnimationFrame(a);
      cancelAnimationFrame(b);
    };
  }, [maps, onEarthReady]);
  const { camera, size } = useThree();
  const earthRef = useRef<EarthHandle>(null);
  const earthGroup = useRef<THREE.Group | null>(null);
  const controls = useRef<OrbitControlsImpl>(null);
  const sun = useMemo(() => CINEMATIC_SUN.clone(), []);
  const sunTarget = useMemo(() => new THREE.Vector3(), []);
  const [now, setNow] = useState(() => new Date());
  const spin = useRef(preset.spin);
  const fly = useRef<{ from: THREE.Vector3; to: THREE.Vector3; t: number } | null>(null);

  useEffect(() => {
    if (preset.lookY) camera.lookAt(0, preset.lookY, 0);
  }, [camera, preset.lookY]);

  // Real time ticks once a second (sun position moves ~0.004°/s).
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);

  // Face the focus location on first paint: θ = β − α (see header notes).
  const initialSpin = useMemo(() => {
    const [px, , pz] = latLonToXYZ(focus.lat, focus.lon);
    const q = new THREE.Vector3(0, 0, 1).applyQuaternion(new THREE.Quaternion().setFromEuler(TILT).invert());
    return Math.atan2(q.x, q.z) - Math.atan2(px, pz);
  }, [focus.lat, focus.lon]);

  const sunEF = useMemo(() => new THREE.Vector3(...sunDirection(now)), [now]);
  const keyLight = useMemo(() => new THREE.Vector3(), []);
  const tmpDir = useMemo(() => new THREE.Vector3(), []);
  const tmpQ = useMemo(() => new THREE.Quaternion(), []);

  useFrame((_, delta) => {
    earthGroup.current = earthRef.current?.earth ?? null;
    const g = earthGroup.current;

    // Ease between cinematic (fixed key light, gentle spin) and live (real sun).
    const targetSpin = live || reduced ? 0 : preset.spin;
    spin.current += (targetSpin - spin.current) * Math.min(1, delta * 2.5);
    if (g && live) sunTarget.copy(sunEF).applyQuaternion(g.getWorldQuaternion(tmpQ));
    else {
      // Cinematic: a fixed key light. Descending toward the surface, swing it
      // over the ground being inspected (from upper-left of the view, so relief
      // still reads) — live mode keeps the real sun.
      const far = THREE.MathUtils.smoothstep(camera.position.length(), 1.2, 2.3);
      keyLight.set(-0.45, 0.55, 0).applyQuaternion(camera.quaternion).add(tmpDir.copy(camera.position).normalize()).normalize();
      sunTarget.copy(CINEMATIC_SUN).lerp(keyLight, 1 - far).normalize();
    }
    sun.lerp(sunTarget, Math.min(1, delta * 2)).normalize();

    // Camera commands from HUD and keyboard.
    const cmd = cameraCmd.current;
    if (cmd) {
      cameraCmd.current = null;
      const c = controls.current;
      if (cmd.kind === "distance") {
        fly.current = { from: camera.position.clone(), to: camera.position.clone().setLength(cmd.d), t: 0 };
      } else if (cmd.kind === "zoom") {
        const d = THREE.MathUtils.clamp(camera.position.length() * cmd.factor, exploring ? EXPLORE_MIN_D : preset.minD, preset.maxD + (exploring ? 2 : 0));
        fly.current = { from: camera.position.clone(), to: camera.position.clone().setLength(d), t: 0 };
      } else if (cmd.kind === "orbit") {
        const s = new THREE.Spherical().setFromVector3(camera.position);
        s.theta -= cmd.dx;
        s.phi = THREE.MathUtils.clamp(s.phi + cmd.dy, 0.2, Math.PI - 0.2);
        fly.current = { from: camera.position.clone(), to: new THREE.Vector3().setFromSpherical(s), t: 0 };
      } else if (cmd.kind === "focus" && g) {
        const p = new THREE.Vector3(...latLonToXYZ(cmd.to.lat, cmd.to.lon)).applyQuaternion(g.getWorldQuaternion(tmpQ));
        fly.current = { from: camera.position.clone(), to: p.setLength(Math.min(camera.position.length(), 2.4)), t: 0 };
      } else if (cmd.kind === "reset") {
        fly.current = { from: camera.position.clone(), to: new THREE.Vector3(0, 0, preset.distance), t: 0 };
      }
      c?.update();
    }
    const f = fly.current;
    if (f) {
      f.t = Math.min(1, f.t + delta / 0.9);
      const e = 1 - Math.pow(1 - f.t, 3);
      // Slerp direction, lerp distance — the camera arcs around the planet.
      const dir = f.from.clone().normalize().lerp(f.to.clone().normalize(), e).normalize();
      camera.position.copy(dir.multiplyScalar(THREE.MathUtils.lerp(f.from.length(), f.to.length(), e)));
      camera.lookAt(0, 0, 0);
      controls.current?.update();
      if (f.t >= 1) fly.current = null;
    }

    // Drag and wheel slow down with altitude, so close in the ground moves
    // under the cursor at a natural speed instead of flying past.
    const oc = controls.current;
    if (oc) {
      const alt = THREE.MathUtils.clamp((camera.position.length() - 1) / 1.6, 0.05, 1);
      oc.rotateSpeed = 0.5 * alt;
      oc.zoomSpeed = 0.35 + 0.25 * alt;
    }

    // Seamless expand: the clip on the host and the projection offset are
    // computed from one progress value, in one frame, so the growing frame and
    // the image inside it can never tear.
    const cam = camera as THREE.PerspectiveCamera;
    const ex = expand.current;
    if (ex.active) {
      const t = ex.dur <= 1 ? 1 : Math.min(1, (performance.now() - ex.startedAt) / ex.dur);
      const eased = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      const p = ex.fromP + (ex.toP - ex.fromP) * eased;
      ex.p = p;

      const el = stage.current;
      const W = window.innerWidth;
      const H = window.innerHeight;
      const x = ex.from.x * (1 - p);
      const y = ex.from.y * (1 - p);
      const w = ex.from.w + (W - ex.from.w) * p;
      const h = ex.from.h + (H - ex.from.h) * p;
      if (el) el.style.clipPath = `inset(${y}px ${W - x - w}px ${H - y - h}px ${x}px round ${radius * (1 - p)}px)`;

      // Aspect from the *canvas* rect (what R3F measures), offset from the card
      // rectangle — the two must come from the same `p`.
      const cw = ex.from.w + (size.width - ex.from.w) * p;
      const ch = ex.from.h + (size.height - ex.from.h) * p;
      cam.aspect = cw / ch;
      cam.setViewOffset(cw, ch, -x, -y, size.width, size.height);
      cam.updateProjectionMatrix();

      if (t >= 1) {
        ex.active = false;
        const cb = ex.onDone;
        ex.onDone = null;
        if (cam.view) {
          cam.clearViewOffset();
          cam.aspect = size.width / size.height;
          cam.updateProjectionMatrix();
        }
        cb?.();
      }
    } else if (cam.view) {
      cam.clearViewOffset();
      cam.aspect = size.width / size.height;
      cam.updateProjectionMatrix();
    }
  });

  return (
    <>
      <Sky stars={stars} gmstRad={THREE.MathUtils.degToRad(gmst(now))} earth={earthGroup} exposure={exploring ? 0.62 : 0.8} />
      <group rotation={TILT}>
        {maps && (
          <Earth
            ref={earthRef}
            maps={maps}
            tier={tier}
            sun={sun}
            spin={0}
            initialSpin={initialSpin}
            clouds={layers.clouds}
            lights={layers.lights}
            reducedMotion={reduced}
            detailTiles={tier === "ultra" || tier === "high"}
          >
            {layers.activity && <Pulses pulses={pulses} />}
            {userLocation && <UserLight lat={userLocation.lat} lon={userLocation.lon} />}
          </Earth>
        )}
      </group>
      <SpinDriver spin={spin} earthRef={earthRef} />
      {(preset.interactive || exploring) && (
        <OrbitControls
          ref={controls}
          makeDefault
          enablePan={false}
          enableDamping
          dampingFactor={0.07}
          rotateSpeed={0.5}
          zoomSpeed={0.6}
          minDistance={exploring ? EXPLORE_MIN_D : preset.minD}
          maxDistance={preset.maxD + (exploring ? 2 : 0)}
          enableZoom={exploring}
        />
      )}
    </>
  );
}

/** Applies the eased spin to the Earth group (Earth reads `spin` as a prop at mount only). */
function SpinDriver({ spin, earthRef }: { spin: MutableRefObject<number>; earthRef: React.RefObject<EarthHandle | null> }) {
  useFrame((_, delta) => {
    const g = earthRef.current?.earth;
    if (g) g.rotation.y += spin.current * Math.min(delta, 0.1);
  });
  return null;
}

/* ── Explore HUD ───────────────────────────────────────────────────────── */

function ExploreHud({
  live,
  setLive,
  layers,
  setLayers,
  onClose,
  onZoom,
  onFocus,
  focusLabel,
}: {
  live: boolean;
  setLive: (v: boolean) => void;
  layers: { clouds: boolean; lights: boolean; activity: boolean };
  setLayers: (fn: (l: { clouds: boolean; lights: boolean; activity: boolean }) => { clouds: boolean; lights: boolean; activity: boolean }) => void;
  onClose: () => void;
  onZoom: (f: number) => void;
  onFocus: () => void;
  focusLabel: string;
}) {
  const [now, setNow] = useState(() => new Date());
  const [hint, setHint] = useState(true);
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000);
    const h = window.setTimeout(() => setHint(false), 4500);
    return () => {
      window.clearInterval(id);
      window.clearTimeout(h);
    };
  }, []);
  const sub = subsolarPoint(now);
  const time = now.toLocaleString("en-GB", { timeZone: "UTC", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" });

  const toggle = (key: keyof typeof layers) => setLayers((l) => ({ ...l, [key]: !l[key] }));

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.4 }} className="pointer-events-none absolute inset-0 z-10">
      <div className="pointer-events-auto absolute left-4 right-16 top-4 max-w-sm rounded-2xl border border-white/10 bg-black/35 p-4 backdrop-blur-xl sm:left-5 sm:right-auto sm:top-5">
        <p className="flex items-center gap-2 text-[0.8125rem] font-medium text-accent">
          <span className="relative flex size-1.5">
            <span className="absolute inline-flex size-full animate-ping rounded-full bg-accent opacity-70" />
            <span className="relative inline-flex size-1.5 rounded-full bg-accent" />
          </span>
          {live ? "Live sun" : "Presentation lighting"}
        </p>
        <p className="mt-2 font-display text-lg font-semibold tabular text-white">{time} UTC</p>
        <p className="mt-1 text-xs text-white/60">
          {live ? (
            <>
              Sun directly overhead at <span className="tabular text-white/85">{formatLatLon(sub)}</span>. The terminator and city lights are where they are right now.
            </>
          ) : (
            "Turn on Live sun to see day, night and city lights exactly as they are right now."
          )}
        </p>
      </div>

      <button
        onClick={onClose}
        className="pointer-events-auto absolute right-5 top-5 grid size-11 place-items-center rounded-full border border-white/15 bg-black/40 text-white backdrop-blur-xl transition-colors hover:bg-black/60"
        aria-label="Close explorer (Esc)"
      >
        <X className="size-5" />
      </button>

      {/* One bounded bottom stack: toggles wrap on phones instead of being
          clipped by the viewport edge, and the credits stay readable. */}
      <div className="pointer-events-none absolute inset-x-3 bottom-3 flex flex-col gap-2 sm:inset-x-5 sm:bottom-5">
        <div className="pointer-events-auto flex flex-wrap items-end justify-between gap-2">
          <div className="flex flex-wrap gap-2">
            <HudToggle on={live} onClick={() => setLive(!live)} icon={<Sun className="size-4" aria-hidden />} label="Live sun" />
            <HudToggle on={layers.clouds} onClick={() => toggle("clouds")} icon={<Cloud className="size-4" aria-hidden />} label="Clouds" />
            <HudToggle on={layers.lights} onClick={() => toggle("lights")} icon={<Lightbulb className="size-4" aria-hidden />} label="City lights" />
            <HudToggle on={layers.activity} onClick={() => toggle("activity")} icon={<Waves className="size-4" aria-hidden />} label="Activity" />
          </div>
          <div className="ml-auto flex items-center gap-2">
            <button onClick={onFocus} className="flex h-11 items-center gap-2 rounded-full border border-white/15 bg-black/40 px-4 text-sm font-medium text-white backdrop-blur-xl hover:bg-black/60">
              <Crosshair className="size-4" aria-hidden /> {focusLabel}
            </button>
            <div className="flex overflow-hidden rounded-full border border-white/15 bg-black/40 backdrop-blur-xl">
              <button onClick={() => onZoom(0.8)} className="grid size-11 place-items-center text-white hover:bg-white/10" aria-label="Zoom in">
                <Plus className="size-4" />
              </button>
              <button onClick={() => onZoom(1.25)} className="grid size-11 place-items-center border-l border-white/10 text-white hover:bg-white/10" aria-label="Zoom out">
                <Minus className="size-4" />
              </button>
            </div>
          </div>
        </div>
        <p className="text-center text-[0.5625rem] leading-tight text-white/35">
          Imagery: NASA Blue Marble NG and VIIRS Black Marble (streamed from NASA GIBS), NOAA-20/21 VIIRS clouds of 29 Nov 2026, NASA SVS Deep Star Maps 2020
        </p>
      </div>

      <AnimatePresence>
        {hint && (
          <motion.p
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            className="absolute bottom-28 left-1/2 hidden -translate-x-1/2 items-center gap-2 rounded-full border border-white/10 bg-black/40 px-4 py-2 text-xs text-white/75 backdrop-blur-xl sm:bottom-24 sm:flex"
          >
            <MousePointer2 className="size-3.5" aria-hidden /> Drag to spin, scroll to zoom in close, Esc to close
          </motion.p>
        )}
      </AnimatePresence>

    </motion.div>
  );
}

function HudToggle({ on, onClick, icon, label }: { on: boolean; onClick: () => void; icon: React.ReactNode; label: string }) {
  return (
    <button
      onClick={onClick}
      aria-pressed={on}
      className={cn(
        "flex h-11 items-center gap-2 rounded-full border px-4 text-sm font-medium backdrop-blur-xl transition-colors",
        on ? "border-accent/50 bg-accent/15 text-white" : "border-white/15 bg-black/40 text-white/60 hover:text-white",
      )}
    >
      {icon}
      {label}
    </button>
  );
}
