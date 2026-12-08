import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import type { Metadata } from "next";
import { getPublicProfile, normaliseUsernameParam } from "@/lib/data/account";
import { getViewer } from "@/lib/data/viewer";
import { ProfileView } from "@/components/profile/ProfileView";
import { ProfileSkeleton } from "@/components/profile/ProfileSkeleton";

/** Per-request route: render on demand rather than blocking the prerender. */
export const instant = false;

export const metadata: Metadata = {
  title: "Profile",
  description: "Posts, impact, achievements and the story behind a grower.",
};

/**
 * A public profile (§16): full for everyone allowed to see it, a graceful
 * restricted card for private/followers-only, an honest 404 otherwise.
 * `/u/me` hands the viewer their own page.
 */
export default async function ProfilePage({ params }: { params: Promise<{ username: string }> }) {
  const { username: raw } = await params;
  const username = normaliseUsernameParam(raw);
  if (!username) notFound();
  if (username === "me") {
    const viewer = await getViewer();
    redirect(`/u/${viewer.username}`);
  }

  const result = await getPublicProfile(username);
  return (
    <Suspense fallback={<ProfileSkeleton />}>
      <ProfileView result={result} username={username} />
    </Suspense>
  );
}
