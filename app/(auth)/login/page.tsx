import type { Metadata } from "next";
import { Suspense } from "react";
import { LoginForm } from "@/components/auth/LoginForm";
import { FormSkeleton } from "../FormSkeleton";

export const metadata: Metadata = { title: "Log in" };

export default function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  // A dead email link arrives here with ?error=…

  // Rendered on the server so the message is there before any JavaScript
  // runs. The read stays inside the streamed boundary, so the shell can
  // still prerender when the build asks for it.
  return (
    <Suspense fallback={<FormSkeleton fields={2} />}>
      <LoginContent searchParams={searchParams} />
    </Suspense>
  );
}

async function LoginContent({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const error = typeof params.error === "string" ? params.error : undefined;
  return <LoginForm initialError={error} />;
}
