"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { RotateCw, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/Button";

/**
 * Shared error state for the Settings, Notifications and profile routes.
 * Server errors arrive with a digest instead of a message in production, so
 * the digest is shown as a reference the user can quote to support.
 */
export function RouteError({
  error,
  retry,
  title,
  body,
}: {
  error: unknown;
  retry: () => void;
  title: string;
  body: string;
}) {
  const [retrying, setRetrying] = useState(false);
  const digest = error instanceof Error && "digest" in error && typeof error.digest === "string" ? error.digest : null;

  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div role="alert" className="grid min-h-[60vh] place-items-center px-2 py-10">
      <div className="panel grain relative w-full max-w-lg overflow-hidden rounded-[var(--radius-xl)] p-7 text-center md:p-9">
        <div aria-hidden className="pointer-events-none absolute -top-24 left-1/2 size-64 -translate-x-1/2 rounded-full bg-warn/10 blur-3xl" />
        <span className="relative mx-auto grid size-14 place-items-center rounded-2xl border border-warn/30 bg-warn/10 text-warn">
          <TriangleAlert className="size-6" aria-hidden />
        </span>
        <h1 className="relative mt-5 font-display text-2xl font-semibold tracking-tight">{title}</h1>
        <p className="relative mx-auto mt-2 max-w-sm text-sm leading-relaxed text-text-2">{body}</p>
        <div className="relative mt-7 flex flex-col justify-center gap-2 sm:flex-row">
          <Button
            loading={retrying}
            onClick={() => {
              setRetrying(true);
              retry();
              // retry() re-renders the segment; if it fails again this boundary stays mounted.
              window.setTimeout(() => setRetrying(false), 1500);
            }}
          >
            <RotateCw className="size-4" aria-hidden /> Try again
          </Button>
          <Button asChild variant="secondary">
            <Link href="/dashboard">Back to the dashboard</Link>
          </Button>
        </div>
        {digest && (
          <p className="relative mt-6 text-xs text-text-3">
            If this keeps happening, contact support and quote <span className="font-mono text-text-2">{digest}</span>.
          </p>
        )}
      </div>
    </div>
  );
}
