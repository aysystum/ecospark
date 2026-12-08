/**
 * Demo-mode data for the Tasks section: a week of verified history and a
 * browsable pool. Values come from the same difficulty table as live tasks.
 */
import { taskBasePoints } from "@/lib/economy/earning";
import type { ProofType, TaskCategory } from "@/lib/data/types";

export interface PoolTemplate {
  id: string;
  title: string;
  description: string;
  category: TaskCategory;
  difficulty: number;
  spark: number;
  co2Grams: number;
  proof: ProofType;
  proofHint: string;
  origin: "curated" | "ai" | "community";
  timesCompleted: number;
}

export interface CompletedTask {
  id: string;
  title: string;
  category: TaskCategory;
  spark: number;
  co2Grams: number;
  proof: ProofType;
  verifiedAt: string;
  confidence: number | null;
}

function tpl(
  id: string,
  title: string,
  description: string,
  category: TaskCategory,
  difficulty: number,
  co2Grams: number,
  proof: ProofType,
  proofHint: string,
  origin: PoolTemplate["origin"] = "curated",
  timesCompleted = 0,
): PoolTemplate {
  return { id, title, description, category, difficulty, spark: taskBasePoints(difficulty), co2Grams, proof, proofHint, origin, timesCompleted };
}

export const DEMO_POOL: PoolTemplate[] = [
  tpl("p1", "Line-dry a full load of laundry", "Skip the dryer for one load. Photo of it on the line or rack.", "energy", 2, 1_800, "photo", "Clothes on a line or rack", "curated", 18_420),
  tpl("p2", "Lower your thermostat by 1°C for a day", "Heating or cooling — one degree closer to outside.", "energy", 1, 600, "checkbox", "Self-declared", "curated", 31_002),
  tpl("p3", "Switch one bulb to LED", "Replace any incandescent or halogen bulb you still have.", "energy", 2, 2_400, "photo", "The new bulb, installed", "curated", 9_811),
  tpl("p4", "Collect shower warm-up water for plants", "Bucket under the tap while it heats up; use it on plants.", "water", 1, 40, "photo", "The bucket in use", "ai", 4_120),
  tpl("p5", "Run the dishwasher only when full", "One full cycle instead of two half ones.", "water", 1, 300, "checkbox", "Self-declared", "curated", 22_870),
  tpl("p6", "Fix a running toilet", "Replace the flapper or adjust the float. Before/after photo.", "water", 4, 1_200, "photo", "The repaired cistern", "curated", 2_310),
  tpl("p7", "Start or feed a compost bin", "Add a day's kitchen scraps to compost instead of the bin.", "waste", 2, 500, "photo", "Scraps going into compost", "curated", 12_045),
  tpl("p8", "Refuse single-use plastic for a day", "Bags, cups, cutlery, straws — none.", "waste", 3, 250, "checkbox", "Self-declared", "curated", 15_673),
  tpl("p9", "Repair something instead of replacing it", "Sew, glue, patch, re-solder. Show the fix.", "waste", 4, 3_000, "photo", "The repaired item", "community", 1_904),
  tpl("p10", "Walk a 20-minute errand", "Keep the timer running while you walk.", "transport", 2, 1_300, "timer", "20-minute foreground timer", "curated", 27_380),
  tpl("p11", "Take public transport instead of a ride", "Bus, metro, tram or train for one trip.", "transport", 2, 1_700, "receipt", "Ticket or app receipt", "curated", 11_298),
  tpl("p12", "Plan a meat-free day", "Breakfast, lunch and dinner — no meat or fish.", "food", 3, 3_600, "checkbox", "Self-declared", "curated", 19_557),
  tpl("p13", "Buy one seasonal, local item", "Market or shop — something grown within 100 km.", "food", 2, 400, "receipt", "Receipt showing the item", "ai", 6_734),
  tpl("p14", "Plant something", "Seed, cutting, sapling — any living plant in soil.", "nature", 3, 800, "photo", "You and the plant", "curated", 8_406),
  tpl("p15", "Build a bee or bug hotel", "Hollow stems, drilled wood, a sheltered spot.", "nature", 4, 200, "photo", "The finished hotel", "community", 1_112),
  tpl("p16", "Join a local clean-up", "Park, beach, street or river — any organised clean-up.", "community", 5, 1_500, "geo", "Check in at the site", "curated", 3_008),
  tpl("p17", "Teach someone one climate fact", "Share something you learned on EcoSpark.", "community", 1, 0, "checkbox", "Self-declared", "ai", 14_220),
  tpl("p18", "Quiz: what's in your electricity mix?", "Five questions on how your grid is powered.", "learning", 2, 0, "quiz", "Pass 4 of 5", "curated", 20_981),
];

export function demoCompleted(): CompletedTask[] {
  const now = Date.now();
  const day = 864e5;
  const rows: [string, TaskCategory, number, number, ProofType, number, number | null][] = [
    ["Cook a fully plant-based dinner", "food", 30, 1_400, "photo", 0.15, 0.94],
    ["Lower your thermostat by 1°C for a day", "energy", 10, 600, "checkbox", 1.1, null],
    ["Walk a 20-minute errand", "transport", 30, 1_300, "timer", 1.3, null],
    ["Collect shower warm-up water for plants", "water", 10, 40, "photo", 1.5, 0.91],
    ["Swap one car trip for a bike or walk", "transport", 90, 2_100, "photo", 2.2, 0.97],
    ["Quiz: what's in your electricity mix?", "learning", 30, 0, "quiz", 2.4, null],
    ["Start or feed a compost bin", "waste", 30, 500, "photo", 3.3, 0.88],
    ["Plant something", "nature", 60, 800, "photo", 4.1, 0.96],
    ["Refuse single-use plastic for a day", "waste", 60, 250, "checkbox", 5.2, null],
  ];
  return rows.map(([title, category, spark, co2Grams, proof, ago, confidence], i) => ({
    id: `c${i}`,
    title,
    category,
    spark,
    co2Grams,
    proof,
    verifiedAt: new Date(now - ago * day).toISOString(),
    confidence,
  }));
}
