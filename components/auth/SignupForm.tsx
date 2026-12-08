"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { AnimatePresence, motion } from "motion/react";
import { useActionState, useEffect, useMemo, useState } from "react";
import { AtSign, CircleCheck, CircleX, Eye, EyeOff, Ticket } from "lucide-react";
import { signUpAction, type ActionState } from "@/app/(auth)/actions";
import { Button } from "@/components/ui/Button";
import { Field, type FieldStatus } from "@/components/ui/Field";
import { emailSchema, PASSWORD_MIN, REFERRAL_PATTERN, RESERVED_USERNAMES, usernameSchema } from "@/lib/auth/schemas";
import { estimateStrength, STRENGTH_LABELS, type Strength } from "@/lib/auth/strength";
import { cn } from "@/lib/cn";
import type { UsernameCheck } from "@/app/api/auth/username/route";
import type { ReferralLookup } from "@/app/api/auth/referral/route";

const initial: ActionState = { ok: false };

const USERNAME_REASONS: Record<NonNullable<UsernameCheck["reason"]>, string> = {
  invalid_format: "3–20 characters: lowercase letters, digits, underscores; start with a letter.",
  reserved: "That name is reserved.",
  taken: "Taken — try another.",
  rate_limited: "Checking too fast — give it a second.",
};

export function SignupForm() {
  const params = useSearchParams();
  const refFromUrl = (params.get("ref") ?? "").toUpperCase();
  const [state, action, pending] = useActionState(signUpAction, initial);

  const [email, setEmail] = useState(params.get("email") ?? "");
  const [emailTouched, setEmailTouched] = useState(false);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [referral, setReferral] = useState(refFromUrl);
  const [age, setAge] = useState(false);
  const [terms, setTerms] = useState(false);

  // Async results are stored tagged with the input they answer; anything that
  // can be known synchronously is derived during render, never set in an effect.
  type UnameResult = { status: FieldStatus; message?: string };
  const [remoteUname, setRemoteUname] = useState<{ for: string; result: UnameResult } | null>(null);
  const [strengthFor, setStrengthFor] = useState<{ pw: string; s: Strength } | null>(null);
  const [refResult, setRefResult] = useState<{ code: string; r: ReferralLookup } | null>(null);

  /* Email */
  const emailValid = emailSchema.safeParse(email).success;
  const emailStatus: FieldStatus = state.fields?.email ? "invalid" : !emailTouched || !email ? "idle" : emailValid ? "valid" : "invalid";

  /* Username: local rules instantly, availability on a 400ms debounce. */
  const uv = username.trim().toLowerCase();
  const localUname = useMemo<UnameResult | null>(() => {
    if (!uv) return { status: "idle" };
    const local = usernameSchema.safeParse(uv);
    if (!local.success) return { status: "invalid", message: local.error.issues[0]?.message };
    if (RESERVED_USERNAMES.has(uv)) return { status: "invalid", message: USERNAME_REASONS.reserved };
    return null; // needs the server
  }, [uv]);
  const uname: UnameResult = localUname ?? (remoteUname?.for === uv ? remoteUname.result : { status: "checking", message: "Checking…" });

  useEffect(() => {
    if (localUname) return;
    let live = true;
    const t = window.setTimeout(async () => {
      let result: UnameResult;
      try {
        const res = await fetch(`/api/auth/username?u=${encodeURIComponent(uv)}`);
        const data = (await res.json()) as UsernameCheck;
        result = data.available
          ? { status: "valid", message: `@${uv} is yours if you want it.` }
          : { status: data.reason === "rate_limited" ? "warning" : "invalid", message: USERNAME_REASONS[data.reason ?? "taken"] };
      } catch {
        result = { status: "warning", message: "Couldn't check right now — we'll confirm on submit." };
      }
      if (live) setRemoteUname({ for: uv, result });
    }, 400);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
  }, [uv, localUname]);

  /* Password strength, lazily loaded; the last estimate stays up while typing. */
  const strength = password ? (strengthFor?.s ?? null) : null;
  useEffect(() => {
    if (!password) return;
    let live = true;
    const t = window.setTimeout(() => {
      estimateStrength(password, [username, email.split("@")[0] ?? ""]).then((s) => live && setStrengthFor({ pw: password, s }));
    }, 120);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
  }, [password, username, email]);

  /* Referral: resolve inline to the referrer's identity. */
  const code = referral.trim().toUpperCase();
  const codeWellFormed = REFERRAL_PATTERN.test(code);
  const ref = codeWellFormed && refResult?.code === code ? refResult.r : null;
  useEffect(() => {
    if (!codeWellFormed) return;
    let live = true;
    fetch(`/api/auth/referral?code=${code}`)
      .then((r) => r.json() as Promise<ReferralLookup>)
      .then((r) => live && setRefResult({ code, r }))
      .catch(() => live && setRefResult({ code, r: { valid: false } }));
    return () => {
      live = false;
    };
  }, [code, codeWellFormed]);

  const pwStatus: FieldStatus = state.fields?.password
    ? "invalid"
    : !password
      ? "idle"
      : password.length < PASSWORD_MIN
        ? "warning"
        : strength && strength.score >= 3
          ? "valid"
          : "idle";

  const canSubmit = useMemo(
    () => emailValid && uname.status !== "invalid" && uname.status !== "checking" && !!username && password.length >= PASSWORD_MIN && age && terms,
    [emailValid, uname.status, username, password.length, age, terms],
  );

  const refStatus: FieldStatus = !referral ? "idle" : ref?.valid ? "valid" : referral.length === 8 && ref ? "warning" : "idle";

  return (
    <form action={action} noValidate className="space-y-1">
      <h1 className="font-display text-3xl font-semibold tracking-tight">Claim your name</h1>
      <p className="pb-6 text-sm text-text-2">
        Already growing?{" "}
        <Link href="/login" className="font-medium text-accent underline-offset-4 hover:underline">
          Log in
        </Link>
      </p>

      <Field
        label="Email"
        name="email"
        type="email"
        autoComplete="email"
        inputMode="email"
        placeholder="you@example.com"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        onBlur={() => setEmailTouched(true)}
        status={emailStatus}
        message={state.fields?.email ?? (emailTouched && email && !emailValid ? "Enter a valid email address" : undefined)}
        required
      />

      <Field
        label="Username"
        hint="Changing it later costs 2,500 Spark"
        name="username"
        autoComplete="username"
        autoCapitalize="none"
        spellCheck={false}
        maxLength={20}
        placeholder="greenling"
        value={username}
        onChange={(e) => setUsername(e.target.value.toLowerCase().replace(/\s/g, ""))}
        status={state.fields?.username ? "invalid" : uname.status}
        message={state.fields?.username ?? uname.message ?? "This is permanent-ish — pick something you'll like in a year."}
        adornment={<StatusIcon status={uname.status} fallback={<AtSign className="size-4 text-text-3" aria-hidden />} />}
        required
      />

      <div>
        <Field
          label="Password"
          name="password"
          type={showPw ? "text" : "password"}
          autoComplete="new-password"
          placeholder={`${PASSWORD_MIN}+ characters`}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          status={pwStatus}
          message={
            state.fields?.password ??
            (password && password.length < PASSWORD_MIN
              ? `${PASSWORD_MIN - password.length} more character${PASSWORD_MIN - password.length === 1 ? "" : "s"}`
              : strength?.warning ?? (strength ? `${STRENGTH_LABELS[strength.score]} · cracks in ${strength.crackTime}` : "Long beats complex. No symbol rules here."))
          }
          adornment={
            <button
              type="button"
              onClick={() => setShowPw((s) => !s)}
              className="rounded-md p-1 text-text-3 transition-colors hover:text-text-1"
              aria-label={showPw ? "Hide password" : "Show password"}
              aria-pressed={showPw}
            >
              {showPw ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            </button>
          }
          below={<StrengthMeter score={password ? (strength?.score ?? 0) : null} />}
          required
        />
      </div>

      <Field
        label="Referral code"
        hint="Optional"
        name="referralCode"
        autoCapitalize="characters"
        spellCheck={false}
        maxLength={8}
        placeholder="8 characters"
        value={referral}
        readOnly={!!refFromUrl}
        onChange={(e) => setReferral(e.target.value.toUpperCase().replace(/[^0-9A-Z]/g, ""))}
        status={refStatus}
        message={
          ref?.valid ? (
            <span className="inline-flex items-center gap-1.5">
              <span className="grid size-4 place-items-center rounded-full bg-accent/20 text-[0.6rem] font-bold uppercase text-accent">
                {ref.username?.[0]}
              </span>
              Invited by <strong className="font-semibold">@{ref.username}</strong> — you&apos;ll both earn Spark after your first verified task.
            </span>
          ) : referral.length === 8 && ref ? (
            "We couldn't find that code — you can still sign up without it."
          ) : undefined
        }
        adornment={<Ticket className="size-4 text-text-3" aria-hidden />}
      />

      <div className="space-y-3 pb-2 pt-1">
        <Check name="ageConfirmed" checked={age} onChange={setAge} error={state.fields?.ageConfirmed}>
          I&apos;m 18 or over
        </Check>
        <Check name="termsAccepted" checked={terms} onChange={setTerms} error={state.fields?.termsAccepted}>
          I agree to the{" "}
          <Link href="/legal/terms" target="_blank" className="text-accent underline-offset-2 hover:underline">
            Terms
          </Link>{" "}
          and{" "}
          <Link href="/legal/privacy" target="_blank" className="text-accent underline-offset-2 hover:underline">
            Privacy Policy
          </Link>
        </Check>
      </div>

      <AnimatePresence>
        {state.error && (
          <motion.p
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            role="alert"
            className="overflow-hidden rounded-[var(--radius-sm)] border border-danger/30 bg-danger/10 px-3 py-2.5 text-sm text-danger"
          >
            {state.error}
          </motion.p>
        )}
      </AnimatePresence>

      <Button type="submit" size="lg" className="mt-3 w-full" loading={pending} disabled={!canSubmit}>
        Create account
      </Button>
    </form>
  );
}

function StatusIcon({ status, fallback }: { status: FieldStatus; fallback: React.ReactNode }) {
  if (status === "checking") return <span aria-hidden className="size-4 animate-spin rounded-full border-2 border-text-3 border-r-transparent" />;
  if (status === "valid") return <CircleCheck className="size-4 text-accent" aria-hidden />;
  if (status === "invalid") return <CircleX className="size-4 text-danger" aria-hidden />;
  return <>{fallback}</>;
}

const METER = ["var(--danger)", "#ff8a4c", "var(--warn)", "var(--accent)", "var(--accent-2)"];

function StrengthMeter({ score }: { score: number | null }) {
  return (
    <div className="flex gap-1 pt-0.5" aria-hidden>
      {[0, 1, 2, 3].map((i) => (
        <span key={i} className="h-1 flex-1 overflow-hidden rounded-full bg-line">
          <span
            className="block h-full rounded-full transition-[width,background-color] duration-500 ease-[var(--ease-out-expo)]"
            style={{ width: score !== null && score > i ? "100%" : "0%", background: METER[score ?? 0] }}
          />
        </span>
      ))}
    </div>
  );
}

function Check({
  name,
  checked,
  onChange,
  children,
  error,
}: {
  name: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  children: React.ReactNode;
  error?: string;
}) {
  return (
    <label className="group flex cursor-pointer items-start gap-3 text-sm text-text-2">
      <input type="checkbox" name={name} checked={checked} onChange={(e) => onChange(e.target.checked)} className="peer sr-only" />
      <span
        aria-hidden
        className={cn(
          "mt-0.5 grid size-[18px] shrink-0 place-items-center rounded-[5px] border transition-all duration-200 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent",
          checked ? "border-accent bg-accent text-accent-ink" : "border-line-strong bg-ink-1 group-hover:border-text-3",
          error && !checked && "border-danger",
        )}
      >
        <svg viewBox="0 0 12 12" className={cn("size-3 transition-transform duration-200", checked ? "scale-100" : "scale-0")}>
          <path d="M2.5 6.2l2.2 2.2 4.8-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </span>
      <span>
        {children}
        {error && !checked && <span className="mt-0.5 block text-xs text-danger">{error}</span>}
      </span>
    </label>
  );
}
