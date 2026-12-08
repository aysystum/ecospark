"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { motion } from "motion/react";
import { ArrowLeft, Eye, EyeOff, Fingerprint, KeyRound, LockKeyhole, ShieldCheck, Timer } from "lucide-react";
import { adminLoginAction, type AdminLoginState } from "@/app/admin/actions";
import { Logo } from "@/components/ui/Logo";
import { cn } from "@/lib/cn";

const initial: AdminLoginState = { ok: false };

/**
 * The staff door. Deliberately plain and quiet: no marketing, no sign-up, no
 * password reset link (staff accounts are provisioned deliberately). The
 * username resolves to a staff address on the server; the password never
 * leaves the auth exchange.
 */
export function AdminLogin() {
  const [state, action, pending] = useActionState(adminLoginAction, initial);
  const [show, setShow] = useState(false);

  return (
    <main className="mx-auto grid min-h-[100dvh] w-full max-w-6xl items-center gap-10 px-5 py-10 lg:grid-cols-[1.05fr_0.95fr] lg:gap-16 lg:px-8">
      {/* Narrative column */}
      <section aria-hidden className="relative hidden lg:block">
        <div className="absolute -left-10 top-1/3 size-72 rounded-full bg-accent/10 blur-3xl" />
        <div className="relative">
          <span className="inline-flex items-center gap-2 rounded-full border border-line bg-ink-2/60 px-3 py-1 text-[0.6875rem] font-semibold uppercase tracking-[0.18em] text-text-3">
            <ShieldCheck className="size-3.5 text-accent" /> Restricted
          </span>
          <h2 className="mt-6 font-display text-[clamp(2.4rem,4.4vw,3.6rem)] font-semibold leading-[1.02] tracking-[-0.035em]">
            The room behind
            <br />
            <span className="text-accent">the world.</span>
          </h2>
          <p className="mt-5 max-w-md text-[0.9375rem] leading-relaxed text-text-2">
            Submissions, reports, suspensions, the ledger and every economy constant — each action audited to your id, before and after.
          </p>

          <ul className="mt-10 max-w-md space-y-4 border-t border-line pt-8">
            {[
              { icon: Fingerprint, title: "Role-gated at three layers", body: "Edge proxy, server render and row-level security each re-check the claim." },
              { icon: LockKeyhole, title: "Money moves through functions", body: "No direct wallet writes. Grants land on the append-only ledger." },
              { icon: Timer, title: "Short sessions", body: "Staff sessions last eight hours, not thirty days." },
            ].map((f) => (
              <li key={f.title} className="flex gap-3.5">
                <span className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-xl border border-line bg-ink-2 text-accent">
                  <f.icon className="size-4" aria-hidden />
                </span>
                <div>
                  <p className="text-sm font-semibold text-text-1">{f.title}</p>
                  <p className="mt-0.5 text-xs leading-relaxed text-text-3">{f.body}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* Form column */}
      <motion.section
        initial={{ opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
        className="relative mx-auto w-full max-w-md"
      >
        <div className="glass grain relative overflow-hidden rounded-[28px] p-7 md:p-8">
          <div aria-hidden className="absolute -right-20 -top-20 size-56 rounded-full bg-accent/10 blur-3xl" />
          <div className="relative">
            <div className="flex items-center justify-between">
              <Logo className="h-7 w-auto" />
              <span className="rounded-full border border-line bg-ink-2 px-2.5 py-1 text-[0.625rem] font-semibold uppercase tracking-[0.16em] text-text-3">
                Staff
              </span>
            </div>

            <h1 className="mt-7 font-display text-2xl font-semibold tracking-tight">Sign in to the console</h1>
            <p className="mt-1.5 text-sm text-text-3">Use your staff username, not your email.</p>

            <form action={action} noValidate className="mt-7 space-y-4">
              <label className="block">
                <span className="mb-1.5 block text-xs font-semibold uppercase tracking-[0.14em] text-text-3">Username</span>
                <div className="flex items-center gap-2 rounded-xl border border-line-strong bg-ink-1 px-3 transition-colors focus-within:border-accent/60">
                  <KeyRound className="size-4 shrink-0 text-text-3" aria-hidden />
                  <input
                    name="username"
                    autoComplete="username"
                    autoCapitalize="none"
                    spellCheck={false}
                    required
                    placeholder="testgrow"
                    className="w-full bg-transparent py-3 text-sm text-text-1 outline-none placeholder:text-text-3/60"
                  />
                </div>
              </label>

              <label className="block">
                <span className="mb-1.5 block text-xs font-semibold uppercase tracking-[0.14em] text-text-3">Password</span>
                <div className="flex items-center gap-2 rounded-xl border border-line-strong bg-ink-1 px-3 transition-colors focus-within:border-accent/60">
                  <LockKeyhole className="size-4 shrink-0 text-text-3" aria-hidden />
                  <input
                    name="password"
                    type={show ? "text" : "password"}
                    autoComplete="current-password"
                    required
                    placeholder="••••••••••"
                    className="w-full bg-transparent py-3 text-sm text-text-1 outline-none placeholder:text-text-3/60"
                  />
                  <button
                    type="button"
                    onClick={() => setShow((s) => !s)}
                    aria-label={show ? "Hide password" : "Show password"}
                    aria-pressed={show}
                    className="rounded-md p-1 text-text-3 transition-colors hover:text-text-1"
                  >
                    {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                  </button>
                </div>
              </label>

              {state.error && (
                <motion.p
                  initial={{ opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  role="alert"
                  className="rounded-xl border border-danger/30 bg-danger/10 px-3 py-2.5 text-xs leading-relaxed text-danger"
                >
                  {state.error}
                </motion.p>
              )}

              <button
                type="submit"
                disabled={pending}
                className={cn(
                  "mt-1 flex w-full items-center justify-center gap-2 rounded-xl bg-accent py-3 text-sm font-bold text-[var(--accent-ink)] transition-all",
                  "hover:brightness-110 active:translate-y-px disabled:cursor-not-allowed disabled:opacity-50",
                )}
              >
                {pending ? "Checking…" : "Enter the console"}
              </button>
            </form>

            <div className="mt-6 flex items-center justify-between border-t border-line pt-4 text-xs text-text-3">
              <span>Six attempts, then a 15-minute pause.</span>
              <Link href="/" className="inline-flex items-center gap-1 font-medium text-text-2 transition-colors hover:text-text-1">
                <ArrowLeft className="size-3.5" aria-hidden /> Leave
              </Link>
            </div>
          </div>
        </div>

        <p className="mt-4 text-center text-[0.6875rem] leading-relaxed text-text-3">
          Access is granted through the account&apos;s <code className="rounded bg-white/5 px-1 py-0.5">app_role</code> claim. Staff accounts are provisioned
          deliberately — there is no self-service.
        </p>
      </motion.section>
    </main>
  );
}
