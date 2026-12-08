"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { probeCapabilities } from "@/lib/three/quality";
import { cn } from "@/lib/cn";
import type { GlobeProps } from "./Globe";
import { GlobePoster } from "./Poster";

export { GlobePoster };

const Globe = dynamic(() => import("./Globe"), { ssr: false, loading: () => <GlobePoster /> });

/**
 * What pages import. Mounts the WebGL globe only once it nears the viewport;
 * until then — and forever on devices without WebGL — it shows a still of
 * the same planet, ray-traced offline from the same NASA textures, so the
 * loading state is intentional rather than empty (§24.3).
 */
export function GlobeLazy(props: GlobeProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  // Hydration-safe: the server assumes WebGL; the client reads the cached probe.
  const webgl = useSyncExternalStore(noopSubscribe, hasWebgl, () => true);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => e.isIntersecting && setNear(true), { rootMargin: "300px" });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  return (
    <div ref={ref} className={cn("relative h-full w-full", props.className)}>
      {near && webgl ? <Globe {...props} className="h-full w-full" /> : <GlobePoster variant={props.variant} />}
    </div>
  );
}

let webglCache: boolean | null = null;
function hasWebgl() {
  webglCache ??= probeCapabilities().webgl;
  return webglCache;
}
const noopSubscribe = () => () => {};
