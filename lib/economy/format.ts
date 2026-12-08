const full = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });

/** 12,480 — always tabular in the UI via the `tabular` utility. */
export function formatSpark(n: number): string {
  return full.format(Math.trunc(n));
}

/** 12.5K — for dense surfaces like leaderboards and chips. */
export function formatSparkCompact(n: number): string {
  return Math.abs(n) < 10_000 ? formatSpark(n) : compact.format(n);
}

export function formatSigned(n: number): string {
  return `${n > 0 ? "+" : n < 0 ? "−" : ""}${formatSpark(Math.abs(n))}`;
}

/** CO₂ grams → "1.2 kg" / "640 g" / "3.4 t". */
export function formatCo2(grams: number): string {
  if (grams >= 1_000_000) return `${(grams / 1_000_000).toFixed(1)} t`;
  if (grams >= 1_000) return `${(grams / 1_000).toFixed(1)} kg`;
  return `${Math.round(grams)} g`;
}
