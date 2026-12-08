import { Suspense } from "react";
import { connection } from "next/server";
import type { Metadata } from "next";
import { MessagesSkeleton } from "@/components/messages/MessagesSkeleton";
import { MessagesView } from "@/components/messages/MessagesView";
import { getMessagesData } from "@/lib/data/messages";

/** Per-request route: render on demand rather than blocking the prerender. */
export const instant = false;

export const metadata: Metadata = {
  title: "Messages",
  description: "Direct messages and Grove channels. Requests wait here until you let someone in.",
};

export default function MessagesPage() {
  return (
    <Suspense fallback={<MessagesSkeleton />}>
      <Messages />
    </Suspense>
  );
}

async function Messages() {
  await connection();
  const data = await getMessagesData();
  return <MessagesView initial={data} />;
}
