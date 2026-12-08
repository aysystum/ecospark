import { daysUntilAffordable, nextStreakMilestone, tierProgress } from "@/lib/economy";
import { formatSpark } from "@/lib/economy/format";
import type { DashboardData } from "@/lib/data/types";

/**
 * Deterministic fallback responder (§21.3: "a graceful degraded response —
 * never a raw error"). Used when no AI provider is configured or every
 * provider in the route has failed. It answers only from the caller's own
 * context bundle, so it can never leak another user's data, and like the real
 * agent it never moves Spark.
 */
export function localAgentReply(message: string, ctx: DashboardData): string {
  const q = message.toLowerCase();
  const v = ctx.viewer;
  const active = ctx.tasks.filter((t) => t.state === "active");
  const bonus = active.find((t) => t.isDailyBonus);
  const avgDaily = Math.max(1, Math.round(ctx.sparkline.slice(-14).reduce((a, b) => a + Math.max(0, b), 0) / 14));

  const priceMatch = q.match(/(\d[\d,]{2,})/);
  if (/afford|buy|enough/.test(q)) {
    const price = priceMatch ? Number(priceMatch[1].replace(/,/g, "")) : 12_000;
    const days = daysUntilAffordable(v.balance, price, avgDaily);
    if (days === 0) return `Yes — you have ${formatSpark(v.balance)} spendable, which covers ${formatSpark(price)} with ${formatSpark(v.balance - price)} to spare.`;
    if (days === null) return `Not yet: ${formatSpark(price)} against your ${formatSpark(v.balance)}. Complete a few tasks and I can project a date.`;
    return `Not yet — it's ${formatSpark(price)} and you have ${formatSpark(v.balance)}. At your recent pace of about ${formatSpark(avgDaily)} a day, that's ${days} day${days === 1 ? "" : "s"} away${bonus ? `. Today's bonus task (${bonus.title.toLowerCase()}, +${bonus.spark}) shortens it` : ""}.`;
  }

  if (/streak|midnight|freeze/.test(q)) {
    const next = nextStreakMilestone(v.streakCurrent);
    const verifiedToday = ctx.tasks.some((t) => t.state === "verified");
    return `You're on a ${v.streakCurrent}-day streak (best: ${v.streakBest}). ${verifiedToday ? "Today is already safe — you've verified a task." : "One verified task before your local midnight keeps it alive."}${next ? ` ${next.days - v.streakCurrent} more days to the ${next.days}-day milestone (+${formatSpark(next.reward)} Spark).` : ""} You hold ${v.streakFreezes} freeze${v.streakFreezes === 1 ? "" : "s"}.`;
  }

  if (/why|balance|ledger|have/.test(q) && /spark|balance|have/.test(q)) {
    return `You have ${formatSpark(v.balance)} spendable and ${formatSpark(v.locked)} locked in open Arena positions or markets. Lifetime earned: ${formatSpark(v.lifetimePoints)}. Every line is in your Wallet ledger — tap any entry to see the task, bet or purchase behind it.`;
  }

  if (/tier|level|rank up|next tier/.test(q)) {
    const p = tierProgress(v.lifetimePoints);
    return p.next
      ? `You're ${p.tier.name} — ${Math.round(p.pct * 100)}% of the way to ${p.next.name}. ${formatSpark(p.toNext)} more lifetime Spark unlocks ${p.next.unlocks.join(" and ").toLowerCase()}. Spending never sets you back.`
      : `You're Old Growth — the top tier. Prestige is next: reset the badge, keep everything, and earn +2% permanently.`;
  }

  if (/leaderboard|rank|place|week/.test(q)) {
    const me = ctx.leaderboard.neighbours.find((n) => n.isViewer);
    const above = me && ctx.leaderboard.neighbours.find((n) => n.rank === me.rank - 1);
    if (me && above) return `You're ${ordinal(me.rank)} this week with ${formatSpark(me.score)}. @${above.username} is ${formatSpark(above.score - me.score)} ahead. ${bonus ? `Your bonus task alone is worth ${bonus.spark}.` : ""}`;
    return "The weekly board closes Sunday 23:59:59 UTC. Every verified task counts toward it.";
  }

  if (/arena|bet|casino|dice|crash|gamble/.test(q)) {
    return "Every casino game returns 97% on average — a 3% house edge applied once, never compounded. That means over many rounds you should expect to lose about 3 Spark per 100 wagered. I can explain any game's maths, but I won't suggest a bet.";
  }

  // Default: what should I do next?
  if (active.length === 0) return "You've cleared everything assigned today — impressive. The Pool tab has more if you want them, at the daily taper rate.";
  const pick = bonus ?? [...active].sort((a, b) => b.spark - a.spark)[0];
  return `Best next move: ${pick.title.toLowerCase()} — +${pick.spark} Spark${pick.isDailyBonus ? " at 1.5× as today's bonus" : ""}. ${active.length - 1 > 0 ? `${active.length - 1} more task${active.length - 1 === 1 ? "" : "s"} after that.` : "It's your last one today."}`;
}

function ordinal(n: number) {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}
