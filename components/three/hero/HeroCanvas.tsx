"use client";

import dynamic from "next/dynamic";
import { useEffect, useState, type RefObject } from "react";
import { cn } from "@/lib/cn";
import { initialTier, prefersReducedMotion, probeCapabilities, type QualityTier } from "@/lib/three/quality";

const RootHero = dynamic(() => import("./RootHero"), { ssr: false });

/**
 * Progressive enhancement for the landing hero (§9.3): the page is complete
 * and beautiful without WebGL. The 3D bundle is fetched only after first
 * paint, on idle, and the canvas fades in over the CSS poster once its first
 * frame is on screen.
 */
export function HeroCanvas({ eventSource, className }: { eventSource: RefObject<HTMLElement | null>; className?: string }) {
  const [mount, setMount] = useState<{ tier: QualityTier; reduced: boolean } | null>(null);
  const [ready, setReady] = useState(false);
  const [inView, setInView] = useState(true);

  // Stop the render loop entirely once the hero is scrolled away.
  useEffect(() => {
    const el = eventSource.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setInView(e.isIntersecting), { rootMargin: "80px" });
    io.observe(el);
    return () => io.disconnect();
  }, [eventSource]);

  useEffect(() => {
    if (!probeCapabilities().webgl) return;
    const start = () => setMount({ tier: initialTier(), reduced: prefersReducedMotion() });
    const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number };
    if (w.requestIdleCallback) {
      const id = w.requestIdleCallback(start, { timeout: 1200 });
      return () => (window as Window & { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback?.(id);
    }
    const id = window.setTimeout(start, 250);
    return () => window.clearTimeout(id);
  }, []);

  return (
    <div className={cn("pointer-events-none absolute inset-0", className)} aria-hidden>
      {/* The poster fades out over a slightly longer window than the canvas
          fades in, so the two are never both half-transparent: a symmetric
          cross-fade dips in the middle and reads as a flicker at load. */}
      <HeroPoster className={cn("transition-opacity duration-[900ms] ease-[var(--ease-out-expo)]", ready && "opacity-0")} />
      {mount && (
        <div className={cn("absolute inset-0 opacity-0 transition-opacity duration-[1200ms] ease-[var(--ease-out-expo)]", ready && "opacity-100")}>
          <RootHero tier={mount.tier} reducedMotion={mount.reduced} onReady={() => setReady(true)} eventSource={eventSource.current} paused={!inView} />
        </div>
      )}
    </div>
  );
}

/** Static render of the same composition — used before WebGL, without it, and for reduced data. */
export function HeroPoster({ className }: { className?: string }) {
  return (
    <div className={cn("absolute inset-0 overflow-hidden", className)}>
      <div
        className="absolute left-1/2 top-[62%] aspect-square w-[min(88vw,640px)] -translate-x-1/2 -translate-y-1/2 rounded-full md:left-[68%] md:top-1/2 md:w-[min(52vw,720px)]"
        style={{
          background:
            "radial-gradient(circle at 38% 30%, rgb(255 255 255 / 0.10), transparent 22%)," +
            "radial-gradient(circle at 50% 50%, #04140f 0%, #03110c 52%, #021009 64%, transparent 71%)," +
            "radial-gradient(circle at 50% 50%, transparent 62%, color-mix(in oklab, var(--accent) 40%, transparent) 69%, transparent 72%)",
          boxShadow: "0 0 160px -20px var(--accent-glow), inset 0 0 120px rgb(0 0 0 / 0.8)",
        }}
      />
      <svg className="absolute inset-0 h-full w-full opacity-60" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice">
        <defs>
          <linearGradient id="root-g" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="var(--accent)" stopOpacity="0" />
            <stop offset="0.6" stopColor="var(--accent)" stopOpacity="0.55" />
            <stop offset="1" stopColor="var(--accent-2)" stopOpacity="0.15" />
          </linearGradient>
        </defs>
        <g fill="none" stroke="url(#root-g)" strokeLinecap="round">
          <path d="M1180 -20C1150 160 980 250 1010 420s170 210 120 380" strokeWidth="3" />
          <path d="M1380 -10c-40 150-160 230-180 330s60 200 10 300" strokeWidth="2.2" />
          <path d="M1010 420c-60 40-120 30-170 90" strokeWidth="1.4" />
          <path d="M1530 120c-120 60-210 150-230 260s40 180-30 280" strokeWidth="1.8" />
          <path d="M920 -30c40 120 10 220 60 300" strokeWidth="1.2" />
        </g>
      </svg>
    </div>
  );
}
