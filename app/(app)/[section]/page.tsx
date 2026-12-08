import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Check } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { PRIMARY_NAV, SECONDARY_NAV } from "@/components/shell/nav";

/** Per-request route: render on demand rather than blocking the prerender. */
export const instant = false;

/**
 * Designed holding pages for sections that ship in later build phases (§26).
 * Explicit routes (e.g. /dashboard) always take precedence over this segment,
 * so each section replaces its placeholder simply by adding its own folder.
 */

const INFO: Record<string, { title: string; pitch: string; ships: string[] }> = {
  messages: {
    title: "Messages",
    pitch: "Direct messages, group chats and a channel per Grove, with message requests that keep strangers out of your inbox.",
    ships: ["Realtime delivery with typing and read receipts", "Replies, reactions, edit and delete", "Block is bidirectional and absolute"],
  },
};

const ALL_NAV = [...PRIMARY_NAV, ...SECONDARY_NAV];

export function generateStaticParams() {
  return Object.keys(INFO).map((section) => ({ section }));
}

export async function generateMetadata({ params }: PageProps<"/[section]">): Promise<Metadata> {
  const { section } = await params;
  return { title: INFO[section]?.title ?? "Not found" };
}

export default async function SectionPage({ params }: PageProps<"/[section]">) {
  const { section } = await params;
  const info = INFO[section];
  if (!info) notFound();
  const nav = ALL_NAV.find((n) => n.href === `/${section}`);
  const Icon = nav?.icon;

  return (
    <div className="mx-auto max-w-3xl py-6 md:py-12">
      <div className="glass grain relative overflow-hidden rounded-[32px] p-8 md:p-12">
        <div aria-hidden className="absolute -right-24 -top-24 size-72 rounded-full bg-accent/15 blur-3xl" />
        {Icon && (
          <span className="relative grid size-14 place-items-center rounded-2xl border border-line-strong bg-ink-2 text-accent shadow-[0_0_40px_-10px_var(--accent-glow)]">
            <Icon className="size-7" aria-hidden />
          </span>
        )}
        <p className="relative mt-8 text-xs font-semibold uppercase tracking-[0.2em] text-accent">Arrives in build phase {nav?.phase ?? "—"}</p>
        <h1 className="relative mt-2 font-display text-4xl font-semibold tracking-tight md:text-5xl">{info.title}</h1>
        <p className="relative mt-4 max-w-xl text-base leading-relaxed text-text-2 md:text-lg">{info.pitch}</p>
        <ul className="relative mt-8 space-y-3">
          {info.ships.map((s) => (
            <li key={s} className="flex items-start gap-3 text-sm text-text-2">
              <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-accent/15 text-accent">
                <Check className="size-3" aria-hidden />
              </span>
              {s}
            </li>
          ))}
        </ul>
        <Button asChild variant="secondary" className="relative mt-10">
          <Link href="/dashboard">
            <ArrowLeft className="size-4" aria-hidden /> Back to dashboard
          </Link>
        </Button>
      </div>
    </div>
  );
}
