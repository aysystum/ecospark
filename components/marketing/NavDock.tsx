"use client";

import Link from "next/link";
import { motion, useMotionValue, useReducedMotion, useSpring, useTransform, type MotionValue } from "motion/react";
import { useRef, type ReactNode } from "react";
import { Logo } from "@/components/ui/Logo";
import { Button } from "@/components/ui/Button";

const ITEMS = [
  { href: "#how-it-works", label: "How it works" },
  { href: "#planet", label: "The planet" },
  { href: "#companions", label: "Companions" },
  { href: "#arena", label: "Arena" },
  { href: "#faq", label: "Questions" },
];

/**
 * Spring-driven dock with proximity magnification (§9.2): items scale and
 * lift as the cursor nears — subtler than macOS — and a specular rim follows
 * the pointer along the dock's edge. Keyboard focus gets the same lift.
 */
export function NavDock() {
  const mouseX = useMotionValue(Number.POSITIVE_INFINITY);
  const rimX = useMotionValue(-200);
  const ref = useRef<HTMLDivElement>(null);
  const reduce = useReducedMotion();

  return (
    <header className="pointer-events-none fixed inset-x-0 top-0 z-50 flex justify-center px-3 pt-3 md:pt-4">
      <motion.nav
        ref={ref}
        aria-label="Primary"
        initial={reduce ? false : { y: -30, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ type: "spring", stiffness: 140, damping: 20, delay: 0.15 }}
        onMouseMove={(e) => {
          mouseX.set(e.clientX);
          const r = ref.current?.getBoundingClientRect();
          if (r) rimX.set(e.clientX - r.left);
        }}
        onMouseLeave={() => {
          mouseX.set(Number.POSITIVE_INFINITY);
          rimX.set(-200);
        }}
        className="glass pointer-events-auto relative flex h-14 w-full max-w-5xl items-center gap-2 overflow-hidden rounded-[22px] pl-4 pr-2"
      >
        <SpecularRim x={rimX} />
        <Link href="/" className="mr-2 shrink-0 rounded-lg" aria-label="EcoSpark home">
          <Logo />
        </Link>
        <ul className="mx-auto hidden items-center gap-0.5 md:flex">
          {ITEMS.map((item) => (
            <li key={item.href}>
              <DockItem mouseX={mouseX} href={item.href}>
                {item.label}
              </DockItem>
            </li>
          ))}
        </ul>
        <div className="ml-auto flex items-center gap-1.5 md:ml-0">
          <Button asChild variant="ghost" size="sm" className="hidden sm:inline-flex">
            <Link href="/login">Log in</Link>
          </Button>
          <Button asChild size="sm">
            <Link href="/signup">Start earning</Link>
          </Button>
        </div>
      </motion.nav>
    </header>
  );
}

function DockItem({ mouseX, href, children }: { mouseX: MotionValue<number>; href: string; children: ReactNode }) {
  const ref = useRef<HTMLAnchorElement>(null);
  const distance = useTransform(mouseX, (x) => {
    const r = ref.current?.getBoundingClientRect();
    if (!r || !Number.isFinite(x)) return 999;
    return x - (r.left + r.width / 2);
  });
  const scaleRaw = useTransform(distance, [-140, 0, 140], [1, 1.12, 1]);
  const liftRaw = useTransform(distance, [-140, 0, 140], [0, -2, 0]);
  const scale = useSpring(scaleRaw, { stiffness: 320, damping: 22, mass: 0.4 });
  const y = useSpring(liftRaw, { stiffness: 320, damping: 22, mass: 0.4 });

  return (
    <motion.a
      ref={ref}
      href={href}
      style={{ scale, y }}
      className="block rounded-xl px-3 py-2 text-[0.8125rem] font-medium text-text-2 transition-colors duration-200 hover:bg-white/[0.05] hover:text-text-1 focus-visible:-translate-y-0.5 focus-visible:text-text-1"
    >
      {children}
    </motion.a>
  );
}

function SpecularRim({ x }: { x: MotionValue<number> }) {
  const sx = useSpring(x, { stiffness: 200, damping: 30 });
  const background = useTransform(
    sx,
    (v) => `radial-gradient(160px 60px at ${v}px 0px, rgb(255 255 255 / 0.22), transparent 70%)`,
  );
  return (
    <motion.span
      aria-hidden
      className="pointer-events-none absolute inset-0 rounded-[inherit] [mask:linear-gradient(#000,#000)_content-box_exclude,linear-gradient(#000,#000)] p-px"
      style={{ background }}
    />
  );
}
