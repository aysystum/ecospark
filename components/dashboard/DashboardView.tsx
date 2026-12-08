import Link from "next/link";
import {
  ArrowRight,
  Bell,
  BookOpen,
  Camera,
  Check,
  CircleDot,
  Clock,
  Globe,
  Hand,
  ListChecks,
  Timer,
  Trophy,
} from "lucide-react";
import { Chip } from "@/components/ui/Badge";
import { Companion } from "@/components/companions/Companion";
import { CourseCover } from "@/components/learn/CourseCover";
import { SparkIcon } from "@/components/ui/SparkIcon";
import { formatCo2, formatSpark } from "@/lib/economy/format";
import type { DashboardData, TodayTask } from "@/lib/data/types";
import { cn } from "@/lib/cn";
import { GlobePanel } from "./GlobePanel";
import { NewsCard } from "./NewsCard";
import { BalanceCard, SeasonCountdown, Stagger, StreakCard, TierCard } from "./Widgets";

function greeting(tz: string) {
  const h = Number(new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", hour12: false }).format(new Date())) % 24;
  return h < 5 ? "Still up" : h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}

export function DashboardView({ data }: { data: DashboardData }) {
  const v = data.viewer;
  const active = data.tasks.filter((t) => t.state === "active").length;
  const companion = v.companion ?? "fern";

  return (
    <div className="space-y-5">
      {/* Greeting + agent's daily brief (§19.2, §21.2) */}
      <Stagger i={0}>
        <section aria-labelledby="brief-title" className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <h1 id="brief-title" className="font-display text-3xl font-semibold tracking-tight md:text-[2.4rem]">
              {greeting(v.timezone)}, {v.displayName}.
            </h1>
            <p className="mt-1 text-sm text-text-3">
              {active > 0 ? `${active} task${active === 1 ? "" : "s"} waiting` : "All clear for today"} · Weekly board closes in{" "}
              <SeasonCountdown endsAt={data.leaderboard.seasonEndsAt} />
            </p>
          </div>
        </section>
      </Stagger>

      <Stagger i={1}>
        <div className="glass grain relative flex gap-4 overflow-hidden rounded-[var(--radius-xl)] p-4 md:p-5">
          <div aria-hidden className="absolute inset-y-0 left-0 w-1 bg-gradient-to-b from-accent to-accent-2" />
          <span className="relative hidden size-14 shrink-0 place-items-center sm:grid">
            <Companion id={companion} size={60} />
          </span>
          <div className="min-w-0">
            <p className="text-[0.6875rem] font-semibold uppercase tracking-[0.16em] text-accent">Today&apos;s brief</p>
            <p className="mt-1 text-[0.9375rem] leading-relaxed text-text-1 md:text-base">{data.brief}</p>
          </div>
        </div>
      </Stagger>

      {/* Header stats */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <Stagger i={2}>
          <BalanceCard data={data} />
        </Stagger>
        <Stagger i={3}>
          <TierCard data={data} />
        </Stagger>
        <Stagger i={4} className="sm:col-span-2 xl:col-span-1">
          <StreakCard data={data} />
        </Stagger>
      </div>

      {/* Globe + today's tasks */}
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <Stagger i={5}>
          <section aria-labelledby="globe-title" className="relative h-[420px] rounded-[var(--radius-xl)] border border-line md:h-[520px]">
            {/* The heading stays in the document for assistive tech; the visual copy rides in the globe overlay. */}
            <h2 id="globe-title" className="sr-only">
              Live world
            </h2>
            <GlobePanel
              location={v.location}
              mode={v.mode}
              overlay={
                <div className="flex items-center justify-between p-5">
                  <span className="flex items-center gap-2 text-sm font-medium text-white">
                    <Globe className="size-4 text-accent" aria-hidden /> Live world
                  </span>
                  <Chip tone="accent" className="bg-black/40 backdrop-blur-md">
                    <CircleDot className="size-3 animate-pulse" aria-hidden /> {v.mode === "demo" ? "Simulated activity" : "Live"}
                  </Chip>
                </div>
              }
            />
          </section>
        </Stagger>
        <Stagger i={6}>
          <TodayTasks tasks={data.tasks} />
        </Stagger>
      </div>

      {/* Lower row */}
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-5">
        <Stagger i={7}>
          <LeaderboardSnapshot data={data} />
        </Stagger>
        <Stagger i={8}>
          <CoursesCard data={data} />
        </Stagger>
        <Stagger i={9}>
          <NewsCard />
        </Stagger>
        <Stagger i={10}>
          <EventCard data={data} />
        </Stagger>
        <Stagger i={11}>
          <NotificationsCard data={data} />
        </Stagger>
      </div>
    </div>
  );
}

/* ── Today's tasks ─────────────────────────────────────────────────────── */

const proofIcon = { photo: Camera, receipt: Camera, timer: Timer, checkbox: Hand, quiz: BookOpen, geo: Globe, none: Hand } as const;

function TodayTasks({ tasks }: { tasks: TodayTask[] }) {
  const done = tasks.filter((t) => t.state === "verified").length;
  return (
    <section aria-labelledby="today-title" className="glass flex h-full flex-col rounded-[var(--radius-xl)] p-5">
      <div className="flex items-center justify-between">
        <h2 id="today-title" className="flex items-center gap-2 text-sm font-medium">
          <ListChecks className="size-4 text-accent" aria-hidden /> Today
        </h2>
        <span className="text-xs text-text-3 tabular">
          {done}/{tasks.length} verified
        </span>
      </div>
      <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-line">
        <div className="h-full rounded-full bg-gradient-to-r from-accent to-accent-2 transition-[width] duration-1000" style={{ width: `${tasks.length ? (done / tasks.length) * 100 : 0}%` }} />
      </div>
      <ul className="mt-4 flex-1 space-y-2">
        {tasks.map((t) => {
          const Icon = proofIcon[t.proof];
          const color = `var(--cat-${t.category})`;
          return (
            <li key={t.id}>
              <Link
                href="/tasks"
                className={cn(
                  "group flex items-center gap-3 rounded-[var(--radius-md)] border border-transparent px-2.5 py-2 transition-colors hover:border-line hover:bg-white/[0.03]",
                  t.state === "verified" && "opacity-55",
                )}
              >
                <span className="grid size-8 shrink-0 place-items-center rounded-lg" style={{ background: `color-mix(in oklab, ${color} 15%, transparent)`, color }}>
                  {t.state === "verified" ? <Check className="size-4" aria-hidden /> : <Icon className="size-4" aria-hidden />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className={cn("block truncate text-sm", t.state === "verified" && "line-through decoration-text-3")}>{t.title}</span>
                  <span className="flex items-center gap-2 text-[0.6875rem] text-text-3">
                    {t.isDailyBonus && <span className="font-semibold uppercase tracking-wider text-spark">1.5× bonus</span>}
                    {t.state === "submitted" && <span className="text-info">Under review</span>}
                    {t.co2Grams > 0 && <span>{formatCo2(t.co2Grams)} CO₂e</span>}
                  </span>
                </span>
                <span className="flex items-center gap-1 text-sm font-semibold text-spark tabular">
                  +{t.spark}
                  <SparkIcon className="size-3" />
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
      <Link href="/tasks" className="mt-3 inline-flex items-center gap-1 self-start text-sm font-medium text-accent hover:underline">
        Open tasks <ArrowRight className="size-3.5" aria-hidden />
      </Link>
    </section>
  );
}

/* ── Lower row cards ───────────────────────────────────────────────────── */

function Card({ title, icon, href, children }: { title: string; icon: React.ReactNode; href: string; children: React.ReactNode }) {
  return (
    <section className="panel flex h-full flex-col rounded-[var(--radius-xl)] p-5">
      <div className="flex items-center justify-between">
        <h2 className="flex items-center gap-2 text-sm font-medium">
          {icon}
          {title}
        </h2>
        <Link href={href} className="rounded-md p-1 text-text-3 transition-colors hover:text-text-1" aria-label={`Open ${title}`}>
          <ArrowRight className="size-4" />
        </Link>
      </div>
      <div className="mt-4 flex-1">{children}</div>
    </section>
  );
}

function LeaderboardSnapshot({ data }: { data: DashboardData }) {
  const rows = data.leaderboard.neighbours;
  return (
    <Card title="This week" icon={<Trophy className="size-4 text-spark" aria-hidden />} href="/leaderboard">
      {rows.length === 0 ? (
        <p className="text-sm text-text-3">Complete a task to enter this week&apos;s board.</p>
      ) : (
        <ol className="space-y-1.5">
          {rows.map((r) => (
            <li key={r.rank} className={cn("flex items-center gap-3 rounded-lg px-2 py-1.5 text-sm", r.isViewer && "bg-accent/10 ring-1 ring-accent/30")}>
              <span className="w-6 text-xs text-text-3 tabular">#{r.rank}</span>
              <span className={cn("min-w-0 flex-1 truncate", r.isViewer ? "font-semibold text-text-1" : "text-text-2")}>
                {r.isViewer ? "You" : `@${r.username}`}
              </span>
              <span className="tabular text-text-2">{formatSpark(r.score)}</span>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}

function CoursesCard({ data }: { data: DashboardData }) {
  return (
    <Card title="Keep learning" icon={<BookOpen className="size-4 text-[var(--cat-learning)]" aria-hidden />} href="/learn">
      {data.courses.length === 0 ? (
        <p className="text-sm text-text-3">Your agent will recommend a first course after a few tasks.</p>
      ) : (
        <ul className="space-y-3">
          {data.courses.map((c) => (
            <li key={c.slug} className="flex items-center gap-3">
              <CourseCover cover={c.cover} className="size-11 shrink-0 overflow-hidden rounded-lg" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm">{c.title}</p>
                <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-line">
                  <div className="h-full rounded-full bg-[var(--cat-learning)]" style={{ width: `${(c.lessonsDone / c.lessonsTotal) * 100}%` }} />
                </div>
                <p className="mt-1 text-[0.6875rem] text-text-3 tabular">
                  {c.lessonsDone}/{c.lessonsTotal} lessons · +{c.reward} on completion
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function EventCard({ data }: { data: DashboardData }) {
  const e = data.event;
  return (
    <Card title="World event" icon={<Globe className="size-4 text-accent" aria-hidden />} href="/community">
      {!e ? (
        <p className="text-sm text-text-3">No world event running. The next one is announced on the globe.</p>
      ) : (
        <div>
          <p className="text-sm font-medium">{e.name}</p>
          <p className="mt-1 line-clamp-2 text-xs text-text-3">{e.description}</p>
          <div className="mt-4 h-2 overflow-hidden rounded-full bg-line">
            <div className="h-full rounded-full bg-gradient-to-r from-accent to-accent-2 shadow-[0_0_12px_var(--accent-glow)]" style={{ width: `${Math.min(100, (e.progress / e.target) * 100)}%` }} />
          </div>
          <div className="mt-2 flex justify-between text-[0.6875rem] text-text-3 tabular">
            <span>
              {formatSpark(e.progress)} / {formatSpark(e.target)} {e.unit}
            </span>
            <span className="flex items-center gap-1">
              <Clock className="size-3" aria-hidden />
              <SeasonCountdown endsAt={e.endsAt} />
            </span>
          </div>
        </div>
      )}
    </Card>
  );
}

function NotificationsCard({ data }: { data: DashboardData }) {
  return (
    <Card title="Recent" icon={<Bell className="size-4 text-info" aria-hidden />} href="/notifications">
      {data.notifications.length === 0 ? (
        <p className="text-sm text-text-3">Nothing yet.</p>
      ) : (
        <ul className="space-y-3">
          {data.notifications.slice(0, 3).map((n) => (
            <li key={n.id} className="flex gap-2.5">
              <span aria-hidden className={cn("mt-1.5 size-1.5 shrink-0 rounded-full", n.read ? "bg-line-strong" : "bg-accent shadow-[0_0_8px_var(--accent)]")} />
              <div className="min-w-0">
                <p className="truncate text-sm">{n.title}</p>
                <p className="truncate text-xs text-text-3">{n.body}</p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
