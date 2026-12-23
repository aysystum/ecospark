import Link from "next/link";
import type { ReactNode } from "react";
import { Logo } from "@/components/ui/Logo";
import { isDemoMode } from "@/lib/env";
import { AuthVisual } from "./AuthVisual";

export function AuthShell({ children }: { children: ReactNode }) {
  // An opaque, self-contained layer. Without the solid background and
  // isolation, the route rendered underneath (e.g. /dashboard during the
  // post-login redirect) showed straight through this page mid-transition.
  return (
    <div className="grain relative isolate grid min-h-[100svh] bg-ink-0 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.08fr)]">
      <div aria-hidden className="aurora pointer-events-none absolute inset-0 -z-10 opacity-60" />
      <div className="flex flex-col px-6 py-6 md:px-12 md:py-8">
        <Link href="/" className="self-start rounded-lg" aria-label="EcoSpark home">
          <Logo />
        </Link>
        <main id="main" className="mx-auto flex w-full max-w-[26rem] flex-1 flex-col justify-center py-10">
          {isDemoMode && <DemoBanner />}
          {children}
        </main>
        <p className="text-xs text-text-3">
          Spark has no monetary value and can&apos;t be bought, cashed out or transferred.{" "}
          <Link href="/legal/terms" className="underline decoration-line-strong underline-offset-2 hover:text-text-2">
            Terms
          </Link>
        </p>
      </div>
      <aside className="relative hidden p-3 lg:block" aria-label="About EcoSpark">
        <AuthVisual />
      </aside>
    </div>
  );
}

function DemoBanner() {
  return (
    <div className="mb-8 rounded-[var(--radius-md)] border border-spark/25 bg-spark/[0.07] p-4 text-sm">
      <p className="font-medium text-spark">Preview build — backend not connected</p>
      <p className="mt-1 text-text-2">Sign-up goes live once Supabase is configured. Everything else is explorable now.</p>
      <Link href="/dashboard" className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-text-1 underline decoration-spark/50 underline-offset-4 hover:decoration-spark">
        Explore with the demo account
      </Link>
    </div>
  );
}
