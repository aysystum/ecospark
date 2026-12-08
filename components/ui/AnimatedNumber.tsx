"use client";

import { animate, motion, useMotionValue, useReducedMotion, useTransform } from "motion/react";
import { useEffect } from "react";
import { formatSpark } from "@/lib/economy/format";
import { cn } from "@/lib/cn";

/**
 * A number that rolls between values instead of snapping (§15). Tabular
 * figures so digits never jitter. The visually-hidden twin carries the
 * settled value for screen readers.
 */
export function AnimatedNumber({
  value,
  className,
  format = formatSpark,
  duration = 1.1,
}: {
  value: number;
  className?: string;
  format?: (n: number) => string;
  duration?: number;
}) {
  const reduce = useReducedMotion();
  const mv = useMotionValue(value);
  const text = useTransform(mv, (v) => format(Math.round(v)));

  useEffect(() => {
    if (reduce) {
      mv.set(value);
      return;
    }
    const controls = animate(mv, value, { duration, ease: [0.16, 1, 0.3, 1] });
    return () => controls.stop();
  }, [value, reduce, duration, mv]);

  return (
    <span className={cn("tabular", className)}>
      <motion.span aria-hidden>{text}</motion.span>
      <span className="sr-only">{format(value)}</span>
    </span>
  );
}
