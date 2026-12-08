import type { Metadata } from "next";
import { NewsView } from "@/components/news/NewsView";

/** Member route: session-scoped, so render on demand. */
export const instant = false;

export const metadata: Metadata = {
  title: "News",
  description: "The Green Times — real climate and environment stories from publishers around the world, rotating through ten green beats.",
};

export default function NewsPage() {
  return <NewsView />;
}
