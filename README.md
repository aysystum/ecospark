# EcoSpark v2

**A sustainability habit tracker with the retention mechanics of a live-service game.**
Real-world climate action → verified → **Spark** → status, cosmetics, the Arena.

Built from `../EcoSpark-v2-Master-Spec.md`. Section references (§) below point into that spec.

---

## Quick start

```bash
npm install
npm run dev          # http://localhost:3000
```

With no Supabase credentials the app runs in **demo mode**: the landing page, auth screens and the whole authenticated app are browsable, backed by a consistent fixture user. Sign-up is disabled until a backend is connected, and the UI says so honestly.

| Script | What it does |
| --- | --- |
| `npm run dev` | Dev server (Turbopack) |
| `npm run build` | Production build — validates Cache Components rules on every route |
| `npm test` | Vitest: economy maths and Arena maths |
| `npm run typecheck` | `tsc --noEmit`, strict |
| `npm run lint` | ESLint (Next + React Compiler rules) |
| `node scripts/validate-db.mjs` | Applies every migration + seed to real Postgres (PGlite/WASM) with Supabase shims and runs functional and RLS assertions |
| `node scripts/db-migrate.mjs [--seed\|--status]` | Applies migrations to the database in `SUPABASE_DB_URL` (tracked in `es_meta.migrations`) |
| `node scripts/fetch-nasa-textures.mjs <dir> [date]` | Downloads and stitches NASA GIBS mosaics (Blue Marble NG, Black Marble, land mask, NOAA-20/21 VIIRS) |
| `node scripts/build-earth-textures.mjs <dir>` | Builds the globe texture ladder and 16K tiles; extracts one real day of clouds |
| `node scripts/build-starmap.mjs <exr>` | Tone-maps NASA SVS Deep Star Maps 2020 into the sky texture |
| `node scripts/render-earth-poster.mjs` | Ray-traces the still used before WebGL starts (and on devices without it) |

## Connecting Supabase

1. Copy `.env.example` to `.env.local` and fill in the project URL and publishable (anon) key. Remove `NEXT_PUBLIC_FORCE_DEMO=1` if it is set — it forces demo mode even with credentials present.
2. Put `SUPABASE_SERVICE_ROLE_KEY` in `.env.local` yourself. It bypasses RLS; it is only read server-side (`lib/supabase/admin.ts`, guarded by `server-only`).
3. Run `node scripts/db-migrate.mjs --seed`. The direct `db.<ref>.supabase.co` host is IPv6-only; on IPv4 networks put the **Session pooler** string from Project Settings → Database in `SUPABASE_DB_URL`.
4. Enable the custom access-token hook in the dashboard so the admin `app_role` claim reaches JWTs (§6.2).
5. Configure a real SMTP provider (Resend / Postmark / SES) before inviting anyone. Supabase's default mailer is limited to ~4 emails an hour (§10.4).

## What's built

| Phase (§26) | Status |
| --- | --- |
| **0 · Foundations** | Next.js 16 + strict TS + Tailwind 4 design tokens, six themes, Supabase clients, `proxy.ts` gate, security headers, CI, economy library with tests. Migrations: in progress. |
| **1 · Auth & profile** | Signup (live username check, zxcvbn strength meter, HIBP breach check, referral resolution, 18+ and terms), verify (3s polling, resend with backoff, 6-digit code), callback, login (lockout, remember-me), reset, onboarding with the 200 Spark welcome grant. |
| **2 · Core loop (UI + server path)** | Tasks: Active / Completed / Pool tabs, full task cards with expiry countdowns, proof sheet per type (photo with camera capture, client downscale and server-side EXIF strip via sharp; server-anchored timer; self-declared; quiz), verify → dissolve → balance roll-up. Live path: photos go to the private `proofs` bucket and the review queue; self-declared and timer proofs verify through `verify_user_task`. AI vision verification lands with the provider registry. |
| **4 · Dashboard & globe** | Brief, live balance with sparkline, tier ring, streak flame with local-midnight countdown, today's tasks, leaderboard snapshot, courses, world event, notifications. The photoreal NASA globe (below) with live activity pulses and a seamless full-screen explorer. |
| **3 · Agent (partial)** | Persistent dock with streaming replies from a server-built, single-user context. Deterministic responder until the provider registry lands. |
| **9 · Landing** | Original procedural hero — a root system growing through a sphere of dark water (§9.1); the loop, live-demo features, the real-Earth planet section, companions, Arena, tier ladder on the real progression curve, promises, FAQ. JSON-LD, OG image. |
| **6 · Arena maths** | `lib/arena`: provably-fair HMAC core and all ten games, perps, parimutuel and the price oracle — pure, exhaustively tested (see `lib/arena/README.md` for the public verification algorithm and spec errata). |
| **6 · Arena (full)** | `/arena`: all ten games playable — Crash (server-clock cash-outs, resumable rounds), Dice, Limbo, Mines, Plinko (replays the recorded path), Hi-Lo, Keno, Tower, Wheel, Blackjack (splits, doubles, naturals settle at deal). Tier-scaled bet caps, self-exclusion honoured, session reminders, live bet feed with session RTP. Cases share the Arena's committed seed pair; `/arena/fair` recomputes any bet in-browser from the revealed seed. |
| **Duels (§23.2)** | `/duels`: 1v1 challenges with Spark stakes and a 5% rake — categories, windows from a 10-minute sprint to a week, a lobby of open challenges, and scoring counted from the viewer's real ledger (verified tasks are how you win). Rivals simulate on a seeded pace; settlement writes compensating ledger lines. |
| **5 · Progression (partial)** | `/leaderboard`: weekly (real ledger score since Monday UTC, Sunday 23:59:59 UTC close with live countdown and prize table), streak, Grove and all-time boards with the viewer slotted at their true rank. `/rewards`: shop (six rarities, direct buy) with vector art for every catalogue type, loot cases with pity timers and a rolling reel, duplicates that pay Spark instead of a second copy, the craft bench (10 shards + Spark co-pay → next rarity), equip/unequip for every slot, and a live loadout studio. `/learn`: catalogue with prerequisite chains and the full course player — lessons resume anywhere, inline checks, and a server-graded quiz paying the course reward once (+25% perfect). |
| **15 · Wallet** | Spendable vs locked, 30-day net sparkline, the append-only ledger filterable by group and searchable, expandable rows with balance-after and references, CSV export. |
| **Database** | 18 migrations: schema, append-only ledger with idempotency and the daily taper, RLS and column grants, SECURITY DEFINER RPCs for the whole core loop plus the Arena (seeds, bets, rounds, perps, markets), realtime, storage buckets, jobs. Validated locally on every change (334 assertions). |

Only community, messages and the admin panel remain holding pages, stating what ships and in which phase.

## Architecture

```
app/
  (marketing)/      landing, legal               — static
  (auth)/           signup, login, verify, reset — static shells, server actions
  (app)/            authenticated shell + sections — partial prerender, data streams behind Suspense
  auth/callback/    email confirmation + recovery landing (§10.5)
  api/              username/referral checks, agent chat (streaming)
lib/
  economy/          tiers, faucets, sinks, taper — pure, tested (§7)
  arena/            provably-fair RNG + per-game maths — pure, tested (§20)
  auth/             zod schemas, rate limits, breach check, strength meter
  data/             Data Access Layer: one place that reads the session (getViewer, getDashboard)
  supabase/         server / browser / admin / anon / proxy clients
  three/            capability probe + quality tiers (§24.2), seeded RNG
components/
  three/hero/       landing scene: root geometry, GLSL, adaptive renderer
  shell/            sidebar, mobile tab bar, top bar, streak flame, live wallet store
  agent/            agent dock
  dashboard/        dashboard widgets and onboarding
supabase/           migrations + seed
```

## The globe (§24.3)

The planet is real data end to end, rendered with custom GLSL in react-three-fiber:

- **Surface** — NASA Blue Marble Next Generation (shaded relief + bathymetry). A capability-picked ladder ships with the app (2K preview → 8K), plus 16K detail patches streamed when zoomed. Below ~1.6 Earth radii the explorer streams NASA's own WMTS tiles from GIBS at up to the dataset's native **500 m/pixel** (levels 6–7), nearest-first, LRU-evicted with GPU memory released.
- **Night** — VIIRS Black Marble city lights, also streamed at 500 m close in, dimmed under clouds.
- **Clouds** — one real day (29 Nov 2026) from NOAA-20 and NOAA-21 VIIRS, extracted against the cloud-free Blue Marble; the two passes cancel sun glint; polar night is filled with seamless 3D noise. Bicubic sampling when magnified; the deck thins on descent so the ground reads.
- **Light** — in live mode the sun sits at the true subsolar point (solar ephemeris + GMST, `lib/three/sun.ts`); terminator, glint, twilight scattering and atmosphere follow it. The sky is the NASA SVS Deep Star Map rotated by sidereal time.
- **Performance** — texture detail is fixed by capability (memory), never by the frame-time monitor, which only trades pixel ratio and post-processing. The stage lives in a body-level portal so the explorer can expand from any card to full screen without ancestor transforms trapping it.

**Rules that matter (§4.3).** Spark only moves server-side, through `credit_user()`. The client renders the authoritative `wallets` row it receives over Realtime and never computes a payout. `lib/economy` and `lib/arena` have no I/O.

## Decisions taken on the spec's open questions

- **Sylva landing (§3.1):** not used. The hero is original work, as the spec recommends.
- **Next.js version:** 16.4 (current stable) instead of 15. Same App Router model, with `proxy.ts` replacing middleware and Cache Components on.
- **Admin claim (§6.2):** stored as `app_role` rather than `role`, because Supabase already uses the JWT `role` claim for the Postgres role.
- **Globe resolution (§3.3):** JPEG ladder (2K → 8K) + 16K patches shipped with the app, and NASA GIBS tiles streamed live for close orbit, instead of a self-hosted KTX2 pyramid. KTX2 would cut VRAM further and remains an option.
- **Demo mode switch:** `NEXT_PUBLIC_FORCE_DEMO=1` keeps the app on fixtures even when credentials exist — useful while a backend is unreachable.
- **Rate limiting:** an in-memory sliding window behind one interface. Swap the store for Redis or Postgres before multi-region deploys.

## Still needed from you (§27)

Supabase project URL + publishable key (service-role key into `.env.local` yourself), an email provider and sending domain, at least one AI provider (base URL + key), and the production domain.
