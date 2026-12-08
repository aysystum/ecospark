"use client";

import { useState } from "react";
import { Companion, COMPANIONS, COMPANION_IDS, type CompanionId } from "@/components/companions/Companion";

/**
 * Four original companions. They react to hover and keyboard focus — the
 * only motion here answers the visitor.
 */
export function CompanionsSection() {
  const [active, setActive] = useState<CompanionId | null>(null);
  return (
    <section id="companions" aria-labelledby="companions-title" className="relative scroll-mt-24 px-5 py-28 md:px-10 md:py-32">
      <div className="mx-auto max-w-6xl">
        <div className="grid gap-6 md:grid-cols-[1fr_auto] md:items-end">
          <div>
            <h2 id="companions-title" className="font-display text-[clamp(2.2rem,4.6vw,3.6rem)] font-semibold leading-[1.02] tracking-[-0.035em]">
              Pick a companion.
            </h2>
            <p className="mt-5 max-w-xl text-lg leading-relaxed text-text-2">
              It levels up as you act, changes as it grows, and brings one small perk. It also speaks for your agent.
            </p>
          </div>
        </div>

        <ul className="mt-16 grid grid-cols-2 gap-x-6 gap-y-14 md:grid-cols-4">
          {COMPANION_IDS.map((id) => {
            const c = COMPANIONS[id];
            const on = active === id;
            return (
              <li key={id}>
                <button
                  type="button"
                  onMouseEnter={() => setActive(id)}
                  onMouseLeave={() => setActive(null)}
                  onFocus={() => setActive(id)}
                  onBlur={() => setActive(null)}
                  className="group flex w-full flex-col items-center rounded-3xl px-2 pb-2 text-center focus-visible:outline-2 focus-visible:outline-offset-4"
                  aria-label={`${c.name}, ${c.element} companion: ${c.perk}`}
                >
                  <span
                    className="relative transition-transform duration-500 ease-[var(--ease-spring)] group-hover:-translate-y-2 group-focus-visible:-translate-y-2"
                    style={{ filter: on ? `drop-shadow(0 18px 40px ${c.glow})` : undefined }}
                  >
                    <Companion id={id} size={168} mood={on ? "happy" : "idle"} />
                  </span>
                  <span className="mt-4 font-display text-2xl font-semibold tracking-tight">{c.name}</span>
                  <span className="mt-1 text-sm" style={{ color: c.accent }}>
                    {c.element}
                  </span>
                  <span className="mt-3 max-w-[13rem] text-[0.9375rem] leading-relaxed text-text-2">{c.perk}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
