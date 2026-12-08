import { cn } from "@/lib/cn";
import type { GlobeProps } from "./Globe";

/**
 * The offline still of the planet — shown while the WebGL scene loads, while a
 * globe is still far down the page, and forever on devices without WebGL.
 *
 * It is deliberately *static*. It used to carry `es-poster`, an 8 s infinite
 * opacity/brightness pulse; on every page where the poster stayed up (landing
 * hero below the fold, slow WebGL init, no-WebGL clients) that read as the
 * Earth constantly flickering. A still of a still planet should not move.
 */
export function GlobePoster({ variant = "card" }: { variant?: GlobeProps["variant"] }) {
  return (
    <div className="absolute inset-0 overflow-hidden rounded-[inherit] bg-[#02040a]">
      <div
        aria-hidden
        className="absolute inset-0 bg-[radial-gradient(1px_1px_at_20%_30%,#fff8,transparent),radial-gradient(1px_1px_at_70%_20%,#fff6,transparent),radial-gradient(1px_1px_at_40%_80%,#fff5,transparent),radial-gradient(1.5px_1.5px_at_85%_65%,#fff9,transparent),radial-gradient(1px_1px_at_10%_75%,#fff5,transparent)]"
      />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/textures/earth/poster-1280.webp"
        alt=""
        aria-hidden
        draggable={false}
        className={cn(
          "absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 select-none",
          variant === "panel" ? "w-[150%] max-w-none translate-y-[-30%]" : "w-[min(92%,92vh)]",
        )}
      />
    </div>
  );
}
