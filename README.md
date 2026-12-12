# EcoSpark v2

**A sustainability habit tracker with the retention mechanics of a live-service game.**

Do a real-world green action → prove it with a photo → earn **Spark** → spend it on status,
cosmetics, and the Arena. Everything is double-entry accounted, provably fair where it
raises stakes, and audited where someone has power over someone else.

---

## Contents

- [What this is](#what-this-is)
- [The core loop](#the-core-loop)
- [Feature map](#feature-map)
- [Architecture](#architecture)
- [Data model](#data-model)
- [The economy](#the-economy)
- [Trust, fairness and safety](#trust-fairness-and-safety)
- [Quick start](#quick-start)
- [Environment](#environment)
- [Scripts](#scripts)
- [Testing](#testing)
- [Deployment](#deployment)
- [Conventions](#conventions)

---

## What this is

EcoSpark is a Next.js 16 application with a Postgres (Supabase) backend. It is not a
brochure with a login: the whole app is built around one atomic operation — **crediting
Spark for a verified real-world action** — and every other feature either feeds that
operation or spends what it produces.

Three properties shape almost every design decision:

1. **The ledger is the source of truth.** Balances are never written directly. Every change
   in Spark is a row in `ledger_entries`, appended by `post_ledger()`, which also moves the
   wallet in the same transaction. A reconciliation job proves the two agree.
2. **Proof is mandatory and reviewable.** A task cannot complete on a checkmark. Every proof
   carries a photo, every decision carries a reason, and both reach the member.
3. **Anything with stakes is provably fair.** Arena rounds are decided by a committed server
   seed and a client seed, and the verifier ships in the app so a member can check a round
   themselves.

---

## The core loop

```
   ┌──────────────┐   photo   ┌──────────────┐  approve/reject  ┌─────────────┐
   │  Daily line  │ ────────► │  Under review │ ───────────────► │  Verified   │
   │ (5 + bonus)  │           │  (AI + human) │                  │  + Spark    │
   └──────────────┘           └──────────────┘                  └─────────────┘
          ▲                          │ rejection + reason              │
          │                          ▼                                 ▼
   maybe_refill_today_tasks    Resubmit once free            streak · tier · CO₂e
```

- **The line refills itself.** `maybe_refill_today_tasks()` pulls the next slice of the
  shared pool whenever the plate empties, so there is always something to do and never a
  dead end.
- **One task carries a deadline.** The *daily bonus* is the timed dare — it counts down to
  local midnight and pays 1.5×. The ordinary line has no timer; it is open until the day
  rolls over. (A page of countdowns is pressure; one countdown is a game.)
- **Streaks are day-based in the member's own timezone.** Proof submission — not approval —
  is the day that counts, so a slow human review can never cost someone a streak.

---

## Feature map

| Area | What it does | Where |
| --- | --- | --- |
| **Tasks** | Photo-mandatory verification, review reasons on accept *and* reject, custom task proposals, hero artwork, live countdown on the daily bonus only | `app/(app)/tasks`, `lib/tasks`, `lib/data/tasks.ts` |
| **Learn** | 15 courses across eco domains, lessons with inline checks, five-question quizzes, XP + Spark on completion | `app/(app)/learn`, `lib/learn` |
| **Recommendations** | A course agent that reads real activity — dwell time per topic, quizzes, completed tasks — and explains *why* in a sentence anchored to that behaviour | `lib/learn/recommend.ts` |
| **Community** | Feed-first social surface: composer with photo/video, search, filters, like/comment/repost, views, and paid boosts | `app/(app)/community`, `lib/community` |
| **Messages** | Directs and Grove channels, attachments (image/video/file), GIF stickers from admin-curated packs, lightbox, optimistic send | `app/(app)/messages`, `lib/messages` |
| **Arena** | Ten provably-fair casino games plus a trading floor (FX, metals, NSE, crypto) and eco-index perps | `app/(app)/arena`, `lib/arena` |
| **Duels** | Skilled duels posted to a public lobby; the first verified task settles instantly | `app/(app)/duels`, `lib/duels` |
| **Rewards** | Cosmetics shop, loot cases with published odds, shards and a craft bench, equip that paints everywhere | `app/(app)/rewards`, `lib/rewards` |
| **Leaderboards** | Weekly, streak, Grove and all-time boards with a podium, live ranks and prize info | `components/leaderboard` |
| **Agent** | "Fern" — a coach that reads the member's own numbers and can never move Spark | `components/agent`, `lib/agent` |
| **News** | The Green Times: a real-time wire with publisher thumbnails, ten eco beats, in-app reader | `app/api/news` |
| **Globe** | NASA Blue Marble + VIIRS city lights, with a live spark landing where verified tasks happen | `components/three/globe` |
| **Admin** | Full-control staff console: roster deep dives, task pool, reviews, proposals, reports, economy, tables, rewards, GIF packs, audit log | `app/admin`, `components/admin` |
| **Appearance** | Nine full palettes, high contrast, calm motion — applied before first paint | `lib/theme`, `components/settings/ThemePicker.tsx` |

---

## Architecture

### Rendering

Next.js 16 App Router. Routes are **per-request** where they read the viewer
(`export const instant = false` + `await connection()`), because the shell is
personalised — a cached shell per user is a cache miss per user with extra steps. Static
pages (marketing, legal) stay static. The project runs with **Cache Components** enabled,
so route-segment config like `revalidate` is not available; caching is done deliberately
inside modules instead (see *Caching* below).

### Server-first data

Nearly all reads happen in React Server Components through `lib/data/*`, which return
typed view models rather than raw rows. The client receives exactly what it renders. The
few client mutations go through Server Actions (`app/**/actions.ts`) — there is no REST
layer to keep in sync, and no API key reaches the browser.

### The `"use server"` rule that keeps biting

A module marked `"use server"` may export **only async functions**. A `const`, an
`interface`, or a helper object in one is a build error that takes the whole route down
(the symptom is a 500 with *"A 'use server' file can only export async functions"*).

Shared constants and types therefore live beside the action, not in it:
`lib/duels/lobby.ts`, `lib/community/boosts.ts`, `lib/messages/attachments.ts`.

### Caching

Three deliberate layers, each with an explicit lifetime:

- **Module-level caches** in the API routes (`/api/news`, `/api/sparks`, `/api/gifs`) —
  TTL'd, in-flight-coalesced, with a longer "last good" copy so an upstream hiccup serves
  a slightly old answer instead of an empty one.
- **Per-uuid detail caches** for expensive fan-outs (news thumbnails).
- **`revalidatePath`** only on the routes that actually render the changed data. Equipping
  a cosmetic revalidates `/rewards` and `/leaderboard`, not the whole app.

### Writes are optimistic, then corrected

The pattern in `CommunityView`, `RewardsView` and the message thread: paint the intended
state immediately, call the action, then **replace or roll back** from the authoritative
reply. A failed write restores exactly what the member saw before they clicked.

---

## Data model

37 migrations, ~60 tables, ~260 functions. The shape that matters:

```
profiles ──┬── wallets ──────── ledger_entries        (Spark, double-entry)
           ├── user_tasks ───── task_templates        (the daily line)
           ├── user_course_progress ── courses ── lessons ── quizzes
           ├── posts ── comments / post_likes / post_views / post_boosts
           ├── conversations ── messages / conversation_members
           ├── duels                                    (stake, settle, lobby)
           ├── casinos ── casino_bets                   (provably fair rounds)
           ├── perp_positions ── markets ── market_candles
           ├── user_inventory / user_shards / user_pity ── reward_items / loot_box_tables
           └── page_views                               (the recommender's floor)
```

**Row-Level Security is on for every table.** The default is deny; policies are narrow and
often delegated to a `security definer` function that already resolved the viewer's
identity. Two invariants are enforced in the database rather than the app:

- `ledger_entries` is append-only — no `update`/`delete` grant exists for any client role.
- `admin_audit_log` likewise. A staff action that is not written to the audit log did not
  happen.

---

## The economy

Spark is earned, never bought, and **has no monetary value**. That is a product decision
and it is stated in the UI, the terms, and the code.

**Faucets** — verified tasks, streak milestones, courses and quizzes, achievements,
referrals, leaderboard prizes, Grove payouts, world events.

**Sinks** — cases, cosmetics, crafting, streak freezes, rerolls, username changes, Grove
creation, Arena stakes and perp margin, post boosts.

**The taper** is what keeps a long-running account from inflating: `credit_user()` applies a
daily diminishing return to faucet income, so the hundredth task of the week pays less than
the first. The ledger records the raw amount *and* the tapered amount, so a member can see
the difference.

**Integrity** is checkable at all times: `Σ ledger_entries.amount` must equal
`Σ wallets.balance` across every account. The staff console shows the result, and
`admin_reconcile_ledger(apply => true)` appends a `correction` row for any drift rather than
overwriting a balance. (It found and fixed a real 505k drift from stale QA fixtures in this
build.)

---

## Trust, fairness and safety

| Concern | How it's handled |
| --- | --- |
| **Proof** | Photo required for every non-timer proof; the client downscales to ≤2048px and strips EXIF before upload |
| **Review reasons** | `admin_review_task` requires a reason on rejection and delivers one on approval; both land as a notification and on the card |
| **Casino fairness** | Server seed committed (hashed) before the round, revealed after; `FairnessVerifier` recomputes the outcome in the browser |
| **Trading marks** | Quotes from TradingView's public scanner, candle history from Yahoo, Coinbase as crypto spot fallback; the keeper writes the mark that positions settle against, and the chart and the fill are the same tape |
| **Stake limits** | Tier-capped per round and per day; self-exclusion pauses the Arena *and* boosts |
| **Boosts** | Must be somebody else's post; the payer's Spark is debited and the author receives nothing, so an alt account cannot pay itself |
| **Location** | Stored at one decimal (~11 km), rounded in the browser before it is sent; the public spark feed re-checks the privacy switch on every read, so turning the light off hides existing sparks immediately |
| **Moderation** | Reports queue, shadow-ban (the account keeps working but is invisible to others), suspension, per-post report with a reason |
| **Audit** | Every staff mutation calls `admin_audit()` with actor, target, before and after |

---

## Quick start

```bash
npm install
npm run dev          # http://localhost:3000
```

With no credentials the app runs in **demo mode**: every screen is browsable against a
consistent fixture user, sign-up is disabled, and the UI says so rather than failing.

```bash
cp .env.example .env.local     # then fill in the values
node scripts/db-migrate.mjs --seed
```

---

## Environment

Server-only values never enter the client bundle (`lib/env.ts` splits them, and
`server-only` guards the modules that read them).

| Variable | Purpose |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` / `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | The publishable key. Safe in the browser; RLS is what protects the data |
| `SUPABASE_SERVICE_ROLE_KEY` | **Server-only.** Bypasses RLS. Used by the auth callback and a few staff paths |
| `SUPABASE_DB_URL` | Direct/pooler connection for migrations only |
| `FREENEWS_API_KEY` | Primary news wire (real-time, with thumbnails) |
| `GNEWS_API_KEY` | Fallback news wire |
| `AI_PROVIDER_*` | Ordered LLM fallback chain for the agent and proof judging |
| `NEXT_PUBLIC_FORCE_DEMO` | `1` forces demo mode even with credentials present |

---

## Scripts

| Script | What it does |
| --- | --- |
| `npm run dev` | Dev server (Turbopack) |
| `npm run build` | Production build — validates Cache Component rules on every route |
| `npm test` | Vitest: economy, Arena maths, lesson keys, duels |
| `npm run typecheck` | `tsc --noEmit`, strict |
| `npm run lint` | ESLint (Next + React Compiler rules) |
| `node scripts/validate-db.mjs` | Applies every migration + seed to real Postgres (PGlite/WASM) with Supabase shims and runs ~360 functional and RLS assertions |
| `node scripts/db-migrate.mjs [--seed\|--status]` | Applies migrations to `SUPABASE_DB_URL`, tracked in `es_meta.migrations` |
| `node scripts/build-task-art.mjs` | Regenerates the 24 task-hero artworks |
| `node scripts/build-learn-seed.mts` | Rebuilds the course catalogue seed from `lib/learn/catalogue.ts` |
| `node scripts/fetch-nasa-textures.mjs <dir>` | Downloads NASA GIBS mosaics |
| `node scripts/build-earth-textures.mjs <dir>` | Builds the globe texture ladder and tiles |
| `node scripts/build-starmap.mjs <exr>` | Tone-maps NASA star maps |
| `node scripts/render-earth-poster.mjs` | Ray-traces the pre-WebGL poster |

---

## Testing

Four gates, all of which must be green before a commit:

```bash
npx tsc --noEmit          # 0 errors
npx eslint .              # 0 errors
npx vitest run            # 485 assertions
node scripts/validate-db.mjs   # 361 assertions against real Postgres
```

`validate-db.mjs` is the important one. It boots PGlite, applies every migration in order,
shims the Supabase roles, and then **acts as each role in turn** — asserting that a member
cannot read another's wallet, that a non-owner cannot grant Spark, that the ledger
reconciles after a dozen duels, and that RLS denies what it should. It catches the class of
bug that a unit test never will.

---

## Deployment

Vercel. The build is standard Next.js; the only deployment-specific notes are:

1. **Set every variable from the table above** in the project's environment. A missing
   `SUPABASE_SERVICE_ROLE_KEY` degrades gracefully (some features stay off) but a missing
   publishable key sends the app to demo mode.
2. **Apply migrations before deploying code that needs them** —
   `node scripts/db-migrate.mjs` against the production connection string. A server action
   that calls an RPC the database does not have yet fails at runtime, not at build.
3. The direct `db.<ref>.supabase.co` host is IPv6-only; on IPv4 networks use the **Session
   pooler** string.

---

## Conventions

- **Server components by default.** Add `"use client"` only for interactivity, and at the
  leaf.
- **One avatar component.** Every place a person appears renders `components/ui/Avatar`,
  which falls back to initials and paints an equipped frame. A bare username where an
  avatar belongs is a defect.
- **No colour literals in components** unless they come from a token or a cosmetic's own
  palette. The whole app must be repaintable by one attribute.
- **Numbers are tabular**, money is always `formatSpark`, CO₂e is always `formatCo2`.
- **Empty, loading and error states are designed**, not defaulted. A surface with data has
  all three.
- **Never write a wallet.** If Spark moves, it moves through `post_ledger`.
- **Hydration safety**: nothing that depends on the clock or the locale may render during
  the server pass. Resolve it after mount (`PageViewTracker`, `RailStamp`, `dayLabel` all
  follow this rule).
