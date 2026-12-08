import type { Metadata } from "next";
import { getCommunityData } from "@/lib/data/community";
import { CommunityView } from "@/components/community/CommunityView";

/** Member route: session-scoped, so render on demand. */
export const instant = false;

export const metadata: Metadata = {
  title: "Community",
  description: "A feed of real, verified action. Share what you did, cheer what others did.",
};

export default async function CommunityPage() {
  const data = await getCommunityData();
  return <CommunityView data={data} />;
}
