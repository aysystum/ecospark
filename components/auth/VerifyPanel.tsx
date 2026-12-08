"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { motion, useReducedMotion } from "motion/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { MailOpen } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { getBrowserSupabase } from "@/lib/supabase/client";
import { cn } from "@/lib/cn";
import { FormError } from "./FormError";

/**
 * /verify (§10.4): no "click here once you've verified" dead end. Polls the
 * session every 3s and moves on by itself the moment the link is clicked in
 * another tab. Resend has a 60s cooldown with exponential backoff. A six-digit
 * code covers the "opened the email on my phone" case.
 */
export function VerifyPanel() {
  const params = useSearchParams();
  const router = useRouter();
  const reduce = useReducedMotion();
  const email = params.get("email") ?? "";
  const [cooldown, setCooldown] = useState(60);
  const [backoff, setBackoff] = useState(60);
  const [sent, setSent] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [code, setCode] = useState<string[]>(Array(6).fill(""));
  const [verifying, setVerifying] = useState(false);
  const inputs = useRef<(HTMLInputElement | null)[]>([]);

  // Poll for verification completed elsewhere.
  useEffect(() => {
    const supabase = getBrowserSupabase();
    if (!supabase) return;
    const id = window.setInterval(async () => {
      const { data } = await supabase.auth.getUser();
      if (data.user?.email_confirmed_at) router.replace("/dashboard?welcome=1");
    }, 3000);
    return () => window.clearInterval(id);
  }, [router]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const id = window.setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => window.clearTimeout(id);
  }, [cooldown]);

  const resend = useCallback(async () => {
    setError(null);
    const supabase = getBrowserSupabase();
    if (!supabase) return setError("The backend isn't connected in this preview build.");
    const { error: e } = await supabase.auth.resend({
      type: "signup",
      email,
      options: { emailRedirectTo: `${window.location.origin}/auth/callback?next=/dashboard` },
    });
    if (e) return setError(/rate/i.test(e.message) ? "Please wait a little before requesting another email." : "We couldn't resend just now.");
    setSent(new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }));
    const next = Math.min(backoff * 2, 15 * 60);
    setBackoff(next);
    setCooldown(next);
  }, [email, backoff]);

  const submitCode = useCallback(
    async (digits: string) => {
      const supabase = getBrowserSupabase();
      if (!supabase) return setError("The backend isn't connected in this preview build.");
      setVerifying(true);
      setError(null);
      const { error: e } = await supabase.auth.verifyOtp({ email, token: digits, type: "email" });
      setVerifying(false);
      if (e) {
        setError("That code didn't work. Check the latest email, or request a new one.");
        setCode(Array(6).fill(""));
        inputs.current[0]?.focus();
        return;
      }
      router.replace("/auth/verified");
    },
    [email, router],
  );

  function onDigit(i: number, v: string) {
    const digits = v.replace(/\D/g, "");
    if (!digits) {
      const next = [...code];
      next[i] = "";
      setCode(next);
      return;
    }
    const next = [...code];
    for (let k = 0; k < digits.length && i + k < 6; k++) next[i + k] = digits[k];
    setCode(next);
    const focus = Math.min(5, i + digits.length);
    inputs.current[focus]?.focus();
    if (next.every(Boolean)) void submitCode(next.join(""));
  }

  return (
    <div>
      <motion.span
        initial={reduce ? false : { scale: 0.6, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ type: "spring", stiffness: 220, damping: 16 }}
        className="relative grid size-16 place-items-center rounded-2xl bg-accent/12 text-accent"
      >
        <span aria-hidden className="absolute inset-0 animate-ping rounded-2xl bg-accent/10" />
        <MailOpen className="size-8" aria-hidden />
      </motion.span>
      <h1 className="mt-7 font-display text-3xl font-semibold tracking-tight">Check your email</h1>
      <p className="mt-3 text-sm leading-relaxed text-text-2">
        We sent a verification link to <strong className="font-semibold text-text-1">{email || "your inbox"}</strong>. Click it on any device —
        this page will move on by itself.
      </p>

      <div className="mt-8">
        <p className="text-[0.8125rem] font-medium text-text-2">Or enter the 6-digit code</p>
        <div className="mt-2 flex gap-2" role="group" aria-label="Verification code">
          {code.map((d, i) => (
            <input
              key={i}
              ref={(el) => {
                inputs.current[i] = el;
              }}
              value={d}
              onChange={(e) => onDigit(i, e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Backspace" && !code[i] && i > 0) inputs.current[i - 1]?.focus();
              }}
              inputMode="numeric"
              autoComplete={i === 0 ? "one-time-code" : "off"}
              maxLength={6}
              aria-label={`Digit ${i + 1}`}
              disabled={verifying}
              className={cn(
                "h-14 w-full min-w-0 rounded-[var(--radius-md)] border bg-ink-1/70 text-center font-display text-2xl font-semibold tabular text-text-1 outline-none transition-[border-color,box-shadow] duration-200",
                "border-line focus:border-accent/60 focus:shadow-[0_0_0_4px_color-mix(in_oklab,var(--accent)_14%,transparent)]",
              )}
            />
          ))}
        </div>
      </div>

      <div className="mt-4">
        <FormError message={error} />
      </div>

      <div className="mt-6 flex flex-wrap items-center gap-3">
        <Button variant="secondary" onClick={resend} disabled={cooldown > 0 || !email}>
          {cooldown > 0 ? `Resend in ${cooldown}s` : "Resend email"}
        </Button>
        {sent && <span className="text-xs text-text-3">Sent again at {sent}</span>}
      </div>

      <p className="mt-8 border-t border-line pt-6 text-sm text-text-2">
        Typo in your email?{" "}
        <Link href={`/signup?email=${encodeURIComponent(email)}`} className="font-medium text-accent underline-offset-4 hover:underline">
          Start again with a different address
        </Link>
      </p>
      <p className="mt-3 text-xs text-text-3">Can&apos;t find it? Check spam or promotions, and add hello@ecospark.app to your contacts.</p>
    </div>
  );
}
