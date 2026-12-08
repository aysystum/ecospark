/**
 * The ten green beats The Green Times rotates through (ported from V1's
 * newsService). Pure data — imported by both the API route (server-side
 * rotation) and NewsView (filter chips), so it must stay dependency-free.
 */

export interface EcoTopic {
  /** Stable id used in URLs (?topic=) and as the article's `topic` field. */
  id: string;
  /** The literal query sent to GNews. */
  query: string;
  /** Human label for the filter chip. */
  label: string;
}

export const ECO_TOPICS: readonly EcoTopic[] = [
  { id: "climate", query: "climate change", label: "Climate" },
  { id: "sustainability", query: "sustainability", label: "Sustainability" },
  { id: "renewables", query: "renewable energy", label: "Renewables" },
  { id: "protection", query: "environment protection", label: "Protection" },
  { id: "pollution", query: "pollution control", label: "Pollution" },
  { id: "recycling", query: "recycling waste", label: "Recycling" },
  { id: "solar", query: "solar energy", label: "Solar" },
  { id: "evs", query: "electric vehicles", label: "EVs" },
  { id: "wildlife", query: "wildlife conservation", label: "Wildlife" },
  { id: "water", query: "water conservation", label: "Water" },
];

export type TopicId = (typeof ECO_TOPICS)[number]["id"] | "all";

export function isTopicId(value: string): value is TopicId {
  return value === "all" || ECO_TOPICS.some((t) => t.id === value);
}

/** The query for a topic id, or the first topic's query as a safe default. */
export function topicQuery(id: TopicId): string {
  return ECO_TOPICS.find((t) => t.id === id)?.query ?? ECO_TOPICS[0].query;
}
