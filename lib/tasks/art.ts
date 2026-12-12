/**
 * Category artwork for the task-hero library (§1.5b). Each entry is a small
 * generative SVG (free license — authored for EcoSpark, no attribution owed),
 * rendered to JPEG at /library/<name>.jpg by scripts/build-task-art.mjs.
 * Kept as data so the client never ships the raw SVGs.
 */
export interface ArtSpec {
  name: string;
  category: string;
  label: string;
  sky: readonly [string, string];
  ground: readonly [string, string];
  glyph: "sun" | "wind" | "meter" | "rain" | "tap" | "river" | "bins" | "compost" | "wrench" | "bike" | "bus" | "plug" | "veg" | "meal" | "bed" | "tree" | "flower" | "park" | "people" | "shelf" | "tools" | "book" | "class" | "notes";
}

const C = {
  energy: { sky: ["#2b1f0e", "#4a3410"], ground: ["#6b4f16", "#8a6a1d"], accent: "#ffb547" },
  water: { sky: ["#0b1f2c", "#123a4d"], ground: ["#155a72", "#1d7fa0"], accent: "#5bc6e8" },
  waste: { sky: ["#14200f", "#20351a"], ground: ["#3c5b2c", "#4f7738"], accent: "#9fd97a" },
  transport: { sky: ["#101623", "#1b2740"], ground: ["#2c3d5e", "#3b5280"], accent: "#7ba7f0" },
  food: { sky: ["#231418", "#3a2027"], ground: ["#6e3040", "#8f4054"], accent: "#ef8ba3" },
  nature: { sky: ["#0d1f12", "#153322"], ground: ["#275c38", "#33794b"], accent: "#7ddf9a" },
  community: { sky: ["#1d1426", "#2f213c"], ground: ["#4a3560", "#5f4579"], accent: "#c39bef" },
  learning: { sky: ["#0f1c22", "#1a303a"], ground: ["#2d5563", "#3a6d7e"], accent: "#79c8dc" },
} as const;

export const TASK_ART: ArtSpec[] = [
  { name: "energy-solar", category: "energy", label: "Solar rooftop", sky: C.energy.sky, ground: C.energy.ground, glyph: "sun" },
  { name: "energy-wind", category: "energy", label: "Wind array", sky: C.energy.sky, ground: C.energy.ground, glyph: "wind" },
  { name: "energy-meter", category: "energy", label: "Home meter", sky: C.energy.sky, ground: C.energy.ground, glyph: "meter" },
  { name: "water-barrel", category: "water", label: "Rain barrel", sky: C.water.sky, ground: C.water.ground, glyph: "rain" },
  { name: "water-tap", category: "water", label: "Pipes and taps", sky: C.water.sky, ground: C.water.ground, glyph: "tap" },
  { name: "water-river", category: "water", label: "River bank", sky: C.water.sky, ground: C.water.ground, glyph: "river" },
  { name: "waste-bins", category: "waste", label: "Sorting bins", sky: C.waste.sky, ground: C.waste.ground, glyph: "bins" },
  { name: "waste-compost", category: "waste", label: "Compost heap", sky: C.waste.sky, ground: C.waste.ground, glyph: "compost" },
  { name: "waste-repair", category: "waste", label: "Repair bench", sky: C.waste.sky, ground: C.waste.ground, glyph: "wrench" },
  { name: "transport-bike", category: "transport", label: "City cycling", sky: C.transport.sky, ground: C.transport.ground, glyph: "bike" },
  { name: "transport-bus", category: "transport", label: "Bus stop", sky: C.transport.sky, ground: C.transport.ground, glyph: "bus" },
  { name: "transport-ev", category: "transport", label: "EV charging", sky: C.transport.sky, ground: C.transport.ground, glyph: "plug" },
  { name: "food-market", category: "food", label: "Market veg", sky: C.food.sky, ground: C.food.ground, glyph: "veg" },
  { name: "food-meal", category: "food", label: "Meal prep", sky: C.food.sky, ground: C.food.ground, glyph: "meal" },
  { name: "food-garden", category: "food", label: "Garden bed", sky: C.food.sky, ground: C.food.ground, glyph: "bed" },
  { name: "nature-tree", category: "nature", label: "Tree planting", sky: C.nature.sky, ground: C.nature.ground, glyph: "tree" },
  { name: "nature-flowers", category: "nature", label: "Wildflower strip", sky: C.nature.sky, ground: C.nature.ground, glyph: "flower" },
  { name: "nature-park", category: "nature", label: "Park cleanup", sky: C.nature.sky, ground: C.nature.ground, glyph: "park" },
  { name: "community-neighbours", category: "community", label: "Neighbours", sky: C.community.sky, ground: C.community.ground, glyph: "people" },
  { name: "community-shelf", category: "community", label: "Swap shelf", sky: C.community.sky, ground: C.community.ground, glyph: "shelf" },
  { name: "community-workshop", category: "community", label: "Workshop", sky: C.community.sky, ground: C.community.ground, glyph: "tools" },
  { name: "learning-reading", category: "learning", label: "Reading nook", sky: C.learning.sky, ground: C.learning.ground, glyph: "book" },
  { name: "learning-class", category: "learning", label: "Classroom", sky: C.learning.sky, ground: C.learning.ground, glyph: "class" },
  { name: "learning-notes", category: "learning", label: "Notes & plan", sky: C.learning.sky, ground: C.learning.ground, glyph: "notes" },
];
