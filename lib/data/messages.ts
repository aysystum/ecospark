import "server-only";

import { connection } from "next/server";
import { getViewer } from "@/lib/data/viewer";
import { isDemoMode } from "@/lib/env";
import { asAttachmentType, type AttachmentType } from "@/lib/messages/attachments";
import { demoOtherProfile } from "@/lib/settings/demo-data";
import { getServerSupabase } from "@/lib/supabase/server";

/**
 * The inbox (§17). One loader over get_my_conversations(), which does the
 * unread counting, the block filtering and the pinned-first ordering inside
 * Postgres — the client only renders what the RPC already decided.
 *
 * The types below are the view models shared with the client components
 * (imported type-only, so "server-only" never reaches the browser bundle):
 * ConversationSummary feeds the rail, ChatMessage is one message_json() row
 * as message bubbles render it.
 */

const HOUR = 3_600_000;

export interface ConversationLastMessage {
  /** null = the message was deleted, or it carried only an attachment. */
  body: string | null;
  /** image | video | file | gif — lets the rail say "Photo" instead of "deleted". */
  attachmentType?: AttachmentType | null;
  createdAt: string;
  mine: boolean;
}

export interface ConversationSummary {
  id: string;
  kind: "dm" | "guild";
  /** 1:1 → the other person's display name; Grove → the Grove's name. */
  title: string;
  /** 1:1 only. */
  otherUsername: string | null;
  otherAvatar: string | null;
  unread: number;
  lastMessage: ConversationLastMessage | null;
  isRequest: boolean;
  pinned: boolean;
  muted: boolean;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  senderId: string;
  senderName: string;
  senderUsername: string | null;
  /** null = deleted; bubbles render a placeholder. */
  body: string | null;
  /** One attachment beside the words; null on text-only messages. */
  attachment: MessageAttachment | null;
  createdAt: string;
  editedAt: string | null;
  deleted: boolean;
  /** emoji → user ids, exactly as react_message() returns it. */
  reactions: Record<string, string[]>;
  replyTo: { id: string; senderName: string; body: string | null; attachmentType?: AttachmentType | null; deleted: boolean } | null;
  mine: boolean;
}

/** What one message carries besides its words (send_message's new columns). */
export interface MessageAttachment {
  /** Storage path (attachments/<uid>/…) or an https / /gifs/ sticker URL. */
  url: string;
  type: AttachmentType;
  name: string | null;
  /** Stored bytes; null for curated stickers. */
  size: number | null;
}

export interface ThreadMember {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  role: string;
  /** Hidden by get_thread() while a request is unanswered. */
  lastReadAt: string | null;
}

export interface MessagesData {
  mode: "live" | "demo";
  me: { id: string; username: string; displayName: string };
  conversations: ConversationSummary[];
}

/* ── Live: get_my_conversations() ─────────────────────────────────────────
 * Exact JSON shape of one row from 20261202001700_social_rpc.sql:
 * { id, kind, title, pinned, muted, is_request, last_read_at, member_count,
 *   unread, created_at, peer: {id, username, display_name, avatar_url, tier} | null,
 *   grove: {slug, name, crest} | null,
 *   last_message: {body (left 160, null when deleted), attachment_type,
 *                  sender_id, sender_name, created_at, deleted} | null }
 * Ordered pinned desc, then last activity desc; DMs with a block either way
 * are already filtered out.
 */
interface SocialPersonRow {
  id: string;
  username: string;
  display_name: string | null;
  avatar_url: string | null;
  tier: number;
}

interface ConversationRow {
  id: string;
  kind: string;
  title: string | null;
  pinned: boolean | null;
  muted: boolean | null;
  is_request: boolean | null;
  unread: number | string | null;
  peer: SocialPersonRow | null;
  grove: { slug: string; name: string } | null;
  last_message: {
    body: string | null;
    attachment_type: string | null;
    sender_id: string;
    sender_name: string | null;
    created_at: string;
    deleted: boolean | null;
  } | null;
}

/** Client components import asAttachmentType from lib/messages/attachments. */

function mapConversation(row: ConversationRow, meId: string): ConversationSummary {
  const isDm = row.kind !== "guild";
  const last = row.last_message;
  return {
    id: String(row.id),
    kind: isDm ? "dm" : "guild",
    title: isDm
      ? row.peer?.display_name || row.peer?.username || "Conversation"
      : row.grove?.name ?? row.title ?? "Grove",
    otherUsername: isDm ? (row.peer?.username ?? null) : null,
    otherAvatar: isDm ? (row.peer?.avatar_url ?? null) : null,
    unread: Number(row.unread ?? 0),
    lastMessage: last
      ? {
          body: last.deleted ? null : (last.body ?? null),
          attachmentType: last.deleted ? null : asAttachmentType(last.attachment_type),
          createdAt: String(last.created_at),
          mine: last.sender_id === meId,
        }
      : null,
    isRequest: Boolean(row.is_request),
    pinned: Boolean(row.pinned),
    muted: Boolean(row.muted),
  };
}

export async function getMessagesData(): Promise<MessagesData> {
  await connection();
  const viewer = await getViewer();
  const me = { id: viewer.id, username: viewer.username, displayName: viewer.displayName };

  if (isDemoMode) return demoMessages(me);

  const supabase = await getServerSupabase();
  if (!supabase) return { mode: "live", me, conversations: [] };
  const { data, error } = await supabase.rpc("get_my_conversations");
  if (error) return { mode: "live", me, conversations: [] };
  const rows = (data ?? []) as ConversationRow[];
  return { mode: "live", me, conversations: rows.map((r) => mapConversation(r, me.id)) };
}

/* ── Demo fixtures ─────────────────────────────────────────────────────────
 * Four plausible threads over the fixture identities from
 * DEMO_KNOWN_USERNAMES (mossy, greenling, solarpunk, riverkeeper): two read,
 * one unread, one message request. The rail previews and the demo threads
 * (built by demoThreadFor for loadThreadAction) come from the same seeds, so
 * the two surfaces never disagree.
 */
interface DemoSeed {
  username: string;
  pinned?: boolean;
  isRequest?: boolean;
  unread?: number;
  /** [body, hoursAgo, mine], oldest first. */
  thread: [string, number, boolean][];
}

const DEMO_SEEDS: DemoSeed[] = [
  {
    username: "mossy",
    pinned: true,
    thread: [
      ["Your balcony compost post finally convinced me — the bin went in this weekend.", 27, false],
      ["Browns and greens in roughly equal parts, and it stops smelling within the week. You've got this.", 26.4, true],
      ["First proper handful of black gold out of the bin today. The tomatoes never knew anything better.", 2, false],
    ],
  },
  {
    username: "greenling",
    thread: [
      ["Which heat pump guide did you mean in the Grove — the EU one or the Nairobi one?", 31, true],
      ["The EU one, but section three carries the Nairobi climate numbers too. Sending it tonight.", 30, false],
      ["Perfect, thank you. The weekly board closes tomorrow — see you at the top.", 27, true],
    ],
  },
  {
    username: "solarpunk",
    unread: 2,
    thread: [
      ["How is the balcony solar rig coming along?", 21, true],
      ["Slower than planned — two salvaged panels, one stubborn inverter. But it charges a phone now.", 0.9, false],
      ["Bringing it to the Grove meetup on Saturday if you want a look at the wiring.", 0.3, false],
    ],
  },
  {
    username: "riverkeeper",
    isRequest: true,
    unread: 1,
    thread: [
      [
        "Hi Riya — we met at the riverbank clean-up. We're piloting a community compost bin next month and your balcony setup is exactly the shape we want. Any interest in helping design it?",
        3,
        false,
      ],
    ],
  },
];

export const DEMO_CONVERSATION_PREFIX = "demo-conv-";

function demoMessages(me: MessagesData["me"]): MessagesData {
  const now = Date.now();
  const conversations: ConversationSummary[] = DEMO_SEEDS.map((seed) => {
    const p = demoOtherProfile(seed.username)?.profile(now);
    const [body, hoursAgo, mine] = seed.thread[seed.thread.length - 1];
    return {
      id: `${DEMO_CONVERSATION_PREFIX}${seed.username}`,
      kind: "dm",
      title: p?.displayName ?? seed.username,
      otherUsername: seed.username,
      otherAvatar: p?.avatarUrl ?? null,
      unread: seed.unread ?? 0,
      lastMessage: { body, attachmentType: null, createdAt: new Date(now - hoursAgo * HOUR).toISOString(), mine },
      isRequest: Boolean(seed.isRequest),
      pinned: Boolean(seed.pinned),
      muted: false,
    };
  });
  return { mode: "demo", me, conversations };
}

/** The demo thread behind one fixture conversation (used by loadThreadAction). */
export function demoThreadFor(
  conversationId: string,
  me: { id: string; displayName: string },
): ChatMessage[] {
  const seed = DEMO_SEEDS.find((s) => `${DEMO_CONVERSATION_PREFIX}${s.username}` === conversationId);
  if (!seed) return [];
  const now = Date.now();
  const fixture = demoOtherProfile(seed.username)?.profile(now);
  return seed.thread.map(([body, hoursAgo, mine], i) => {
    const reactions: Record<string, string[]> = i === 2 && seed.username === "mossy" ? { "👏": ["demo-user-greenling"] } : {};
    return {
      id: `${conversationId}-m${i}`,
      conversationId,
      senderId: mine ? me.id : `demo-user-${seed.username}`,
      senderName: mine ? me.displayName : (fixture?.displayName ?? seed.username),
      senderUsername: mine ? null : seed.username,
      body,
      attachment: null,
      createdAt: new Date(now - hoursAgo * HOUR).toISOString(),
      editedAt: null,
      deleted: false,
      reactions,
      replyTo: null,
      mine,
    };
  });
}
