import Link from "next/link";
import type { ReactNode } from "react";
import { Logo } from "@/components/ui/Logo";

export function LegalPage({ title, updated, children }: { title: string; updated: string; children: ReactNode }) {
  return (
    <main className="mx-auto max-w-2xl px-6 py-16">
      <Link href="/" className="inline-block rounded-lg">
        <Logo />
      </Link>
      <h1 className="mt-12 font-display text-4xl font-semibold">{title}</h1>
      <p className="mt-2 text-sm text-text-3">Last updated {updated}</p>
      <div className="mt-10 space-y-5 text-[0.9375rem] leading-relaxed text-text-2 [&_h2]:mt-10 [&_h2]:text-lg [&_h2]:font-semibold [&_h2]:text-text-1">
        {children}
      </div>
    </main>
  );
}
