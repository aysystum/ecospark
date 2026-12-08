import { getImpactStats } from "@/lib/data/impact";
import { formatCo2, formatSpark } from "@/lib/economy/format";
import { cn } from "@/lib/cn";

export async function ImpactCounter() {
  const stats = await getImpactStats();
  const items = [
    { label: "Actions verified", value: stats ? formatSpark(stats.tasksVerified) : null },
    { label: "CO₂e averted", value: stats ? formatCo2(stats.co2Grams) : null },
    { label: "Active this week", value: stats ? formatSpark(stats.activeUsers7d) : null },
  ];
  return (
    <div className="glass grid grid-cols-3 divide-x divide-line overflow-hidden rounded-[var(--radius-lg)] md:max-w-2xl">
      {items.map((item) => (
        <div key={item.label} className="px-4 py-4 md:px-6">
          <div className={cn("font-display text-xl font-semibold tabular md:text-2xl", item.value ? "text-text-1" : "text-text-3")}>
            {item.value ?? "—"}
          </div>
          <div className="mt-0.5 text-xs text-text-3 md:text-[0.8125rem]">{item.label}</div>
        </div>
      ))}
      {!stats && (
        <p className="col-span-3 border-t border-line px-4 py-2 text-[0.6875rem] text-text-3 md:px-6">
          Live platform totals — counting from the first verified action. We never show a made-up number.
        </p>
      )}
    </div>
  );
}

export function ImpactCounterSkeleton() {
  return <div className="glass h-[82px] rounded-[var(--radius-lg)] md:max-w-2xl" />;
}
