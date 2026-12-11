import type { Metadata } from "next";
import { Suspense } from "react";
import { LoginForm } from "@/components/auth/LoginForm";
import { FormSkeleton } from "../FormSkeleton";

export const metadata: Metadata = { title: "Log in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  // A dead email link arrives here with ?error=…

  // Rendered on the server so the message is there before any JavaScript runs.
  const params = await searchParams;
  const error = typeof params.error === "string" ? params.error : undefined;

  return (
    <Suspense fallback={<FormSkeleton fields={2} />}>
      <LoginForm initialError={error} />
    </Suspense>
  );
}
