"use server";

import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { clearLimit, clientIp, isDisposableEmail, isPasswordBreached, rateLimit } from "@/lib/auth/guards";
import {
  loginSchema,
  newPasswordSchema,
  resetRequestSchema,
  safeNext,
  signupSchema,
  zodFieldErrors,
  type FieldErrors,
} from "@/lib/auth/schemas";
import { requestOrigin } from "@/lib/auth/origin";
import { env, isDemoMode } from "@/lib/env";
import { getAnonSupabase } from "@/lib/supabase/anon";
import { getServerSupabase } from "@/lib/supabase/server";

export interface ActionState {
  ok: boolean;
  error?: string;
  fields?: FieldErrors;
  email?: string;
}

const DEMO_ERROR =
  "Accounts open once the Supabase project is connected. Until then, explore the full app with the demo account.";

function bool(v: FormDataEntryValue | null) {
  return v === "on" || v === "true";
}

/* ── Signup (§10.3) ────────────────────────────────────────────────────── */

export async function signUpAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const parsed = signupSchema.safeParse({
    email: form.get("email"),
    username: form.get("username"),
    password: form.get("password"),
    referralCode: form.get("referralCode") ?? "",
    ageConfirmed: bool(form.get("ageConfirmed")),
    termsAccepted: bool(form.get("termsAccepted")),
  });
  if (!parsed.success) return { ok: false, fields: zodFieldErrors(parsed.error) };
  const input = parsed.data;

  if (isDemoMode) return { ok: false, error: DEMO_ERROR };

  const ip = await clientIp();
  const perIp = rateLimit(`signup:ip:${ip}`, 3, 60 * 60_000);
  if (!perIp.ok) return { ok: false, error: `Too many signups from this network. Try again in ${Math.ceil(perIp.retryAfterSec / 60)} min.` };
  const perEmail = rateLimit(`signup:email:${input.email}`, 1, 15 * 60_000);
  if (!perEmail.ok) return { ok: false, error: "We just sent a verification email to this address. Check your inbox, or try again in 15 minutes." };

  if (isDisposableEmail(input.email)) {
    return { ok: false, fields: { email: "Please use a permanent email address — disposable inboxes can't receive your verification." } };
  }
  if (await isPasswordBreached(input.password)) {
    return { ok: false, fields: { password: "This password has appeared in a data breach. Please choose a different one." } };
  }

  // Courtesy re-check; the unique constraint inside the signup trigger is the authority (§10.2).
  const anon = getAnonSupabase();
  const { data: avail } = (await anon?.rpc("check_username_available", { p_username: input.username })) ?? { data: null };
  if (avail && (avail as { available: boolean }).available === false) {
    return { ok: false, fields: { username: "That username was just taken — try another." } };
  }

  const supabase = await getServerSupabase();
  if (!supabase) return { ok: false, error: DEMO_ERROR };

  const acceptedAt = new Date().toISOString();
  // The confirmation must come back to the site the person is signing up on,
  // not to whatever origin happened to be configured at build time.
  const origin = await requestOrigin();
  const { error } = await supabase.auth.signUp({
    email: input.email,
    password: input.password,
    options: {
      emailRedirectTo: `${origin}/auth/callback?next=/dashboard`,
      data: {
        username: input.username,
        referral_code: input.referralCode || null,
        age_confirmed: true,
        age_confirmed_at: acceptedAt,
        terms_accepted: true,
        terms_accepted_at: acceptedAt,
      },
    },
  });

  if (error) {
    // The signup trigger raises 'username_taken' on a unique violation; GoTrue
    // surfaces any trigger failure as a generic database error.
    if (/username_taken|database error saving new user/i.test(error.message)) {
      return { ok: false, fields: { username: "That username was just taken — try another." } };
    }
    if (/rate limit/i.test(error.message)) {
      return { ok: false, error: "Our email service is busy. Please try again in a few minutes." };
    }
    if (/weak|pwned|leaked/i.test(error.message)) return { ok: false, fields: { password: error.message } };
    return { ok: false, error: "Something went wrong creating your account. Please try again." };
  }

  redirect(`/verify?email=${encodeURIComponent(input.email)}`);
}

/* ── Login (§10.6) ─────────────────────────────────────────────────────── */

export async function signInAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const parsed = loginSchema.safeParse({
    email: form.get("email"),
    password: form.get("password"),
    remember: bool(form.get("remember")),
    next: form.get("next") ?? undefined,
  });
  if (!parsed.success) return { ok: false, fields: zodFieldErrors(parsed.error) };
  const { email, password, remember, next } = parsed.data;

  if (isDemoMode) return { ok: false, error: DEMO_ERROR };

  // 5 attempts, then a 15-minute cooldown — keyed on the account, not just IP.
  const lockKey = `login:${email}`;
  const attempt = rateLimit(lockKey, 5, 15 * 60_000);
  if (!attempt.ok) {
    return { ok: false, error: `Too many attempts. For your security, sign-in is paused for ${Math.ceil(attempt.retryAfterSec / 60)} minutes.` };
  }

  // "Remember me" off → strip persistence so the session ends with the browser.
  const store = await cookies();
  const supabase = createServerClient(env.supabaseUrl, env.supabaseKey, {
    cookieOptions: remember ? { maxAge: 60 * 60 * 24 * 30 } : undefined,
    cookies: {
      getAll: () => store.getAll(),
      setAll: (toSet) => {
        for (const { name, value, options } of toSet) {
          const opts = { ...options };
          if (!remember) {
            delete opts.maxAge;
            delete opts.expires;
          }
          store.set(name, value, opts);
        }
      },
    },
  });

  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) {
    if (/email not confirmed/i.test(error.message)) {
      redirect(`/verify?email=${encodeURIComponent(email)}`);
    }
    return {
      ok: false,
      error:
        attempt.remaining <= 1
          ? "That email and password don't match. One more attempt before a 15-minute pause."
          : "That email and password don't match.",
    };
  }

  clearLimit(lockKey);
  redirect(safeNext(next));
}

/* ── Recovery (§10.6) ──────────────────────────────────────────────────── */

export async function requestResetAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const parsed = resetRequestSchema.safeParse({ email: form.get("email") });
  if (!parsed.success) return { ok: false, fields: zodFieldErrors(parsed.error) };
  if (isDemoMode) return { ok: false, error: DEMO_ERROR };

  const limit = rateLimit(`reset:${parsed.data.email}`, 3, 60 * 60_000);
  const supabase = await getServerSupabase();
  if (limit.ok && supabase) {
    await supabase.auth.resetPasswordForEmail(parsed.data.email, {
      redirectTo: `${await requestOrigin()}/auth/callback?type=recovery&next=/reset/update`,
    });
  }
  // Same response whether or not the account exists — no enumeration.
  return { ok: true, email: parsed.data.email };
}

export async function updatePasswordAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const parsed = newPasswordSchema.safeParse({ password: form.get("password") });
  if (!parsed.success) return { ok: false, fields: zodFieldErrors(parsed.error) };
  if (isDemoMode) return { ok: false, error: DEMO_ERROR };
  if (await isPasswordBreached(parsed.data.password)) {
    return { ok: false, fields: { password: "This password has appeared in a data breach. Please choose a different one." } };
  }
  const supabase = await getServerSupabase();
  if (!supabase) return { ok: false, error: DEMO_ERROR };
  const { error } = await supabase.auth.updateUser({ password: parsed.data.password });
  if (error) return { ok: false, error: "Your reset link has expired. Request a new one." };
  // Invalidate every other session on completion.
  await supabase.auth.signOut({ scope: "others" });
  redirect("/dashboard");
}

export async function signOutAction() {
  const supabase = await getServerSupabase();
  await supabase?.auth.signOut();
  redirect("/");
}
