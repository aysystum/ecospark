import { describe, expect, it } from "vitest";
import { QUIZ_KEYS } from "@/lib/learn/answer-keys";
import { COURSES, coursesByPath, coursesUnlockedBy, getCourse } from "@/lib/learn/catalogue";
import { COURSE_REWARD_BY_LEVEL } from "@/lib/economy/constants";

/**
 * The text of the intended correct option for every question. If someone
 * reorders options or edits a key, this catches a quiz that would mark the
 * right answer wrong.
 */
const CORRECT: Record<string, string[]> = {
  "climate-foundations": ["Cumulative emissions", "Electricity and heat", "Electrifying heat and transport", "About 1.2 °C", "Travel, food and home heating"],
  "energy-switch": ["Every second", "90%", "About 3×", "Batteries, hydro and flexible demand", "Each doubling of capacity cut prices by about a fifth"],
  "water-wise": ["Second-biggest energy use", "5,000 litres", "Shorter showers", "Heating the water", "Water is treated, pumped and often heated"],
  "waste-circularity": ["Reduce", "Fourth", "Keep using it longer", "Making it", "Reuse"],
  "food-systems": ["Under 10%", "About a third", "Lentils", "What it is and how it was produced", "The water, land and energy that grew it"],
  "biodiversity-now": ["Much of our food depends on them", "Native plants, water and wild corners", "It matters as much", "They shelter insects that birds feed their young", "About three-quarters"],
  "sustainable-living": ["Transport, home energy and food", "Oceans", "The big three", "A train instead of a weekly car commute", "They compound week after week"],
  "green-finance": ["A ceiling, and lets the price find the cheapest cuts", "Debt earmarked for climate projects", "Invested somewhere, and where matters", "Third-party verification and clear reporting", "The cap tightens over time"],
  "grid-futures": ["Batteries", "Shifting use to when supply is plentiful", "It hides fossil power in hours with no clean supply", "Storage and flexibility", "A portfolio matched to timescales"],
  "circular-cities": ["At design", "Over 90%", "Modular parts and standard screws", "Most tools sit idle almost all the time", "Return products to makers for reuse or recycling"],
  "regenerative-food": ["Cover crops", "Mixing trees with crops or grazing", "It's hard to measure and can be lost again", "Keeping its structure and life intact", "Sample over years and stay honest about permanence"],
  "climate-literacy-depth": ["Positive feedback", "Both feedback and greenhouse gas", "Every tonne adds to a cumulative total", "Abrupt and hard to reverse", "Independent lines agreeing"],
  "sustainable-habits": ["Reward", "Loss aversion and consistency", "To reward honesty", "Build identity first", "Visible and specific"],
  "home-energy-efficiency": ["Upsizing the heater", "Moving heat", "Three units", "They're 10–15% of the bill", "A candle or wet hand"],
  "urban-biodiversity": ["Form corridors in numbers", "Leaf litter and dead wood", "Confusing nocturnal insects and birds", "Stones or a ramp", "Removes the food web's base"],
};

describe("Learn catalogue", () => {
  it("has unique slugs and a key for every course", () => {
    const slugs = COURSES.map((c) => c.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    expect(Object.keys(QUIZ_KEYS).sort()).toEqual([...slugs].sort());
    expect(Object.keys(CORRECT).sort()).toEqual([...slugs].sort());
  });

  it.each(COURSES.map((c) => [c.slug, c] as const))("%s: every key points at the intended answer", (slug, course) => {
    const key = QUIZ_KEYS[slug];
    expect(course.quiz.questions).toHaveLength(5);
    expect(key).toHaveLength(course.quiz.questions.length);
    course.quiz.questions.forEach((q, i) => {
      expect(key[i]).toBeGreaterThanOrEqual(0);
      expect(key[i]).toBeLessThan(q.options.length);
      expect(q.options[key[i]]).toBe(CORRECT[slug][i]);
    });
  });

  it("pays the reward the spec sets for each level (§12)", () => {
    for (const c of COURSES) expect(c.reward).toBe(COURSE_REWARD_BY_LEVEL[c.level]);
  });

  it("lists lessons 1..n with positive durations that sum to the course length", () => {
    for (const c of COURSES) {
      expect(c.lessons.map((l) => l.index)).toEqual(c.lessons.map((_, i) => i + 1));
      expect(c.lessons.every((l) => l.minutes > 0)).toBe(true);
      expect(c.lessons.reduce((s, l) => s + l.minutes, 0)).toBe(c.minutes);
    }
  });

  it("has valid inline checks", () => {
    for (const c of COURSES)
      for (const l of c.lessons)
        if (l.check) {
          expect(l.check.answer).toBeGreaterThanOrEqual(0);
          expect(l.check.answer).toBeLessThan(l.check.options.length);
          expect(l.check.why.length).toBeGreaterThan(10);
        }
  });

  it("forms an acyclic prerequisite graph of real courses", () => {
    for (const c of COURSES) for (const p of c.prerequisites) expect(getCourse(p), `${c.slug} → ${p}`).toBeDefined();
    const seen = new Set<string>();
    const visiting = new Set<string>();
    const visit = (slug: string) => {
      if (seen.has(slug)) return;
      expect(visiting.has(slug), `cycle at ${slug}`).toBe(false);
      visiting.add(slug);
      for (const p of getCourse(slug)!.prerequisites) visit(p);
      visiting.delete(slug);
      seen.add(slug);
    };
    COURSES.forEach((c) => visit(c.slug));
  });

  it("groups by path in catalogue order and finds what a course unlocks", () => {
    const paths = coursesByPath();
    expect(paths[0].path).toBe("Climate Foundations");
    expect(paths.flatMap((p) => p.courses)).toHaveLength(COURSES.length);
    expect(coursesUnlockedBy("climate-foundations").map((c) => c.slug).sort()).toEqual(["climate-literacy-depth", "energy-switch", "green-finance"]);
  });
});
