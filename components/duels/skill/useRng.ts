"use client";

import { useEffect, useRef } from "react";
import { mulberry32, seedFrom } from "./rng";

/**
 * A per-match seeded RNG. It is seeded in an effect — render stays pure, and
 * the first tick always happens after mount, which is the earliest any game
 * can use it (every game starts from a click).
 */
export function useRng(...parts: (string | number)[]) {
  const ref = useRef<() => number>(() => 0.5);
  const key = parts.join("|");
  useEffect(() => {
    ref.current = mulberry32(seedFrom(key, performance.now()));
  }, [key]);
  return ref;
}
