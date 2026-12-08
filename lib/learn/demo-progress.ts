import "server-only";

import { demoSlice, peekDemoSlice, readDemoSession, type DemoSession } from "@/lib/demo/session";
import { COURSES } from "@/lib/learn/catalogue";
import type { CourseProgress } from "@/lib/data/types";

/**
 * The demo visitor's Learn progress, stored in their shared demo session.
 * Starts consistent with the demo ledger: Climate, Clearly was completed
 * a week ago with a perfect quiz (150 + 37 Spark are already in the wallet
 * history), The Energy Switch is two lessons in, Water Wise one lesson in.
 */

export interface DemoCourseState {
  lessonsDone: number[]; // 1-based lesson indexes
  bestScore: number | null;
  completedAt: string | null;
  attempts: number;
  /** ISO time of the last activity, for "continue where you left off". */
  touchedAt: string;
}

export type DemoLearnState = Record<string, DemoCourseState>;

const KEY = "learn";
const DAY = 864e5;

export function initialLearnState(now: number): DemoLearnState {
  return {
    "climate-foundations": { lessonsDone: [1, 2, 3], bestScore: 100, completedAt: new Date(now - 7.1 * DAY).toISOString(), attempts: 1, touchedAt: new Date(now - 7.1 * DAY).toISOString() },
    "energy-switch": { lessonsDone: [1, 2], bestScore: null, completedAt: null, attempts: 0, touchedAt: new Date(now - 1.2 * DAY).toISOString() },
    "water-wise": { lessonsDone: [1], bestScore: null, completedAt: null, attempts: 0, touchedAt: new Date(now - 3.4 * DAY).toISOString() },
  };
}

export function readLearnState(s: DemoSession): DemoLearnState {
  return peekDemoSlice(s, KEY, () => initialLearnState(Date.now()));
}

export function learnStateFor(s: DemoSession): DemoLearnState {
  return demoSlice(s, KEY, () => initialLearnState(Date.now()));
}

/**
 * Dashboard course cards for the demo visitor, derived from their real Learn
 * state (so finishing a lesson in Learn updates the dashboard too): started
 * courses first, most recently touched, completed ones last with their full
 * ring filled.
 */
export async function demoCourseProgress(): Promise<CourseProgress[]> {
  const state = readLearnState(await readDemoSession());
  const bySlug = new Map(COURSES.map((c) => [c.slug, c]));
  const entries = Object.entries(state)
    .filter(([slug]) => bySlug.has(slug))
    .sort((a, b) => {
      const done = (a[1].completedAt ? 1 : 0) - (b[1].completedAt ? 1 : 0);
      return done !== 0 ? done : Date.parse(b[1].touchedAt) - Date.parse(a[1].touchedAt);
    });
  return entries.map(([slug, st]) => {
    const c = bySlug.get(slug)!;
    return {
      slug: c.slug,
      title: c.title,
      cover: c.cover,
      lessonsDone: Math.min(st.lessonsDone.length, c.lessons.length),
      lessonsTotal: c.lessons.length,
      reward: c.reward,
    };
  });
}
