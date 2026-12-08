import type { Metadata } from "next";
import { Suspense } from "react";
import { VerifyPanel } from "@/components/auth/VerifyPanel";
import { FormSkeleton } from "../FormSkeleton";

export const metadata: Metadata = { title: "Verify your email" };

export default function VerifyPage() {
  return (
    <Suspense fallback={<FormSkeleton fields={1} />}>
      <VerifyPanel />
    </Suspense>
  );
}
