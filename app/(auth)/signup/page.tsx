import type { Metadata } from "next";
import { Suspense } from "react";
import { SignupForm } from "@/components/auth/SignupForm";
import { FormSkeleton } from "../FormSkeleton";

export const metadata: Metadata = { title: "Create your account" };

export default function SignupPage() {
  return (
    <Suspense fallback={<FormSkeleton fields={4} />}>
      <SignupForm />
    </Suspense>
  );
}
