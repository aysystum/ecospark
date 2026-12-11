"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useActionState, useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { signInAction, type ActionState } from "@/app/(auth)/actions";
import { Button } from "@/components/ui/Button";
import { Field } from "@/components/ui/Field";
import { FormError } from "./FormError";

const initial: ActionState = { ok: false };

export function LoginForm({ initialError }: { initialError?: string } = {}) {
  const params = useSearchParams();
  const [state, action, pending] = useActionState(signInAction, initial);
  const [show, setShow] = useState(false);
  const linkError = params.get("error");

  return (
    <form action={action} noValidate className="space-y-1">
      <h1 className="font-display text-3xl font-semibold tracking-tight">Welcome back</h1>
      <p className="pb-6 text-sm text-text-2">
        New here?{" "}
        <Link href="/signup" className="font-medium text-accent underline-offset-4 hover:underline">
          Create an account
        </Link>
      </p>
      <input type="hidden" name="next" value={params.get("next") ?? ""} />
      <Field label="Email" name="email" type="email" autoComplete="email" inputMode="email" placeholder="you@example.com" status={state.fields?.email ? "invalid" : "idle"} message={state.fields?.email} required />
      <Field
        label="Password"
        hint={
          <Link href="/reset" className="text-text-2 underline-offset-4 hover:text-text-1 hover:underline">
            Forgot?
          </Link>
        }
        name="password"
        type={show ? "text" : "password"}
        autoComplete="current-password"
        status={state.fields?.password ? "invalid" : "idle"}
        message={state.fields?.password}
        adornment={
          <button type="button" onClick={() => setShow((s) => !s)} className="rounded-md p-1 text-text-3 hover:text-text-1" aria-label={show ? "Hide password" : "Show password"} aria-pressed={show}>
            {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
          </button>
        }
        required
      />
      <label className="flex cursor-pointer items-center gap-2.5 pb-3 text-sm text-text-2">
        <input type="checkbox" name="remember" defaultChecked className="size-4 rounded accent-[var(--accent)]" />
        Keep me signed in for 30 days
      </label>
      <FormError message={state.error ?? linkError ?? initialError} />
      <Button type="submit" size="lg" className="mt-2 w-full" loading={pending}>
        Log in
      </Button>
      <p className="pt-4 text-center text-xs text-text-3">Google and Apple sign-in arrive in Phase 3.</p>
    </form>
  );
}
