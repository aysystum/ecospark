import type { ReactNode } from "react";

/**
 * The staff shell: no member rail, no agent dock, no marketing chrome. A dark
 * room with one job. Everything here is gated a layer above.
 */
export default function AdminLayout({ children }: { children: ReactNode }) {
  return (
    <div className="relative min-h-[100dvh] bg-[#05080a] text-text-1">
      <div
        aria-hidden
        className="pointer-events-none fixed inset-0 opacity-70"
        style={{
          background:
            "radial-gradient(60% 50% at 15% 0%, rgba(70,240,160,0.10), transparent 70%), radial-gradient(45% 45% at 90% 10%, rgba(255,176,58,0.07), transparent 70%), radial-gradient(70% 60% at 50% 110%, rgba(79,157,255,0.06), transparent 70%)",
        }}
      />
      <div aria-hidden className="grain pointer-events-none fixed inset-0 opacity-[0.035]" />
      <div className="relative">{children}</div>
    </div>
  );
}
