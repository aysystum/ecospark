import Link from "next/link";
import { Button } from "@/components/ui/Button";
import { LogoMark } from "@/components/ui/Logo";

export default function NotFound() {
  return (
    <main className="grain relative grid min-h-[100svh] place-items-center overflow-hidden px-6 text-center">
      <div aria-hidden className="aurora absolute inset-0 -z-10" />
      <div>
        <LogoMark className="mx-auto size-12 opacity-80" />
        <p className="mt-8 font-mono text-sm text-text-3">404</p>
        <h1 className="mt-2 font-display text-4xl font-semibold md:text-5xl">Nothing grows here.</h1>
        <p className="mx-auto mt-4 max-w-sm text-text-2">The page you were looking for doesn&apos;t exist, or it has moved.</p>
        <Button asChild className="mt-8">
          <Link href="/">Back to EcoSpark</Link>
        </Button>
      </div>
    </main>
  );
}
