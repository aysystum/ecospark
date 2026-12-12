/**
 * The ten green beats The Green Times rotates through (ported from V1's
 * newsService). Pure data — imported by both the API route (server-side
 * rotation) and NewsView (filter chips), so it must stay dependency-free.
 */

export interface EcoTopic {
  /** Stable id used in URLs (?topic=) and as the article's `topic` field. */
  id: string;
  /** The literal query sent to GNews (fallback wire). */
  query: string;
  /** Human label for the filter chip. */
  label: string;
  /**
   * The native FreeNewsAPI topic this beat maps to. FreeNewsAPI has a fixed
   * topic taxonomy, so a beat like "EVs" reads from "automotive" and is then
   * narrowed by title keywords in the route.
   */
  native: string;
  /** Extra title terms that keep a broad native topic on-beat. */
  terms?: readonly string[];
}

export const ECO_TOPICS: readonly EcoTopic[] = [
  { id: "climate", query: "climate change", label: "Climate", native: "environment", terms: ["climate", "warming", "emissions", "carbon", "cop", "weather"] },
  { id: "sustainability", query: "sustainability", label: "Sustainability", native: "environment", terms: ["sustainab", "green", "net zero", "circular", "esg"] },
  { id: "renewables", query: "renewable energy", label: "Renewables", native: "energy", terms: ["renewable", "wind", "hydro", "geothermal", "clean energy", "grid"] },
  { id: "protection", query: "environment protection", label: "Protection", native: "environment", terms: ["protect", "conservation", "reserve", "policy", "ban", "law"] },
  { id: "pollution", query: "pollution control", label: "Pollution", native: "environment", terms: ["pollution", "smog", "plastic", "toxic", "air quality", "spill"] },
  { id: "recycling", query: "recycling waste", label: "Recycling", native: "environment", terms: ["recycl", "waste", "landfill", "compost", "circular"] },
  { id: "solar", query: "solar energy", label: "Solar", native: "energy", terms: ["solar", "photovoltaic", "pv ", "panel"] },
  { id: "evs", query: "electric vehicles", label: "EVs", native: "automotive", terms: ["electric", "ev ", "evs", "battery", "charging", "tesla"] },
  { id: "wildlife", query: "wildlife conservation", label: "Wildlife", native: "science", terms: ["wildlife", "species", "conservation", "extinct", "habitat", "animal"] },
  { id: "water", query: "water conservation", label: "Water", native: "environment", terms: ["water", "drought", "reservoir", "river", "flood", "aquifer"] },
];

export type TopicId = (typeof ECO_TOPICS)[number]["id"] | "all";

export function isTopicId(value: string): value is TopicId {
  return value === "all" || ECO_TOPICS.some((t) => t.id === value);
}

/** The query for a topic id, or the first topic's query as a safe default. */
export function topicQuery(id: TopicId): string {
  return ECO_TOPICS.find((t) => t.id === id)?.query ?? ECO_TOPICS[0].query;
}
