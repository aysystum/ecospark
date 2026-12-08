"use client";

import type { ZxcvbnFactory } from "@zxcvbn-ts/core";

/**
 * zxcvbn-ts strength estimate (§10.1), lazily loaded on first keystroke so
 * the ~800KB dictionaries never touch the initial bundle.
 */
let factory: Promise<ZxcvbnFactory> | null = null;

function load(): Promise<ZxcvbnFactory> {
  factory ??= Promise.all([
    import("@zxcvbn-ts/core"),
    import("@zxcvbn-ts/language-common"),
    import("@zxcvbn-ts/language-en"),
  ]).then(
    ([core, common, en]) =>
      new core.ZxcvbnFactory({
        translations: en.translations,
        graphs: common.adjacencyGraphs,
        dictionary: { ...common.dictionary, ...en.dictionary },
      }),
  );
  return factory;
}

export interface Strength {
  score: 0 | 1 | 2 | 3 | 4;
  warning: string | null;
  suggestion: string | null;
  crackTime: string;
}

export async function estimateStrength(password: string, userInputs: string[] = []): Promise<Strength> {
  const z = await load();
  const r = z.check(password, [...userInputs, "ecospark", "spark", "eco"]);
  return {
    score: r.score as Strength["score"],
    warning: r.feedback.warning || null,
    suggestion: r.feedback.suggestions[0] ?? null,
    crackTime: r.crackTimes.offlineSlowHashingXPerSecond.display,
  };
}

export const STRENGTH_LABELS = ["Too guessable", "Weak", "Fair", "Strong", "Excellent"] as const;
