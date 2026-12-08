"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { rateLimit } from "@/lib/auth/guards";
import { DEMO_VIEWER } from "@/lib/demo/fixtures";
import { isDemoMode } from "@/lib/env";
import { demoThreadFor, type ChatMessage, type ThreadMember } from "@/lib/data/messages";
import { DEMO_KNOWN_USERNAMES, demoOtherProfile } from "@/lib/settings/demo-data";
import { readDemoAccount } from "@/lib/settings/demo-store";
import { friendlyError } from "@/lib/settings/errors";
import { getServerSupabase } from "@/lib/supabase/server";

/**
 * Messages (§17). Every write goes through the SECURITY DEFINER RPCs in
 * 20261202001700_social_rpc.sql, which enforce the block rule both ways, the
 * message-request gate, the three-message limit on unanswered requests and
 * the tier-scaled rate limits. These wrappers add zod validation, a coarse
 * client-side limiter, and plain-language refusals.
 *
 * Demo mode is honest: reads render fixtures, writes say the backend isn't
 * connected — except mark-read, which is a local UI concern and no-ops.
 */

const DEMO_CLOSED = "Messages land when a backend is connected.";

const uuidSchema = z.string().uuid();
const bodySchema = z.string().trim().min(1).max(4000);
/** Exactly the set react_message() accepts. */
const reactionSchema = z.enum(["🌱", "💚", "👏", "😂", "😮", "🔥"]);

/* ── Error mapping ─────────────────────────────────────────────────────────
 * The RPCs raise short machine codes; the rail and composer show sentences.
 */
const MESSAGE_ERRORS: [RegExp, string][] = [
  [/blocked/, "You can't message this person, and they can't message you. Either side can lift this from the other's profile."],
  [/request_pending/, "They haven't accepted your chat request yet — your first messages reach them once they do."],
  [/conversation_not_found|conversation_closed/, "This conversation is no longer available."],
  [/message_not_editable/, "Messages can be edited for 24 hours after they're sent."],
  [/message_not_found/, "That message is already gone."],
  [/request_not_found/, "That request has already been handled."],
  [/message_too_long/, "Messages are limited to 4,000 characters."],
  [/message_empty|invalid_characters/, "That message can't be sent as written — check it for stray characters."],
  [/cannot_message_self/, "You can't start a chat with yourself."],
  [/profile_not_found/, "That profile couldn't be found."],
  [/account_restricted/, "Your account is restricted right now. You can reach support from Settings."],
  [/invalid_reaction/, "That reaction isn't available."],
  [/reply_not_found/, "The message you replied to is gone. Try sending it without the reply."],
];

function messageError(raw: string | null | undefined, fallback = "That didn't send. Try again in a moment."): string {
  if (raw) {
    for (const [re, text] of MESSAGE_ERRORS) if (re.test(raw)) return text;
  }
  return friendlyError(raw, {}, fallback);
}

/* ── Auth + RPC plumbing ─────────────────────────────────────────────────── */

async function requireAuth(): Promise<{ id: string; supabase: NonNullable<Awaited<ReturnType<typeof getServerSupabase>>> } | null> {
  const supabase = await getServerSupabase();
  const { data: auth } = (await supabase?.auth.getUser()) ?? { data: { user: null } };
  if (!supabase || !auth.user) return null;
  return { id: auth.user.id, supabase };
}

/** One message_json() row as the SQL builds it (message_json in 1700). */
interface MessageJsonRow {
  id: string;
  conversation_id: string;
  sender: { id: string; username: string; display_name: string | null; avatar_url: string | null } | null;
  body: string | null;
  created_at: string;
  edited_at: string | null;
  deleted_at: string | null;
  reactions: Record<string, string[]> | null;
  reply_to: { id: string; sender_name: string | null; body: string | null; deleted: boolean | null } | null;
}

function mapMessageJson(m: MessageJsonRow | null, meId: string): ChatMessage | null {
  if (!m || !m.id) return null;
  const deleted = Boolean(m.deleted_at);
  return {
    id: String(m.id),
    conversationId: String(m.conversation_id ?? ""),
    senderId: m.sender?.id ?? "",
    senderName: m.sender?.display_name || m.sender?.username || "Someone",
    senderUsername: m.sender?.username ?? null,
    body: deleted ? null : (m.body ?? null),
    createdAt: String(m.created_at),
    editedAt: m.edited_at ? String(m.edited_at) : null,
    deleted,
    reactions: m.reactions ?? {},
    replyTo: m.reply_to
      ? {
          id: String(m.reply_to.id),
          senderName: m.reply_to.sender_name ?? "Someone",
          body: m.reply_to.deleted ? null : (m.reply_to.body ?? null),
          deleted: Boolean(m.reply_to.deleted),
        }
      : null,
    mine: m.sender?.id === meId,
  };
}

interface ThreadMemberRow {
  id: string;
  username: string;
  display_name: string | null;
  avatar_url: string | null;
  role: string | null;
  last_read_at: string | null;
}

function mapMember(r: ThreadMemberRow): ThreadMember {
  return {
    id: String(r.id),
    username: String(r.username ?? ""),
    displayName: r.display_name || r.username || "A grower",
    avatarUrl: r.avatar_url ?? null,
    role: String(r.role ?? "member"),
    lastReadAt: r.last_read_at ? String(r.last_read_at) : null,
  };
}

/* ── Actions ─────────────────────────────────────────────────────────────── */

export type SimpleResult = { ok: true } | { ok: false; error: string };

export type StartConversationResult = { ok: true; conversationId: string } | { ok: false; error: string };

/** `usernameOrId` accepts a profile username or a profile uuid. */
export async function startConversationAction(usernameOrId: string): Promise<StartConversationResult> {
  const parsed = z.string().trim().min(1).max(64).safeParse(usernameOrId);
  if (!parsed.success) return { ok: false, error: "Pick a person to message." };

  if (isDemoMode) return { ok: false, error: DEMO_CLOSED };

  const ctx = await requireAuth();
  if (!ctx) return { ok: false, error: messageError("not_authenticated") };
  if (!rateLimit(`dm-start:${ctx.id}`, 12, 3_600_000).ok) return { ok: false, error: messageError("rate_limited") };

  let target = parsed.data;
  if (!uuidSchema.safeParse(target).success) {
    const { data } = await ctx.supabase.from("profiles").select("id").eq("username", target.toLowerCase()).maybeSingle();
    if (!data) return { ok: false, error: "That profile couldn't be found." };
    target = String((data as { id: string }).id);
  }

  const { data: conversationId, error } = await ctx.supabase.rpc("start_conversation", { p_user: target });
  if (error) return { ok: false, error: messageError(error.message) };
  revalidatePath("/messages");
  return { ok: true, conversationId: String(conversationId) };
}

export type SendResult = { ok: true; message: ChatMessage } | { ok: false; error: string; blocked?: boolean };

export async function sendMessageAction(conversationId: string, body: string, replyTo?: string | null): Promise<SendResult> {
  const parsed = z
    .object({ conversationId: uuidSchema, body: bodySchema, replyTo: uuidSchema.nullable().optional() })
    .safeParse({ conversationId, body, replyTo });
  if (!parsed.success) {
    const tooLong = parsed.error.issues.some((i) => i.message.includes("4000") || /too_long/i.test(String(i.code)));
    return { ok: false, error: tooLong ? "Messages are limited to 4,000 characters." : "Write something first." };
  }

  if (isDemoMode) return { ok: false, error: DEMO_CLOSED };

  const ctx = await requireAuth();
  if (!ctx) return { ok: false, error: messageError("not_authenticated") };
  if (!rateLimit(`msg-send:${ctx.id}`, 40, 60_000).ok) return { ok: false, error: messageError("rate_limited") };

  const { data, error } = await ctx.supabase.rpc("send_message", {
    p_conversation: parsed.data.conversationId,
    p_body: parsed.data.body,
    p_reply_to: parsed.data.replyTo ?? null,
  });
  if (error) return { ok: false, error: messageError(error.message), blocked: /blocked|request_pending/.test(error.message) };
  const message = mapMessageJson((data ?? null) as MessageJsonRow | null, ctx.id);
  if (!message) return { ok: false, error: messageError("conversation_not_found") };
  revalidatePath("/messages");
  return { ok: true, message };
}

export type ReactResult = { ok: true; reactions: Record<string, string[]> } | { ok: false; error: string };

export async function editMessageAction(messageId: string, body: string): Promise<SendResult> {
  const parsed = z.object({ messageId: uuidSchema, body: bodySchema }).safeParse({ messageId, body });
  if (!parsed.success) {
    const tooLong = parsed.error.issues.some((i) => i.message.includes("4000") || /too_long/i.test(String(i.code)));
    return { ok: false, error: tooLong ? "Messages are limited to 4,000 characters." : "Write something first." };
  }

  if (isDemoMode) return { ok: false, error: DEMO_CLOSED };

  const ctx = await requireAuth();
  if (!ctx) return { ok: false, error: messageError("not_authenticated") };
  if (!rateLimit(`msg-edit:${ctx.id}`, 30, 60_000).ok) return { ok: false, error: messageError("rate_limited") };

  const { data, error } = await ctx.supabase.rpc("edit_message", { p_message: parsed.data.messageId, p_body: parsed.data.body });
  if (error) return { ok: false, error: messageError(error.message) };
  const message = mapMessageJson((data ?? null) as MessageJsonRow | null, ctx.id);
  if (!message) return { ok: false, error: messageError("message_not_found") };
  revalidatePath("/messages");
  return { ok: true, message };
}

export async function deleteMessageAction(messageId: string): Promise<SimpleResult> {
  if (!uuidSchema.safeParse(messageId).success) return { ok: false, error: messageError("message_not_found") };

  if (isDemoMode) return { ok: false, error: DEMO_CLOSED };

  const ctx = await requireAuth();
  if (!ctx) return { ok: false, error: messageError("not_authenticated") };
  if (!rateLimit(`msg-delete:${ctx.id}`, 30, 60_000).ok) return { ok: false, error: messageError("rate_limited") };

  const { error } = await ctx.supabase.rpc("delete_message", { p_message: messageId });
  if (error) return { ok: false, error: messageError(error.message) };
  revalidatePath("/messages");
  return { ok: true };
}

export async function reactMessageAction(messageId: string, reaction: string): Promise<ReactResult> {
  const parsed = z.object({ messageId: uuidSchema, reaction: reactionSchema }).safeParse({ messageId, reaction });
  if (!parsed.success) return { ok: false, error: messageError("invalid_reaction") };

  if (isDemoMode) return { ok: false, error: DEMO_CLOSED };

  const ctx = await requireAuth();
  if (!ctx) return { ok: false, error: messageError("not_authenticated") };
  if (!rateLimit(`msg-react:${ctx.id}`, 60, 60_000).ok) return { ok: false, error: messageError("rate_limited") };

  const { data, error } = await ctx.supabase.rpc("react_message", { p_message: parsed.data.messageId, p_emoji: parsed.data.reaction });
  if (error) return { ok: false, error: messageError(error.message) };
  return { ok: true, reactions: (data ?? {}) as Record<string, string[]> };
}

export async function respondRequestAction(conversationId: string, accept: boolean): Promise<SimpleResult> {
  if (!uuidSchema.safeParse(conversationId).success) return { ok: false, error: messageError("request_not_found") };

  if (isDemoMode) return { ok: false, error: DEMO_CLOSED };

  const ctx = await requireAuth();
  if (!ctx) return { ok: false, error: messageError("not_authenticated") };
  if (!rateLimit(`msg-request:${ctx.id}`, 30, 60_000).ok) return { ok: false, error: messageError("rate_limited") };

  const { error } = await ctx.supabase.rpc("respond_message_request", { p_conversation: conversationId, p_accept: accept });
  if (error) return { ok: false, error: messageError(error.message) };
  revalidatePath("/messages");
  return { ok: true };
}

/** Server-stamped read receipt. A local UI concern in demo mode, so it no-ops ok. */
export async function markReadAction(conversationId: string): Promise<SimpleResult> {
  if (isDemoMode) return { ok: true };
  if (!uuidSchema.safeParse(conversationId).success) return { ok: false, error: messageError("conversation_not_found") };

  const ctx = await requireAuth();
  if (!ctx) return { ok: false, error: messageError("not_authenticated") };

  const { error } = await ctx.supabase.rpc("mark_conversation_read", { p_conversation: conversationId });
  if (error) return { ok: false, error: messageError(error.message) };
  return { ok: true };
}

/* ── Reads for the client ─────────────────────────────────────────────────── */

export interface PersonResult {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  tier: number;
}

export type SearchPeopleResult = { ok: true; people: PersonResult[] } | { ok: false; error: string };

/** "New chat" search: profiles by username or display name, minus me and minus anyone I've blocked. */
export async function searchPeopleAction(query: string): Promise<SearchPeopleResult> {
  const q = query.trim().toLowerCase().slice(0, 40);
  if (q.length < 1) return { ok: true, people: [] };

  if (isDemoMode) {
    const now = Date.now();
    const people = DEMO_KNOWN_USERNAMES.filter((u) => {
      const name = demoOtherProfile(u)?.profile(now).displayName ?? "";
      return u.includes(q) || name.toLowerCase().includes(q);
    })
      .slice(0, 8)
      .map((u) => {
        const p = demoOtherProfile(u)?.profile(now);
        return {
          id: `demo-user-${u}`,
          username: u,
          displayName: p?.displayName ?? u,
          avatarUrl: p?.avatarUrl ?? null,
          tier: typeof p?.tier === "number" ? p.tier : 0,
        };
      });
    return { ok: true, people };
  }

  const ctx = await requireAuth();
  if (!ctx) return { ok: false, error: messageError("not_authenticated") };
  if (!rateLimit(`people-search:${ctx.id}`, 60, 60_000).ok) return { ok: false, error: messageError("rate_limited") };

  // Keep the ilike patterns free of PostgREST filter syntax.
  const safe = q.replace(/[^\p{L}\p{N}_ ]/gu, "");
  if (!safe) return { ok: true, people: [] };
  const { data: blocks } = await ctx.supabase.from("blocks").select("blocked_id").eq("blocker_id", ctx.id);
  const blockedIds = ((blocks ?? []) as { blocked_id: string }[]).map((b) => String(b.blocked_id));

  let qb = ctx.supabase
    .from("profiles")
    .select("id, username, display_name, avatar_url, tier")
    .neq("id", ctx.id)
    .or(`username.ilike.%${safe}%,display_name.ilike.%${safe}%`)
    .limit(8);
  if (blockedIds.length > 0) qb = qb.not("id", "in", `(${blockedIds.join(",")})`);
  const { data, error } = await qb;
  if (error) return { ok: false, error: "We couldn't search right now. Try again in a moment." };
  const people = ((data ?? []) as { id: string; username: string; display_name: string | null; avatar_url: string | null; tier: number }[]).map((p) => ({
    id: String(p.id),
    username: String(p.username),
    displayName: p.display_name || p.username,
    avatarUrl: p.avatar_url ?? null,
    tier: Number(p.tier ?? 0),
  }));
  return { ok: true, people };
}

export type ThreadResult =
  | { ok: true; messages: ChatMessage[]; hasMore: boolean; members: ThreadMember[] }
  | { ok: false; error: string };

/** A page of one thread, oldest first (get_thread, 60 at a time). */
export async function loadThreadAction(conversationId: string, before?: string | null): Promise<ThreadResult> {
  if (isDemoMode) {
    const acct = await readDemoAccount();
    const me = { id: DEMO_VIEWER.id, displayName: acct.profile.displayName || acct.username };
    return { ok: true, messages: demoThreadFor(conversationId, me), hasMore: false, members: [] };
  }

  if (!uuidSchema.safeParse(conversationId).success) return { ok: false, error: messageError("conversation_not_found") };

  const ctx = await requireAuth();
  if (!ctx) return { ok: false, error: messageError("not_authenticated") };
  if (!rateLimit(`thread:${ctx.id}`, 120, 60_000).ok) return { ok: false, error: messageError("rate_limited") };

  const { data, error } = await ctx.supabase.rpc("get_thread", {
    p_conversation: conversationId,
    p_before: before ?? null,
    p_limit: 60,
  });
  if (error) return { ok: false, error: messageError(error.message) };
  const thread = (data ?? null) as { messages: MessageJsonRow[] | null; has_more: boolean | null; members: ThreadMemberRow[] | null } | null;
  return {
    ok: true,
    messages: (thread?.messages ?? []).map((m) => mapMessageJson(m, ctx.id)).filter((m): m is ChatMessage => m !== null),
    hasMore: Boolean(thread?.has_more),
    members: (thread?.members ?? []).map(mapMember),
  };
}
