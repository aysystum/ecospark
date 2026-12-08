// DB assertions for migration 1300: provably-fair seeds, atomic casino bets
// and rounds (service role), prediction stakes and settlement, perps and the
// oracle sweep. Loaded by scripts/validate-db.mjs with the shared harness;
// self-contained (creates its own users and market).

export default async function arena({ db, ok, expectError, as, asSuper, one }) {
  await asSuper();
  const newUser = async (email, username) =>
    (
      await one(
        `insert into auth.users (email, raw_user_meta_data, email_confirmed_at)
         values ($1, jsonb_build_object('username', $2::text, 'age_confirmed', true, 'terms_accepted', true), now()) returning id`,
        [email, username],
      )
    ).id;
  const U = await newUser("arena@example.com", "arena_ace");
  const V = await newUser("rival@example.com", "arena_rival");

  const asService = async () => {
    await asSuper();
    await db.query("set role service_role");
  };
  const wallet = async (id = U) => {
    await asSuper();
    const w = await one("select balance::int b, locked::int l from public.wallets where user_id = $1", [id]);
    return { b: w.b, l: w.l };
  };
  const setProfile = async (sql, params = []) => {
    await asSuper();
    await db.query(sql, params);
  };
  const srvSeed = async (user = U) => {
    await asService();
    return (await one("select public.arena_srv_seed($1) s", [user])).s;
  };
  const place = async (o, user = U) => {
    await asService();
    return (
      await one("select public.arena_srv_place_bet($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) r", [
        user, o.game, o.seed, o.nonce, o.stake, JSON.stringify(o.params), JSON.stringify(o.outcome ?? {}),
        o.state ?? "settled", o.payout ?? 0, o.multiplier ?? 0, o.key ?? null,
      ])
    ).r;
  };
  const move = async (bet, moves, outcome, o = {}) => {
    await asService();
    return (
      await one("select public.arena_srv_round_move($1, $2, $3, $4, $5, $6, $7, $8) r", [
        U, bet, moves, JSON.stringify(outcome), o.extra ?? 0, o.state ?? "open", o.payout ?? 0, o.multiplier ?? 0,
      ])
    ).r;
  };
  const sha256 = async (text) => {
    await asSuper();
    return (await one("select encode(extensions.digest($1, 'sha256'), 'hex') h", [text])).h;
  };

  // ── Seeds: the commitment is visible, the seed never is ──────────────
  await as(U);
  const pub = (await one("select public.arena_get_seed() s")).s;
  ok(/^[0-9a-f]{64}$/.test(pub.server_seed_hash) && pub.nonce === 0 && !("server_seed" in pub), "arena_get_seed: hash, client seed and nonce, never the server seed");
  await expectError(() => db.query("select public.arena_srv_seed($1)", [U]), /permission denied/, "clients cannot call service-role seed access");
  await expectError(
    () => db.query("select public.arena_srv_place_bet($1, 'dice', $2, 0, 100, '{}', '{}', 'settled', 1000000, 9999, null)", [U, pub.seed_id]),
    /permission denied/,
    "clients cannot post their own outcomes",
  );
  await expectError(() => db.query("select public.arena_oracle_tick(gen_random_uuid(), '[]')"), /permission denied/, "clients cannot post oracle ticks");
  await expectError(() => db.query("select public.arena_set_client_seed('two words')"), /invalid_client_seed/, "client seeds are plain letters, digits, dot, dash and underscore");
  const cs = (await one("select public.arena_set_client_seed('riya-lucky-7') s")).s;
  ok(cs.client_seed === "riya-lucky-7" && cs.server_seed_hash === pub.server_seed_hash, "changing the client seed keeps the committed server seed");

  const s0 = await srvSeed();
  ok(s0.server_seed && (await sha256(s0.server_seed)) === pub.server_seed_hash, "service role reads a plaintext seed that hashes to the commitment");

  // ── Gates ────────────────────────────────────────────────────────────
  const diceParams = (s) => ({ client_seed: s.client_seed, target: 50, direction: "under" });
  await expectError(
    () => place({ game: "dice", seed: s0.seed_id, nonce: s0.nonce, stake: 100, params: diceParams(s0) }),
    /arena_tier_required/,
    "tier 0 cannot bet: the casino needs Sapling",
  );
  await setProfile("update public.profiles set tier = 1 where id = $1", [U]);
  await asSuper();
  await db.query("select public.credit_user($1, 5000, 'admin_grant', null, null, 'arena-test-grant', '{}')", [U]);

  // ── An instant bet: conservation, nonce, ledger, idempotency ─────────
  let w = await wallet();
  let s = await srvSeed();
  const r1 = await place({
    game: "dice", seed: s.seed_id, nonce: s.nonce, stake: 100, params: diceParams(s),
    outcome: { roll: 31.07, win: true }, payout: 194, multiplier: 1.94, key: "dice-1",
  });
  let w1 = await wallet();
  ok(w1.b === w.b - 100 + 194 && r1.balance === w1.b, `dice: stake debited and payout credited exactly (${w.b} → ${w1.b})`);
  ok((await srvSeed()).nonce === s.nonce + 1, "the nonce advances by exactly one per bet");
  await asSuper();
  const lines = (await db.query("select reason::text r, amount::int a from public.ledger_entries where ref_id = $1 order by id", [r1.bet_id])).rows;
  ok(lines.length === 2 && lines[0].r === "bet_stake" && lines[0].a === -100 && lines[1].r === "bet_payout" && lines[1].a === 194, "ledger: one bet_stake and one bet_payout line");
  const row = await one("select state, payout::int p, params ->> 'client_seed' c from public.casino_bets where id = $1", [r1.bet_id]);
  ok(row.state === "settled" && row.p === 194 && row.c === "riya-lucky-7", "the bet row records outcome, payout and the client seed used");

  const replay = await place({
    game: "dice", seed: s.seed_id, nonce: s.nonce, stake: 100, params: diceParams(s),
    outcome: { roll: 31.07, win: true }, payout: 194, multiplier: 1.94, key: "dice-1",
  });
  ok(replay.replayed === true && replay.bet_id === r1.bet_id && (await wallet()).b === w1.b, "a retried request returns the original bet and moves nothing");

  s = await srvSeed();
  await expectError(() => place({ game: "dice", seed: s.seed_id, nonce: s.nonce - 1, stake: 100, params: diceParams(s) }), /nonce_conflict/, "a stale nonce is refused");
  await expectError(() => place({ game: "dice", seed: s.seed_id, nonce: s.nonce + 1, stake: 100, params: diceParams(s) }), /nonce_conflict/, "a skipped nonce is refused");
  await expectError(
    () => place({ game: "dice", seed: "00000000-0000-4000-8000-000000000000", nonce: s.nonce, stake: 100, params: diceParams(s) }),
    /seed_changed/,
    "a bet computed on another seed is refused",
  );
  await expectError(
    () => place({ game: "dice", seed: s.seed_id, nonce: s.nonce, stake: 100, params: { ...diceParams(s), client_seed: "old-seed" } }),
    /seed_changed/,
    "a bet computed with an old client seed is refused",
  );

  // ── Limits ───────────────────────────────────────────────────────────
  await expectError(() => place({ game: "dice", seed: s.seed_id, nonce: s.nonce, stake: 5, params: diceParams(s) }), /bet_below_min/, "minimum bet comes from casino_games");
  await expectError(() => place({ game: "dice", seed: s.seed_id, nonce: s.nonce, stake: 1001, params: diceParams(s) }), /bet_above_max/, "Sapling tier caps a bet at 1,000");
  await setProfile("update public.profiles set tier = 2 where id = $1", [U]);
  await expectError(
    () => place({ game: "blackjack", seed: s.seed_id, nonce: s.nonce, stake: 600, params: { client_seed: s.client_seed }, state: "open" }),
    /bet_above_max/,
    "a game's own max_bet applies under the tier cap (blackjack 500)",
  );
  await setProfile("update public.casino_games set enabled = false where slug = 'keno'");
  await expectError(
    () => place({ game: "keno", seed: s.seed_id, nonce: s.nonce, stake: 50, params: { client_seed: s.client_seed, picks: [1, 2, 3] } }),
    /game_disabled/,
    "a disabled game takes no bets",
  );
  await setProfile("update public.casino_games set enabled = true where slug = 'keno'");
  // A fresh account at Sapling with 60 Spark.
  const W = await newUser("broke@example.com", "arena_broke");
  await setProfile("update public.profiles set tier = 1 where id = $1", [W]);
  await asSuper();
  await db.query("select public.credit_user($1, 60, 'admin_grant', null, null, 'arena-test-grant-w', '{}')", [W]);
  const sw = await srvSeed(W);
  const before = await wallet(W);
  await expectError(() => place({ game: "dice", seed: sw.seed_id, nonce: sw.nonce, stake: 100, params: diceParams(sw) }, W), /insufficient_funds/, "a stake above the balance is refused");
  ok((await wallet(W)).b === before.b && (await srvSeed(W)).nonce === sw.nonce, "a refused bet moves no Spark and burns no nonce");

  await setProfile("update public.profiles set self_excluded_until = now() + interval '1 day' where id = $1", [U]);
  await expectError(() => place({ game: "dice", seed: s.seed_id, nonce: s.nonce, stake: 100, params: diceParams(s) }), /arena_self_excluded/, "self-exclusion blocks play immediately");
  await setProfile("update public.profiles set self_excluded_until = null, age_confirmed_at = null where id = $1", [U]);
  await expectError(() => place({ game: "dice", seed: s.seed_id, nonce: s.nonce, stake: 100, params: diceParams(s) }), /arena_age_required/, "no 18+ confirmation, no Arena");
  await setProfile("update public.profiles set age_confirmed_at = now() where id = $1", [U]);

  // ── A stateful round (mines) ─────────────────────────────────────────
  w = await wallet();
  s = await srvSeed();
  const m1 = await place({
    game: "mines", seed: s.seed_id, nonce: s.nonce, stake: 100, params: { client_seed: s.client_seed, mines: 3 },
    outcome: { status: "active", moves: [], revealed: [] }, state: "open", key: "mines-1",
  });
  ok(m1.state === "open" && (await wallet()).b === w.b - 100, "opening a round debits the stake and leaves it open");
  const s1 = await srvSeed();
  await expectError(
    () => place({ game: "mines", seed: s1.seed_id, nonce: s1.nonce, stake: 100, params: { client_seed: s1.client_seed, mines: 3 }, state: "open" }),
    /arena_round_open/,
    "one open round per game",
  );
  await as(U);
  await expectError(() => db.query("select public.arena_set_client_seed('mid-round')"), /arena_round_open/, "the client seed can't change mid-round");
  await expectError(() => db.query("select public.arena_rotate_seed()"), /arena_round_open/, "the seed can't be revealed mid-round");
  ok((await one("select outcome -> 'revealed' r from public.casino_bets where id = $1", [m1.bet_id])).r.length === 0, "the owner reads only public round state");
  await expectError(() => move(m1.bet_id, 1, { moves: [{ tile: 3 }, { tile: 4 }] }), /round_conflict/, "a move against a stale move count is refused");
  await move(m1.bet_id, 0, { status: "active", moves: [{ type: "reveal", tile: 3 }], revealed: [3] });
  const cash = await move(m1.bet_id, 1, { status: "cashed_out", moves: [{ type: "reveal", tile: 3 }, { type: "cashout" }], revealed: [3], mines: [0, 7, 19] }, {
    state: "settled", payout: 110, multiplier: 1.1023,
  });
  ok(cash.state === "settled" && (await wallet()).b === w.b - 100 + 110, "cash-out credits the round's payout exactly");
  await expectError(() => move(m1.bet_id, 2, { moves: [{}, {}, {}] }), /round_not_open/, "a settled round takes no more moves");

  // Blackjack double: the extra wager is its own bet_stake line.
  w = await wallet();
  s = await srvSeed();
  const bj = await place({
    game: "blackjack", seed: s.seed_id, nonce: s.nonce, stake: 100, params: { client_seed: s.client_seed },
    outcome: { moves: [] }, state: "open", key: "bj-1",
  });
  await move(bj.bet_id, 0, { moves: [{ type: "double" }] }, { extra: 100, state: "settled", payout: 400, multiplier: 2 });
  ok((await wallet()).b === w.b - 200 + 400, "a doubled hand debits the second stake and pays on the total");
  await asSuper();
  ok((await one("select stake::int s from public.casino_bets where id = $1", [bj.bet_id])).s === 200, "the bet row carries the total wagered");

  // ── Rotation reveals the old seed ────────────────────────────────────
  await as(U);
  const rot = (await one("select public.arena_rotate_seed() r")).r;
  ok(rot.revealed.server_seed === s0.server_seed && (await sha256(rot.revealed.server_seed)) === rot.revealed.server_seed_hash, "rotation reveals the old seed, matching its commitment");
  ok(rot.current.nonce === 0 && rot.current.server_seed_hash !== rot.revealed.server_seed_hash && rot.current.client_seed === "riya-lucky-7", "a fresh commitment starts at nonce 0 and keeps the client seed");
  ok((await one("select revealed_server_seed v from public.fairness_seeds where id = $1", [rot.revealed.seed_id])).v === s0.server_seed, "the owner can read revealed seeds to verify past bets");
  ok((await one("select revealed_server_seed v from public.fairness_seeds where id = $1", [rot.current.seed_id])).v === null, "the active seed stays secret");
  await asSuper();
  await expectError(() => db.query("update public.fairness_seeds set nonce = 0 where id = $1", [rot.revealed.seed_id]), /nonce_decrease/, "the nonce can never go back, even for the owner role");
  await expectError(() => db.query("update public.fairness_seeds set active = true where id = $1", [rot.revealed.seed_id]), /seed_retired/, "a retired pair can't be reactivated");

  // ── Prediction markets ───────────────────────────────────────────────
  const mk = (
    await one(`insert into public.prediction_markets (question, outcomes, closes_at, resolves_at, resolution_source)
               values ('Test pot: will it rain?', '[{"key":"yes","label":"Yes"},{"key":"no","label":"No"}]',
                       now() + interval '2 days', now() + interval '3 days', 'Test source') returning id`)
  ).id;
  await setProfile("update public.profiles set tier = 1 where id = $1", [U]);
  await as(U);
  await expectError(() => db.query("select public.arena_place_stake($1, 'yes', 150, 'p-1')", [mk]), /arena_tier_required/, "prediction markets need Grove");
  await setProfile("update public.profiles set tier = 2 where id = $1", [U]);
  w = await wallet();
  await as(U);
  const st1 = (await one("select public.arena_place_stake($1, 'yes', 150, 'p-1') r", [mk])).r;
  const w2 = await wallet();
  ok(w2.b === w.b - 150 && w2.l === w.l + 150 && st1.pools.yes === 150, "a stake moves spendable into locked and joins the pool");
  await as(U);
  const st1b = (await one("select public.arena_place_stake($1, 'yes', 150, 'p-1') r", [mk])).r;
  ok(st1b.replayed === true && (await wallet()).l === w2.l, "a retried stake locks nothing twice");
  await as(U);
  await expectError(() => db.query("select public.arena_place_stake($1, 'maybe', 50, null)", [mk]), /invalid_outcome/, "unknown outcomes are refused");
  await expectError(() => db.query("select public.arena_place_stake($1, 'yes', 5, null)", [mk]), /stake_below_min/, "stakes start at 10");

  await setProfile("update public.profiles set tier = 2 where id = $1", [V]);
  await asSuper();
  await db.query("select public.credit_user($1, 1000, 'admin_grant', null, null, 'arena-test-grant-v', '{}')", [V]);
  await as(V);
  await db.query("select public.arena_place_stake($1, 'no', 300, null)", [mk]);
  const pools = (await db.query("select outcome, pool::int p from public.arena_market_pools() where market_id = $1 order by outcome", [mk])).rows;
  ok(pools.length === 2 && pools[0].p === 300 && pools[1].p === 150, "pools are public; individual stakes are not");
  ok((await one("select count(*)::int n from public.prediction_stakes where market_id = $1", [mk])).n === 1, "RLS: a staker sees only their own stake");

  await expectError(() => db.query("select public.arena_resolve_market($1, 'yes', null)", [mk]), /forbidden/, "only an owner resolves markets");
  await as(U, { app_metadata: { app_role: "owner" } });
  await expectError(() => db.query("select public.arena_resolve_market($1, 'yes', null)", [mk]), /market_still_open/, "a market can't be resolved before it closes");
  await setProfile("update public.prediction_markets set closes_at = now() - interval '1 minute' where id = $1", [mk]);
  await as(V);
  await expectError(() => db.query("select public.arena_place_stake($1, 'no', 50, null)", [mk]), /market_closed/, "staking is hard-blocked past closes_at");
  const uBefore = await wallet(U);
  const vBefore = await wallet(V);
  await as(U, { app_metadata: { app_role: "owner" } });
  const res = (await one("select public.arena_resolve_market($1, 'yes', 'Rained') r", [mk])).r;
  const uAfter = await wallet(U);
  const vAfter = await wallet(V);
  // T = 450, W = 150, rake 3%: floor(150 · 450 · 0.97 / 150) = 436.
  ok(res.status === "paid" && res.paid === 436 && res.rake === 13 && res.total - res.paid - res.rake === 1, "parimutuel payout: (a/W)·T·(1 − r), rake 3%, dust reported");
  ok(uAfter.b === uBefore.b + 436 && uAfter.l === uBefore.l - 150, "the winner's stake unlocks and the payout lands");
  ok(vAfter.b === vBefore.b && vAfter.l === vBefore.l - 300, "the losing stake is released and destroyed");
  await as(U, { app_metadata: { app_role: "owner" } });
  await expectError(() => db.query("select public.arena_resolve_market($1, 'no', null)", [mk]), /market_settled/, "a settled market can't be settled twice");

  // ── Perps ────────────────────────────────────────────────────────────
  await asSuper();
  const renew = await one("select id, price::float8 p from public.markets where symbol = 'RENEW'");
  await db.query("update public.markets set updated_at = now(), price = 100 where id = $1", [renew.id]);
  await as(U);
  await expectError(() => db.query("select public.arena_open_perp($1, 'long', 100, 10)", [renew.id]), /arena_tier_required/, "perps need Canopy");
  await setProfile("update public.profiles set tier = 3 where id = $1", [U]);
  w = await wallet();
  await as(U);
  const p1 = (await one("select public.arena_open_perp($1, 'long', 100, 10, null, null, 'perp-1') r", [renew.id])).r;
  const wp = await wallet();
  ok(Math.abs(Number(p1.liq_price) - 90.5) < 1e-9 && Number(p1.notional) === 1000, "10× long at 100 liquidates at 90.50 (spec worked example)");
  ok(wp.l === w.l + 100 && wp.b === w.b - 101, "margin locks and the 0.05% taker fee (rounded up) is charged");
  await as(U);
  await expectError(() => db.query("select public.arena_open_perp($1, 'long', 100, 10, null, 90)", [renew.id]), /invalid_stop_loss/, "a stop-loss beyond the liquidation price is refused");
  await expectError(() => db.query("select public.arena_open_perp($1, 'long', 100, 26)", [renew.id]), /invalid_leverage/, "leverage tops out at 25×");
  await db.query("select public.arena_close_perp($1)", [p1.id]);
  const wc = await wallet();
  ok(wc.l === w.l && wc.b === w.b - 2, "closing flat returns the margin less open and close fees");

  let t = Date.now() + 5_000;
  const tick = async (prices) => {
    await asService();
    const ticks = prices.map((p) => ({ t: (t += 1_000), p, v: 10 }));
    return (await one("select public.arena_oracle_tick($1, $2) r", [renew.id, JSON.stringify(ticks)])).r;
  };
  await as(U);
  const p2 = (await one("select public.arena_open_perp($1, 'long', 100, 10) r", [renew.id])).r;
  const wl = await wallet();
  const swept = await tick([95, 90.4, 99]);
  const wl2 = await wallet();
  await asSuper();
  const p2row = await one("select state, realised_pnl::int r from public.perp_positions where id = $1", [p2.id]);
  ok(swept.liquidated === 1 && p2row.state === "liquidated" && p2row.r === -100, "a wick through the liquidation price liquidates, even if the last tick recovers");
  ok(wl2.l === wl.l - 100 && wl2.b === wl.b, "a liquidated margin is forfeited, never credited back");
  ok((await one("select count(*)::int n from public.ledger_entries where ref_id = $1 and reason = 'perp_liquidation'", [p2.id])).n === 1, "liquidation is logged as perp_liquidation");
  ok((await one("select count(distinct interval)::int n from public.market_candles where market_id = $1", [renew.id])).n === 6, "ticks fold into every candle interval");

  await as(U);
  const p3 = (await one("select public.arena_open_perp($1, 'short', 100, 5, 95, null) r", [renew.id])).r;
  const ws = await wallet();
  const tp = await tick([97, 94.5, 96]);
  const ws2 = await wallet();
  // PnL = 500 · (99 − 94.5) / 99 = 22.73 → credit floor(122.73) = 122, close fee 1.
  ok(tp.closed === 1 && ws2.l === ws.l - 100 && ws2.b === ws.b + 122 - 1, "take-profit closes at the crossing tick with exact, floored PnL");

  await asSuper();
  ok((await one("select count(*)::int n from public.reconcile_ledger()")).n === 0, "ledger still reconciles after bets, rounds, pots and perps");
}
