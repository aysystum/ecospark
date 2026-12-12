/**
 * Boost pricing, shared by the composer UI and the server action. It lives
 * outside `actions.ts` because a `"use server"` module may only export async
 * functions — a `const` export there is a build error.
 *
 * The server is the authority on price (`boost_price()` in Postgres); these
 * numbers exist so the button can show the cost before the click.
 */
export const BOOST_TIERS = [
  { hours: 6, spark: 150, label: "6 hours" },
  { hours: 24, spark: 500, label: "A day" },
  { hours: 72, spark: 1200, label: "3 days" },
] as const;

export type BoostHours = (typeof BOOST_TIERS)[number]["hours"];

export function boostPrice(hours: number): number | null {
  return BOOST_TIERS.find((t) => t.hours === hours)?.spark ?? null;
}
