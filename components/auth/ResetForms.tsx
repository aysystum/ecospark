"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { MailCheck } from "lucide-react";
import { requestResetAction, updatePasswordAction, type ActionState } from "@/app/(auth)/actions";
import { Button } from "@/components/ui/Button";
import { Field } from "@/components/ui/Field";
import { PASSWORD_MIN } from "@/lib/auth/schemas";
import { FormError } from "./FormError";

const initial: ActionState = { ok: false };

export function ResetRequestForm() {
  const [state, action, pending] = useActionState(requestResetAction, initial);
  if (state.ok) {
    return (
      <div className="text-center">
        <span className="mx-auto grid size-14 place-items-center rounded-2xl bg-accent/12 text-accent">
          <MailCheck className="size-7" aria-hidden />
        </span>
        <h1 className="mt-6 font-display text-3xl font-semibold">Check your inbox</h1>
        <p className="mt-3 text-sm text-text-2">
          If an account exists for <strong className="text-text-1">{state.email}</strong>, a reset link is on its way. It expires in one hour and
          works once.
        </p>
        <Link href="/login" className="mt-8 inline-block text-sm font-medium text-accent underline-offset-4 hover:underline">
          Back to log in
        </Link>
      </div>
    );
  }
  return (
    <form action={action} noValidate className="space-y-1">
      <h1 className="font-display text-3xl font-semibold tracking-tight">Reset your password</h1>
      <p className="pb-6 text-sm text-text-2">We&apos;ll email you a single-use link.</p>
      <Field label="Email" name="email" type="email" autoComplete="email" placeholder="you@example.com" status={state.fields?.email ? "invalid" : "idle"} message={state.fields?.email} required />
      <FormError message={state.error} />
      <Button type="submit" size="lg" className="mt-2 w-full" loading={pending}>
        Send reset link
      </Button>
      <p className="pt-4 text-center text-sm">
        <Link href="/login" className="text-text-2 underline-offset-4 hover:text-text-1 hover:underline">
          Back to log in
        </Link>
      </p>
    </form>
  );
}

export function UpdatePasswordForm() {
  const [state, action, pending] = useActionState(updatePasswordAction, initial);
  const [pw, setPw] = useState("");
  return (
    <form action={action} noValidate className="space-y-1">
      <h1 className="font-display text-3xl font-semibold tracking-tight">Choose a new password</h1>
      <p className="pb-6 text-sm text-text-2">Every other session will be signed out.</p>
      <Field
        label="New password"
        name="password"
        type="password"
        autoComplete="new-password"
        value={pw}
        onChange={(e) => setPw(e.target.value)}
        status={state.fields?.password ? "invalid" : pw.length >= PASSWORD_MIN ? "valid" : "idle"}
        message={state.fields?.password ?? `${PASSWORD_MIN}+ characters. Long beats complex.`}
        required
      />
      <FormError message={state.error} />
      <Button type="submit" size="lg" className="mt-2 w-full" loading={pending} disabled={pw.length < PASSWORD_MIN}>
        Update password
      </Button>
    </form>
  );
}
