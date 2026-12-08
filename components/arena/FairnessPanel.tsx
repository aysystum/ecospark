"use client";

import { useState } from "react";
import Link from "next/link";
import { Check, KeyRound, Loader2, RotateCcw, ShieldCheck } from "lucide-react";
import { rotateSeedAction, setClientSeedAction } from "@/app/(app)/arena/actions";
import type { SeedActionResult } from "@/app/(app)/arena/actions";
import { reportArenaError, useArenaStore } from "./arenaStore";
import { Button } from "@/components/ui/Button";

/**
 * The fairness card (§20.1): the committed hash the user is playing against,
 * the client seed they own, rotation with plaintext reveal, and a link to
 * the full in-browser verifier at /arena/fair.
 */
export function FairnessPanel() {
  const seed = useArenaStore((s) => s.seed);
  const revealed = useArenaStore((s) => s.revealed);
  const [draft, setDraft] = useState(seed?.clientSeed ?? "");
  const [saving, setSaving] = useState<0 | 1 | 2>(0); // 0 idle, 1 client seed, 2 rotate
  const storeSeed = useArenaStore((s) => s.setSeed);
  const addRevealed = useArenaStore((s) => s.addRevealed);

  if (!seed) return null;
  // Narrow once for the closures below; hooks make the raw binding unstable.
  const liveSeed = seed;

  async function saveClientSeed() {
    if (draft === liveSeed.clientSeed) return;
    setSaving(1);
    try {
      const r: SeedActionResult | { ok: false; error: string } = await setClientSeedAction({ clientSeed: draft });
      if (!r.ok) return reportArenaError(r.error);
      storeSeed(r.seed);
    } finally {
      setSaving(0);
    }
  }

  async function rotate() {
    setSaving(2);
    try {
      const r = await rotateSeedAction();
      if (!r.ok) return reportArenaError(r.error);
      storeSeed(r.seed);
      setDraft(r.seed.clientSeed);
      if (r.revealed) addRevealed(r.revealed);
    } finally {
      setSaving(0);
    }
  }

  return (
    <div className="glass grain space-y-4 rounded-3xl p-5">
      <div className="flex items-center gap-2 text-sm font-semibold text-text-1">
        <ShieldCheck className="size-4 text-accent" aria-hidden /> Provably fair
      </div>

      <div>
        <p className="text-[0.5625rem] font-medium uppercase tracking-[0.16em] text-text-3">Server seed — committed</p>
        <code className="tabular mt-1 block truncate rounded-lg border border-line bg-ink-1 px-2.5 py-2 font-mono text-[0.625rem] text-text-2" title={seed.serverSeedHash}>
          {seed.serverSeedHash.slice(0, 26)}…
        </code>
        <p className="mt-1 text-[0.625rem] leading-relaxed text-text-3">
          SHA-256 of the seed every outcome uses. Its plaintext is revealed when you rotate — never before.
        </p>
      </div>

      <div>
        <p className="text-[0.5625rem] font-medium uppercase tracking-[0.16em] text-text-3">Your client seed · nonce {seed.nonce}</p>
        <div className="mt-1 flex gap-1.5">
          <input
            value={draft}
            aria-label="Client seed"
            onChange={(e) => setDraft(e.target.value.replace(/[^A-Za-z0-9_.-]/g, "").slice(0, 64))}
            className="min-w-0 flex-1 rounded-lg border border-line bg-ink-1 px-2.5 py-2 font-mono text-xs text-text-1 outline-none focus:border-accent/50"
          />
          <button
            type="button"
            onClick={saveClientSeed}
            disabled={saving !== 0 || draft === seed.clientSeed || draft.length === 0}
            aria-label="Save client seed"
            className="grid w-10 shrink-0 place-items-center rounded-lg border border-line bg-ink-2 text-text-2 transition-colors hover:border-accent/40 hover:text-accent disabled:opacity-40"
          >
            {saving === 1 ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />}
          </button>
        </div>
      </div>

      <Button variant="secondary" onClick={rotate} disabled={saving !== 0} className="w-full py-2.5 text-sm font-semibold">
        {saving === 2 ? <Loader2 className="mr-2 size-4 animate-spin" /> : <RotateCcw className="mr-2 size-4" aria-hidden />}
        Rotate & reveal the seed
      </Button>

      {revealed.length > 0 && (
        <div>
          <p className="text-[0.5625rem] font-medium uppercase tracking-[0.16em] text-text-3">Revealed seeds</p>
          <ul className="mt-1.5 space-y-1.5">
            {revealed.slice(0, 3).map((r) => (
              <li key={r.serverSeedHash} className="tabular rounded-lg border border-line bg-ink-1 px-2.5 py-1.5 font-mono text-[0.5625rem] text-text-3">
                <span className="text-text-2">{r.serverSeed.slice(0, 14)}…</span> · {r.nonce} bets · hash matches
              </li>
            ))}
          </ul>
        </div>
      )}

      <Link href="/arena/fair" className="flex items-center justify-center gap-1.5 rounded-xl border border-accent/30 bg-accent/10 py-2 text-xs font-semibold text-accent transition-colors hover:bg-accent/15">
        <KeyRound className="size-3.5" aria-hidden /> Verify any bet yourself
      </Link>
    </div>
  );
}
