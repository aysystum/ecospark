"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Search, Users, X } from "lucide-react";
import { listFollowsAction, type FollowEntry } from "@/app/(app)/u/[username]/actions";
import { FollowButton } from "./FollowButton";

/**
 * The followers / following modal. Opens from a profile's count tiles; the
 * list loads from the server action, filters client-side as you type, and
 * every row links through to that person's profile.
 */
export function FollowListModal({
  username,
  displayName,
  initialKind,
  viewerIsSelf,
  onClose,
}: {
  username: string;
  displayName: string;
  initialKind: "followers" | "following";
  viewerIsSelf: boolean;
  onClose: () => void;
}) {
  const [kind, setKind] = useState<"followers" | "following">(initialKind);
  const [entries, setEntries] = useState<FollowEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => dialogRef.current?.showModal(), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const load = useCallback(async (k: "followers" | "following") => {
    const r = await listFollowsAction(username, k);
    if (r.ok) setEntries(r.entries);
    else setError(r.error);
  }, [username]);

  useEffect(() => {
    const id = requestAnimationFrame(() => void load(kind));
    return () => cancelAnimationFrame(id);
  }, [kind, load]);

  /** Switching lists clears the old one in the handler, so the effect only
   *  ever awaits — a synchronous set inside it would cascade a render. */
  function switchKind(next: "followers" | "following") {
    if (next === kind) return;
    setEntries(null);
    setError(null);
    setKind(next);
  }

  const filtered = (entries ?? []).filter(
    (e) => e.username.toLowerCase().includes(query.toLowerCase()) || e.displayName.toLowerCase().includes(query.toLowerCase()),
  );

  return (
    <dialog
      ref={dialogRef}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      aria-label={kind === "followers" ? `${displayName}'s followers` : `${displayName} follows`}
      className="m-auto w-[min(26rem,calc(100vw-2rem))] overflow-visible bg-transparent p-0 text-text-1 backdrop:bg-ink-0/80 backdrop:backdrop-blur-md open:animate-rise"
    >
      <div className="glass grain relative overflow-hidden rounded-3xl shadow-[var(--shadow-float)]">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="absolute right-4 top-4 z-10 grid size-8 place-items-center rounded-lg bg-ink-0/60 text-text-2 transition-colors hover:bg-white/[0.08] hover:text-text-1"
        >
          <X className="size-4" />
        </button>

        <div className="border-b border-line px-6 pb-4 pt-6">
          <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.16em] text-accent">
            <Users className="size-3.5" aria-hidden /> Community
          </p>
          <div className="mt-3 grid grid-cols-2 gap-1 rounded-xl border border-line bg-ink-2/70 p-1">
            {(["followers", "following"] as const).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => switchKind(k)}
                className={k === kind ? "rounded-lg bg-accent/15 py-2 text-sm font-semibold capitalize text-accent" : "rounded-lg py-2 text-sm font-semibold capitalize text-text-3 hover:text-text-2"}
              >
                {k}
              </button>
            ))}
          </div>
          <label className="mt-3 flex items-center gap-2 rounded-xl border border-line-strong bg-ink-1 px-3 focus-within:border-accent/50">
            <Search className="size-4 shrink-0 text-text-3" aria-hidden />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search people…"
              className="w-full bg-transparent py-2.5 text-sm text-text-1 outline-none placeholder:text-text-3"
            />
          </label>
        </div>

        <div className="max-h-[50vh] overflow-y-auto p-3">
          {entries === null && !error && (
            <ul className="space-y-2" aria-busy>
              {Array.from({ length: 5 }, (_, i) => (
                <li key={i} className="flex items-center gap-3 rounded-xl border border-line bg-ink-2/50 px-3 py-2.5">
                  <span className="size-9 animate-pulse rounded-full bg-ink-3" />
                  <span className="h-3 w-24 animate-pulse rounded bg-ink-3" />
                </li>
              ))}
            </ul>
          )}
          {error && <p className="px-3 py-8 text-center text-sm text-danger">{error}</p>}
          {entries !== null && filtered.length === 0 && (
            <p className="px-3 py-10 text-center text-sm text-text-3">
              {query ? "No one matches that search." : kind === "followers" ? "No followers yet — the first one lands sooner than you think." : "Not following anyone yet."}
            </p>
          )}
          <ul className="space-y-1">
            {filtered.map((e) => (
              <li key={e.username} className="group flex items-center gap-3 rounded-xl px-3 py-2 transition-colors hover:bg-white/[0.04]">
                <Link href={`/u/${e.username}`} onClick={onClose} className="flex min-w-0 flex-1 items-center gap-3">
                  <Avatar username={e.username} url={e.avatarUrl} />
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold text-text-1">{e.displayName}</span>
                    <span className="block truncate text-xs text-text-3">@{e.username}</span>
                  </span>
                </Link>
                {!viewerIsSelf && e.username !== username && <FollowButton username={e.username} initial={false} size="sm" />}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </dialog>
  );
}

function Avatar({ username, url }: { username: string; url: string | null }) {
  if (url) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={url} alt="" className="size-9 rounded-full border border-line-strong object-cover" />;
  }
  return (
    <span className="grid size-9 shrink-0 place-items-center rounded-full border border-line-strong bg-gradient-to-br from-ink-3 to-ink-2 text-xs font-bold uppercase text-accent">
      {username.slice(0, 2)}
    </span>
  );
}
