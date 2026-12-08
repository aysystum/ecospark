import Link from "next/link";
import { ChevronDown, Dices, Eye, Lock, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { LogoMark } from "@/components/ui/Logo";
import { TIERS } from "@/lib/economy/tiers";
import { formatSpark } from "@/lib/economy/format";
import { AgentDemo, FairDiceDemo, TaskDemo } from "./Demos";
import type { ReactNode } from "react";

/* Shared heading: left-aligned, the type does the work. No eyebrows. */
function Heading({ id, children, lede }: { id: string; children: ReactNode; lede?: ReactNode }) {
  return (
    <div className="max-w-2xl">
      <h2 id={id} className="font-display text-[clamp(2.2rem,4.6vw,3.6rem)] font-semibold leading-[1.02] tracking-[-0.035em]">
        {children}
      </h2>
      {lede && <p className="mt-5 text-lg leading-relaxed text-text-2">{lede}</p>}
    </div>
  );
}

/* ── Product, in motion (§9.2: real product with motion) ───────────────── */

export function FeaturesSection() {
  return (
    <section id="features" aria-labelledby="features-title" className="relative scroll-mt-24 px-5 py-28 md:px-10">
      <div className="mx-auto max-w-6xl">
        <Heading id="features-title" lede="A streak to defend, a bonus task, a course you're ready for, a rank within reach. The loop closes before your coffee does.">
          Built around your day.
        </Heading>
        <div className="mt-16 grid gap-x-10 gap-y-16 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
          <article>
            <h3 className="font-display text-xl font-semibold">Six tasks a day, tuned to you</h3>
            <p className="mt-2 max-w-md text-[0.9375rem] leading-relaxed text-text-2">
              One is always a 1.5× bonus, a small dare above your comfort zone. Finish a task and watch it turn into Spark.
            </p>
            <div className="mt-8 rounded-[var(--radius-xl)] border border-line bg-ink-1/80 p-5 md:p-6">
              <TaskDemo />
            </div>
          </article>
          <article>
            <h3 className="font-display text-xl font-semibold">An agent that knows your numbers</h3>
            <p className="mt-2 max-w-md text-[0.9375rem] leading-relaxed text-text-2">
              Ask what to do next or whether you can afford something. It plans and explains — and it can never spend your Spark.
            </p>
            <div className="mt-8 rounded-[var(--radius-xl)] border border-line bg-ink-1/80 p-5 md:p-6">
              <AgentDemo />
            </div>
          </article>
        </div>
      </div>
    </section>
  );
}

/* ── Arena (§20, §3.2) ─────────────────────────────────────────────────── */

const ARENA_POINTS = [
  { icon: ShieldCheck, t: "Provably fair", d: "Every roll and every loot box can be re-computed and checked after the fact." },
  { icon: Dices, t: "One honest edge", d: "3%, applied once — never compounded step by step." },
  { icon: Lock, t: "Decided by the server", d: "The result exists before the animation starts." },
  { icon: Eye, t: "Built-in brakes", d: "Session reminders, loss limits and self-exclusion." },
];

export function ArenaSection() {
  return (
    <section id="arena" aria-labelledby="arena-title" className="relative scroll-mt-24 overflow-hidden px-5 py-28 md:px-10">
      <div aria-hidden className="absolute inset-0 -z-10 bg-[radial-gradient(45%_50%_at_82%_50%,rgb(255_203_92/0.06),transparent_70%)]" />
      <div className="mx-auto grid max-w-6xl items-center gap-14 lg:grid-cols-2">
        <div>
          <Heading
            id="arena-title"
            lede="Ten casino games, futures on eco-indices and prediction markets on real outcomes. Spark can't be bought, cashed out or sent to anyone, so none of this is real-money gambling. It unlocks at the Sapling tier, for adults only."
          >
            The Arena runs on Spark you earned.
          </Heading>
          <dl className="mt-10 grid gap-x-8 gap-y-6 sm:grid-cols-2">
            {ARENA_POINTS.map((f) => (
              <div key={f.t} className="flex gap-3">
                <f.icon className="mt-0.5 size-5 shrink-0 text-spark" aria-hidden />
                <div>
                  <dt className="text-[0.9375rem] font-medium text-text-1">{f.t}</dt>
                  <dd className="mt-1 text-sm leading-relaxed text-text-3">{f.d}</dd>
                </div>
              </div>
            ))}
          </dl>
        </div>
        <div className="rounded-[var(--radius-xl)] border border-line bg-ink-1/80 p-6 md:p-8">
          <FairDiceDemo />
        </div>
      </div>
    </section>
  );
}

/* ── Tier track (§7.3), drawn to the real curve ────────────────────────── */

const TIER_COLORS = ["#7fd4a3", "#46f0a0", "#2fd6b4", "#5aa9ff", "#b27dff", "#ffcb5c"];

export function TiersSection() {
  // Position each tier on a log scale so the track shows how the climb steepens.
  const pos = (t: number) => (Math.log10(t + 1000) - 3) / (Math.log10(151000) - 3);
  return (
    <section id="tiers" aria-labelledby="tiers-title" className="relative scroll-mt-24 px-5 py-28 md:px-10">
      <div className="mx-auto max-w-6xl">
        <Heading id="tiers-title" lede="Your tier follows lifetime Spark, so spending never sets you back. Past Old Growth, prestige keeps going.">
          Six tiers, earned for good.
        </Heading>

        {/* Desktop: one track, nodes placed on the real progression curve.
            Labels alternate above and below so close tiers never collide. */}
        <div className="relative mt-16 hidden h-[300px] md:block" role="list" aria-label="Tiers">
          <div aria-hidden className="absolute inset-x-0 top-1/2 h-px bg-gradient-to-r from-[#7fd4a3] via-[#5aa9ff] to-[#ffcb5c] opacity-60" />
          {TIERS.map((tier, i) => {
            const edge = i === 0 ? "start" : i === TIERS.length - 1 ? "end" : "mid";
            const above = i % 2 === 1;
            const align = edge === "start" ? "items-start text-left" : edge === "end" ? "items-end text-right" : "items-center text-center";
            const shift = edge === "start" ? "" : edge === "end" ? "-translate-x-full" : "-translate-x-1/2";
            return (
              <div
                key={tier.id}
                role="listitem"
                className={`absolute flex w-48 flex-col gap-1.5 ${align} ${shift} ${above ? "bottom-[calc(50%-8px)] flex-col-reverse" : "top-[calc(50%-8px)]"}`}
                style={{ left: `${pos(tier.threshold) * 100}%` }}
              >
                <span
                  aria-hidden
                  className="size-4 rounded-full border-2"
                  style={{ borderColor: TIER_COLORS[i], background: "var(--ink-0)", boxShadow: `0 0 18px ${TIER_COLORS[i]}66` }}
                />
                <p className={`font-display text-lg font-semibold ${above ? "mb-0.5" : "mt-1.5"}`} style={{ color: TIER_COLORS[i] }}>
                  {tier.name} <span className="ml-1 text-xs font-normal text-text-3 tabular">{formatSpark(tier.threshold)}</span>
                </p>
                <p className="text-[0.8125rem] leading-snug text-text-3">{tier.unlocks.join(", ")}</p>
              </div>
            );
          })}
        </div>

        {/* Mobile: the same ladder, vertical. */}
        <ol className="mt-12 space-y-6 md:hidden">
          {TIERS.map((tier, i) => (
            <li key={tier.id} className="grid grid-cols-[16px_1fr] gap-4">
              <span aria-hidden className="mt-1.5 size-4 rounded-full border-2" style={{ borderColor: TIER_COLORS[i] }} />
              <div>
                <p className="font-display text-lg font-semibold" style={{ color: TIER_COLORS[i] }}>
                  {tier.name} <span className="ml-1 text-sm font-normal text-text-3 tabular">{formatSpark(tier.threshold)} Spark</span>
                </p>
                <p className="mt-0.5 text-sm text-text-3">{tier.unlocks.join(", ")}</p>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

/* ── What we promise (§1.3) ────────────────────────────────────────────── */

const PROMISES = [
  { t: "You can't buy Spark", d: "No deposits, no bundles, no cash-out, no transfers. Spark only enters the world through verified action." },
  { t: "Every number has a receipt", d: "An append-only ledger sits behind every balance. Ask why you have 4,120 Spark and see each line." },
  { t: "Your agent works only for you", d: "It sees your data and nobody else's. It can plan, explain and recommend — never grant, bet or buy." },
  { t: "Everyone can play", d: "Keyboard paths through the 3D, reduced motion everywhere, colour-blind-safe palettes and a no-3D mode." },
];

export function PrinciplesSection() {
  return (
    <section id="promises" aria-labelledby="promises-title" className="relative scroll-mt-24 px-5 py-28 md:px-10">
      <div className="mx-auto grid max-w-6xl gap-12 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]">
        <Heading id="promises-title">What we promise.</Heading>
        <dl className="divide-y divide-line border-y border-line">
          {PROMISES.map((p) => (
            <div key={p.t} className="grid gap-2 py-6 sm:grid-cols-[minmax(0,0.9fr)_minmax(0,1.4fr)] sm:gap-8">
              <dt className="font-display text-lg font-semibold">{p.t}</dt>
              <dd className="text-[0.9375rem] leading-relaxed text-text-2">{p.d}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}

/* ── Questions ─────────────────────────────────────────────────────────── */

const FAQ = [
  { q: "Is Spark worth real money?", a: "No. Spark can't be bought, sold, cashed out or sent to another person. It only exists inside EcoSpark." },
  {
    q: "How do you know I really did a task?",
    a: "Photo proofs are checked by an AI model and, whenever it's unsure, by a person. Timers run on our server's clock, not your phone's. Self-declared tasks rely on trust, backed by pattern checks.",
  },
  { q: "What happens to my photos?", a: "They're stored privately with location and camera data removed, seen only by you and reviewers, and you can delete them at any time." },
  { q: "Is the Arena gambling?", a: "It's entertainment played with points you earned. There's no way to put money in or take money out, and it's limited to adults who've reached the Sapling tier." },
  { q: "Where do the CO₂ numbers come from?", a: "Each task carries an estimate from published lifecycle research, with the source shown. They're directional, applied to self-reported actions — not audited offsets." },
  { q: "Does it cost anything?", a: "No. There's nothing to buy." },
];

export function FaqSection() {
  return (
    <section id="faq" aria-labelledby="faq-title" className="relative scroll-mt-24 px-5 py-28 md:px-10">
      <div className="mx-auto grid max-w-6xl gap-12 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]">
        <Heading id="faq-title">Questions.</Heading>
        <div className="divide-y divide-line border-y border-line">
          {FAQ.map((f) => (
            <details key={f.q} className="group py-1">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-6 py-5 font-display text-lg font-medium marker:hidden [&::-webkit-details-marker]:hidden">
                {f.q}
                <ChevronDown className="size-5 shrink-0 text-text-3 transition-transform duration-300 group-open:rotate-180" aria-hidden />
              </summary>
              <p className="max-w-2xl pb-6 text-[0.9375rem] leading-relaxed text-text-2">{f.a}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ── Close ─────────────────────────────────────────────────────────────── */

export function FinalCta() {
  return (
    <section aria-labelledby="cta-title" className="relative px-5 pb-24 pt-10 md:px-10">
      <div className="grain relative mx-auto max-w-6xl overflow-hidden rounded-[40px] border border-line-strong px-8 py-20 md:px-16 md:py-24">
        <div aria-hidden className="absolute inset-0 -z-10 bg-[radial-gradient(60%_90%_at_100%_0%,rgb(90_169_255/0.14),transparent_65%),radial-gradient(50%_80%_at_0%_100%,color-mix(in_oklab,var(--accent)_14%,transparent),transparent_70%),linear-gradient(180deg,var(--ink-2),var(--ink-1))]" />
        <div className="grid items-end gap-10 md:grid-cols-[minmax(0,1.4fr)_auto]">
          <div>
            <LogoMark className="size-11" />
            <h2 id="cta-title" className="mt-6 max-w-xl font-display text-[clamp(2.2rem,5vw,3.8rem)] font-semibold leading-[1] tracking-[-0.035em]">
              Your first Spark is one good act away.
            </h2>
            <p className="mt-5 max-w-md text-lg text-text-2">Choose your username before someone else does. It takes under a minute.</p>
          </div>
          <Button asChild size="lg" className="justify-self-start md:justify-self-end">
            <Link href="/signup">Start earning</Link>
          </Button>
        </div>
      </div>
    </section>
  );
}

export function Footer() {
  return (
    <footer className="border-t border-line px-5 py-12 md:px-10">
      <div className="mx-auto flex max-w-7xl flex-col gap-8 md:flex-row md:items-start md:justify-between">
        <div className="max-w-sm">
          <div className="flex items-center gap-2.5">
            <LogoMark className="size-7" />
            <span className="font-display font-semibold">EcoSpark</span>
          </div>
          <p className="mt-4 text-xs leading-relaxed text-text-3">
            Spark is a virtual point with no monetary value. It can&apos;t be purchased, redeemed for anything of value, or transferred between
            people. The Arena is limited to members aged 18 and over.
          </p>
          <p className="mt-3 text-xs leading-relaxed text-text-3">
            Earth imagery: NASA Blue Marble Next Generation and VIIRS Black Marble via NASA GIBS; clouds from NOAA-20/21 VIIRS; stars from NASA
            SVS Deep Star Maps 2020.
          </p>
        </div>
        <nav aria-label="Footer" className="grid grid-cols-2 gap-x-12 gap-y-2 text-sm text-text-2">
          <Link href="/signup" className="hover:text-text-1">Create account</Link>
          <Link href="/legal/terms" className="hover:text-text-1">Terms</Link>
          <Link href="/login" className="hover:text-text-1">Log in</Link>
          <Link href="/legal/privacy" className="hover:text-text-1">Privacy</Link>
        </nav>
      </div>
      <p className="mx-auto mt-10 max-w-7xl text-xs text-text-3">© 2026 EcoSpark</p>
    </footer>
  );
}
