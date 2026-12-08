// DB assertions for migration 1400: the shop, cases (provably fair, with
// pity), duplicates → shards, achievements, privacy-aware boards and the
// weekly close. Loaded by scripts/validate-db.mjs with the shared harness;
// self-contained (creates its own users, ends as superuser).
import { hmac } from "@noble/hashes/hmac.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";

const RANK = ["common", "uncommon", "rare", "epic", "legendary", "mythic"];

/** First four bytes of HMAC_SHA256(server_seed, `${client}:${nonce}:0`) as an unsigned int. */
function u32(serverSeed, clientSeed, nonce) {
  const b = hmac(sha256, utf8ToBytes(serverSeed), utf8ToBytes(`${clientSeed}:${nonce}:0`));
  return b[0] * 16_777_216 + b[1] * 65_536 + b[2] * 256 + b[3];
}

/** The documented pick: eligible entries in table order, t = ⌊u32·W / 2³²⌋, first running weight above t. */
function pickEntry(entries, roll, floor) {
  const min = floor ? RANK.indexOf(floor) : -1;
  const eligible = entries.filter((e) => RANK.indexOf(e.rarity) >= min);
  const pool = eligible.length ? eligible : entries;
  const total = pool.reduce((a, e) => a + e.weight, 0);
  const t = Math.floor((roll * total) / 4_294_967_296);
  let acc = 0;
  for (const e of pool) {
    acc += e.weight;
    if (t < acc) return { ...e, roll_index: t };
  }
  return null;
}

export default async function progression({ db, ok, expectError, as, asSuper, one }) {
  await asSuper();
  const mk = async (email, username) =>
    (
      await one(
        `insert into auth.users (email, raw_user_meta_data, email_confirmed_at)
         values ($1, jsonb_build_object('username', $2::text, 'age_confirmed', true, 'terms_accepted', true), now()) returning id`,
        [email, username],
      )
    ).id;
  const P = await mk("prog.one@example.com", "prog_one");
  const Q = await mk("prog.two@example.com", "prog_two");
  const item = async (slug) => one("select id, price, rarity, requires_tier from public.reward_items where slug = $1", [slug]);
  const bal = async (u) => Number((await one("select balance from public.wallets where user_id = $1", [u])).balance);

  // P: a Canopy player (leaderboard_prize is a faucet, so lifetime points and tier rise).
  await db.query("select public.credit_user($1, 40000, 'leaderboard_prize', 'leaderboard', null, 'prog-fund-p', '{}')", [P]);
  // Q: spendable Spark but no lifetime points (migration_baseline is not a faucet), so still a Seedling.
  await db.query("select public.credit_user($1, 900, 'migration_baseline', 'admin', null, 'prog-fund-q', '{}')", [Q]);
  ok((await one("select tier::int t from public.profiles where id = $1", [P])).t === 3 && (await one("select tier::int t from public.profiles where id = $1", [Q])).t === 0, "fixtures: a Canopy buyer and a Seedling");

  const moss = await item("frame-moss-ring");
  const tide = await item("frame-tidewire");
  const solar = await item("frame-solar-bloom");
  const bronze = await item("box-bronze");
  const silver = await item("box-silver");
  ok(!!(await item("skin-rill-abyssal")) && !!(await item("title-weekly-champion")), "companion skins and rank rewards are in the catalogue");

  // ── Write protection ──────────────────────────────────────────────────
  await as(P);
  await expectError(() => db.query("insert into public.user_inventory (user_id, item_id, acquired_via) values ($1, $2, 'purchase')", [P, moss.id]), /permission denied/, "inventory is not client-writable");
  await expectError(() => db.query("update public.user_pity set since_epic = 19 where user_id = $1", [P]), /permission denied/, "pity counters are not client-writable");
  await expectError(() => db.query("insert into public.user_shards (user_id, rarity, quantity) values ($1, 'mythic', 99)", [P]), /permission denied/, "shards are not client-writable");
  await expectError(() => db.query("select public.grant_item($1, $2, 'grant')", [P, moss.id]), /permission denied/, "grant_item is internal");
  await expectError(() => db.query("select public.close_weekly_season(gen_random_uuid())"), /permission denied/, "the weekly close is internal");

  // ── Shop ──────────────────────────────────────────────────────────────
  const before = await bal(P);
  await asSuper();
  const soldBefore = Number((await one("select sold from public.reward_items where id = $1", [moss.id])).sold);
  await as(P);
  const buy = (await one("select public.purchase_reward($1, 'prog-buy-moss-1') r", [moss.id])).r;
  ok(buy.replayed === false && buy.quantity === 1 && Number(buy.balance) === before - moss.price, `a purchase debits exactly the price (${moss.price})`);
  ok((await bal(P)) === before - moss.price, "the wallet agrees with the purchase result");
  const line = await one("select amount::int a, ref_type, ref_id from public.ledger_entries where user_id = $1 and reason = 'reward_purchase'", [P]);
  ok(line.a === -moss.price && line.ref_type === "reward" && line.ref_id === moss.id, "one reward_purchase ledger line for minus the price, referencing the item");
  const again = (await one("select public.purchase_reward($1, 'prog-buy-moss-1') r", [moss.id])).r;
  ok(again.replayed === true && (await bal(P)) === before - moss.price, "a retried purchase with the same key charges nothing");
  ok((await one("select count(*)::int n from public.ledger_entries where user_id = $1 and reason = 'reward_purchase'", [P])).n === 1, "still exactly one purchase line after the retry");
  await asSuper();
  ok(Number((await one("select sold from public.reward_items where id = $1", [moss.id])).sold) === soldBefore + 1, "the sold counter rises once");
  await as(P);
  await expectError(() => db.query("select public.purchase_reward($1, 'prog-buy-bronze')", [bronze.id]), /open_cases_instead/, "cases are opened, not bought from the shop");
  await expectError(() => db.query("select public.purchase_reward($1, 'bad key!')", [moss.id]), /invalid_idempotency_key/, "malformed idempotency keys are refused");
  await expectError(() => db.query("select public.purchase_reward((select id from public.reward_items where slug = 'title-weekly-champion'), 'prog-buy-champ')"), /not_for_sale/, "rank rewards are never sold");

  await as(Q);
  const qBuy = (await one("select public.purchase_reward($1, 'prog-buy-moss-1') r", [moss.id])).r;
  ok(qBuy.replayed === false && Number(qBuy.balance) === 400, "keys are per user: the same key from someone else is a new purchase");
  const qBefore = await bal(Q);
  await expectError(() => db.query("select public.purchase_reward($1, 'prog-buy-tide-q')", [tide.id]), /insufficient_funds/, "a purchase the balance can't cover is refused");
  ok((await bal(Q)) === qBefore, "nothing moves on a refused purchase");
  ok((await one("select count(*)::int n from public.user_inventory where user_id = $1 and item_id = $2", [Q, tide.id])).n === 0, "no inventory row after a refused purchase");

  await asSuper();
  await db.query("select public.credit_user($1, 20000, 'migration_baseline', 'admin', null, 'prog-fund-q2', '{}')", [Q]);
  await as(Q);
  await expectError(() => db.query("select public.purchase_reward($1, 'prog-buy-solar-q')", [solar.id]), /tier_too_low/, "the tier gate holds: a Seedling can't buy a Canopy cosmetic");
  await expectError(() => db.query("select public.open_loot_box($1, null, 'prog-open-silver-q')", [silver.id]), /tier_too_low/, "the tier gate holds for cases: Silver needs Sapling");
  ok((await bal(Q)) === qBefore + 20000, "tier refusals move nothing");

  // ── Cases: commit–reveal ──────────────────────────────────────────────
  await as(P);
  const pair = await one("select id, server_seed_hash, client_seed, nonce::int n from public.fairness_seeds where user_id = $1 and active", [P]);
  const b0 = await bal(P);
  const o1 = (await one("select public.open_loot_box($1, null, 'prog-open-bronze-1') r", [bronze.id])).r;
  // A duplicate pays Spark back (40% of price, floored by rarity), so the net
  // debit is the price minus whatever the drop refunded.
  const refund = Number(o1.spark_refund ?? 0);
  ok(o1.replayed === false && Number(o1.balance) === b0 - bronze.price + refund, "opening a case debits exactly its price (net of duplicate Spark)");
  const rec = await one("select * from public.loot_box_openings where id = $1", [o1.opening_id]);
  ok(rec && rec.server_seed_hash === pair.server_seed_hash && Number(rec.nonce) === pair.n && rec.client_seed === pair.client_seed, "the opening records the committed hash, the client seed and the nonce");
  ok((await one("select nonce::int n from public.fairness_seeds where id = $1", [pair.id])).n === pair.n + 1, "the shared seed pair's nonce rises by one");
  const caseLine = await one("select amount::int a, ref_id, metadata from public.ledger_entries where user_id = $1 and reason = 'case_purchase'", [P]);
  ok(caseLine.a === -bronze.price && caseLine.ref_id === o1.opening_id && caseLine.metadata.result === o1.item.slug, "one case_purchase ledger line, referencing the opening and its result");
  const o1b = (await one("select public.open_loot_box($1, null, 'prog-open-bronze-1') r", [bronze.id])).r;
  ok(o1b.replayed === true && o1b.opening_id === o1.opening_id && (await bal(P)) === b0 - bronze.price + refund, "a retried opening returns the same result and charges nothing");

  await asSuper();
  const secret = (await one("select server_seed from public.fairness_seed_secrets where seed_id = $1", [pair.id])).server_seed;
  const bronzeTable = (await one("select entries from public.loot_box_tables where box_item_id = $1", [bronze.id])).entries;
  ok(bytesToHex(sha256(utf8ToBytes(secret))) === rec.server_seed_hash, "the committed hash is SHA-256 of the server seed");
  const replay = pickEntry(bronzeTable, u32(secret, rec.client_seed, Number(rec.nonce)), rec.pity_floor);
  ok(replay?.item_id === rec.result_item_id && replay.roll_index === Number(rec.roll_index), "the result replays exactly from the revealed seed (HMAC-SHA256, as in the casino)");

  await as(P);
  const o2 = (await one("select public.open_loot_box($1, 'my-lucky-seed', 'prog-open-bronze-2') r", [bronze.id])).r;
  ok(o2.fair.client_seed === "my-lucky-seed" && o2.fair.nonce === pair.n + 1, "a chosen client seed is used and recorded, and the nonce keeps rising");
  const replay2 = pickEntry(bronzeTable, u32(secret, "my-lucky-seed", pair.n + 1), null);
  ok(replay2?.item_id === o2.item.id, "an opening with a chosen client seed replays too");
  await expectError(() => db.query("select public.open_loot_box($1, 'has space', 'prog-open-bronze-3')", [bronze.id]), /invalid_client_seed/, "client seeds are printable characters without spaces");

  // ── Pity ──────────────────────────────────────────────────────────────
  const pityOf = async (box) => one("select since_epic::int e, since_legendary::int l from public.user_pity where user_id = $1 and box_item_id = $2", [P, box]);
  const s1 = (await one("select public.open_loot_box($1, null, 'prog-open-silver-1') r", [silver.id])).r;
  const p1 = await pityOf(silver.id);
  ok(RANK.indexOf(s1.item.rarity) >= 3 ? p1.e === 0 : p1.e === 1, `the pity counter moves with the result (${s1.item.rarity}, ${p1.e} since an epic)`);
  ok(s1.pity.since_epic === p1.e && s1.pity.since_legendary === p1.l, "the response reports the stored pity counters");
  await asSuper();
  await db.query("update public.user_pity set since_epic = 19, since_legendary = 0 where user_id = $1 and box_item_id = $2", [P, silver.id]);
  await as(P);
  const s2 = (await one("select public.open_loot_box($1, null, 'prog-open-silver-2') r", [silver.id])).r;
  ok(RANK.indexOf(s2.item.rarity) >= 3 && s2.fair.pity_floor === "epic" && s2.pity.since_epic === 0, `the 20th Silver Case without an epic is guaranteed one (${s2.item.name})`);
  await asSuper();
  await db.query("update public.user_pity set since_epic = 0, since_legendary = 59 where user_id = $1 and box_item_id = $2", [P, silver.id]);
  const silverTable = (await one("select entries from public.loot_box_tables where box_item_id = $1", [silver.id])).entries;
  await as(P);
  const s3 = (await one("select public.open_loot_box($1, null, 'prog-open-silver-3') r", [silver.id])).r;
  ok(RANK.indexOf(s3.item.rarity) >= 4 && s3.fair.pity_floor === "legendary" && s3.pity.since_legendary === 0, `the 60th without a legendary is guaranteed one (${s3.item.name})`);
  const replay3 = pickEntry(silverTable, u32(secret, s3.fair.client_seed, s3.fair.nonce), "legendary");
  ok(replay3?.item_id === s3.item.id, "a pity-forced opening replays from the recorded floor");
  ok((await pityOf(bronze.id)).e === 0, "Bronze can't drop an epic, so its pity timer never runs");

  // ── Duplicates → Spark (§14.2) ────────────────────────────────────────
  // A second copy never stacks: it converts to Spark worth ~40% of the
  // item's own price, floored by its rarity, on the ledger.
  await asSuper();
  for (const e of bronzeTable) {
    await db.query(
      `insert into public.user_inventory (user_id, item_id, acquired_via) values ($1, $2, 'grant')
       on conflict (user_id, item_id) do update set quantity = greatest(public.user_inventory.quantity, 1)`,
      [P, e.item_id],
    );
  }
  const shardsOf = async (rarity) => Number((await one("select coalesce((select quantity from public.user_shards where user_id = $1 and rarity = $2), 0) q", [P, rarity])).q);
  const balanceOf = async () => Number((await one("select balance from public.wallets where user_id = $1", [P])).balance);
  await as(P);
  const shardSnapshot = {};
  for (const r of RANK) shardSnapshot[r] = await shardsOf(r);
  const balanceBefore = await balanceOf();
  const dup = (await one("select public.open_loot_box($1, null, 'prog-open-bronze-dup') r", [bronze.id])).r;
  ok(
    dup.duplicate === true && dup.spark_refund > 0 && dup.shards === null,
    `a duplicate pays ${dup.spark_refund} Spark instead of a second ${dup.item.name}`,
  );
  ok(
    (await balanceOf()) === balanceBefore - dup.price + dup.spark_refund,
    "the case price is debited and the duplicate conversion credited in one opening",
  );
  ok((await shardsOf(dup.item.rarity)) === shardSnapshot[dup.item.rarity], "a duplicate no longer mints a shard");
  ok((await one("select quantity::int q from public.user_inventory where user_id = $1 and item_id = $2", [P, dup.item.id])).q === 1, "the duplicate doesn't stack in the inventory");
  ok(
    (await one("select duplicate, spark_refund::int s from public.loot_box_openings where id = $1", [dup.opening_id])).s === dup.spark_refund,
    "the opening records the conversion",
  );

  // ── Equip and isolation ───────────────────────────────────────────────
  ok((await one("select public.equip_item('frame', $1) e", [moss.id])).e.frame === moss.id, "an owned frame equips");
  await expectError(() => db.query("select public.equip_item('frame', $1)", [solar.id]), /not_owned/, "an unowned frame can't be equipped");
  await as(Q);
  ok((await one("select count(*)::int n from public.loot_box_openings where user_id = $1", [P])).n === 0, "other players' openings are invisible");
  ok((await one("select count(*)::int n from public.user_pity where user_id = $1", [P])).n === 0, "other players' pity counters are invisible");

  // ── Supply and Arena breaks ───────────────────────────────────────────
  await asSuper();
  await db.query("update public.reward_items set supply = sold + 1 where slug = 'emote-wave'");
  const wave = await item("emote-wave");
  await as(P);
  ok((await one("select public.purchase_reward($1, 'prog-buy-wave-p') r", [wave.id])).r.quantity === 1, "the last unit of a limited item sells");
  await as(Q);
  await expectError(() => db.query("select public.purchase_reward($1, 'prog-buy-wave-q')", [wave.id]), /sold_out/, "a sold-out item is refused");
  await asSuper();
  await db.query("update public.reward_items set supply = null where slug = 'emote-wave'");
  await db.query("update public.profiles set self_excluded_until = now() + interval '1 day' where id = $1", [Q]);
  await as(Q);
  await expectError(() => db.query("select public.open_loot_box($1, null, 'prog-open-bronze-q')", [bronze.id]), /self_excluded/, "an Arena break pauses cases too");
  await asSuper();
  await db.query("update public.profiles set self_excluded_until = null where id = $1", [Q]);

  // ── Achievements ──────────────────────────────────────────────────────
  await as(P);
  await db.query("insert into public.follows (follower_id, following_id) values ($1, $2)", [P, Q]);
  const ach = (await one("select public.sync_my_achievements() r")).r;
  const friend = ach.find((a) => a.slug === "first-friend");
  ok(friend?.unlocked_at && friend.just_unlocked === true, "First Friend unlocks once its criterion is met");
  const items = (await one("select count(*)::int n from public.user_inventory i join public.reward_items r on r.id = i.item_id where i.user_id = $1 and i.quantity > 0 and r.type <> 'loot_box'", [P])).n;
  const collector = ach.find((a) => a.slug === "collector");
  ok(collector?.target === 10 && collector.progress === Math.min(10, items), `collection progress is computed server-side (${collector?.progress} of 10)`);
  ok(ach.some((a) => a.hidden && a.name === null && a.progress === null), "hidden achievements stay masked until unlocked");
  const ach2 = (await one("select public.sync_my_achievements() r")).r;
  ok(ach2.find((a) => a.slug === "first-friend")?.just_unlocked === false, "a second sync doesn't unlock it again");
  ok((await one("select count(*)::int n from public.ledger_entries where user_id = $1 and reason = 'achievement' and metadata->>'slug' = 'first-friend'", [P])).n === 1, "an achievement pays exactly once");

  // ── The weekly close ──────────────────────────────────────────────────
  await asSuper();
  const t0 = (await one("select clock_timestamp() t")).t;
  await db.query("select public.credit_user($1, 300, 'task_verified', 'task', null, 'prog-week-p', '{}')", [P]);
  await db.query("select public.credit_user($1, 120, 'task_verified', 'task', null, 'prog-week-q', '{}')", [Q]);
  const t1 = (await one("select clock_timestamp() t")).t;
  const season = (await one("insert into public.leaderboard_seasons (kind, starts_at, ends_at) values ('weekly', $1, $2) returning id", [t0, t1])).id;
  const pBefore = await bal(P);
  const qBefore2 = await bal(Q);
  ok((await one("select public.close_weekly_season($1) n", [season])).n === 2, "the close ranks everyone with qualifying activity in the window");
  const ranks = (await db.query("select user_id, rank, prize_awarded::int prize from public.leaderboard_entries where season_id = $1 order by rank", [season])).rows;
  ok(ranks[0]?.user_id === P && ranks[0].prize === 5000 && ranks[1]?.user_id === Q && ranks[1].prize === 3000, "ranked by score and paid 5,000 and 3,000");
  ok((await bal(P)) === pBefore + 5000 && (await bal(Q)) === qBefore2 + 3000, "prizes land through the ledger");
  const owns = async (u, slug) => (await one("select count(*)::int n from public.user_inventory i join public.reward_items r on r.id = i.item_id where i.user_id = $1 and r.slug = $2", [u, slug])).n === 1;
  ok((await owns(P, "title-weekly-champion")) && (await owns(P, "frame-laurel")) && (await owns(Q, "frame-laurel")) && !(await owns(Q, "title-weekly-champion")), "first place earns the champion title; the top ten earn the Laurel frame");
  ok((await one("select count(*)::int n from public.notifications where user_id = $1 and kind = 'leaderboard'", [P])).n === 1, "everyone ranked gets a notice");
  ok((await one("select state from public.leaderboard_seasons where id = $1", [season])).state === "closed", "the season is closed");
  ok((await one("select public.close_weekly_season($1) n", [season])).n === 0 && (await bal(P)) === pBefore + 5000, "re-running a close never pays twice");

  // ── Boards ────────────────────────────────────────────────────────────
  await db.query("select public.refresh_weekly_scores()");
  await as(Q);
  const all = (await db.query("select * from public.get_board('alltime', 'everyone', 100, 0)")).rows;
  ok(all.some((r) => r.username === "prog_one" && !r.is_viewer) && all.some((r) => r.username === "prog_two" && r.is_viewer), "the all-time board lists other players and flags the viewer");
  const champ = all.find((r) => r.username === "prog_one");
  ok(champ?.frame?.data?.style === "ring" && champ.title === null, "boards carry the equipped frame for the podium");
  const pinned = (await db.query("select * from public.get_board('alltime', 'everyone', 1, 0)")).rows;
  ok(pinned.length === 2 && pinned[1].is_viewer && Number(pinned[1].rank) > 1, "the viewer's row is appended when it falls outside the page");
  const following = (await db.query("select * from public.get_board('weekly', 'following', 50, 0)")).rows;
  ok(following.length === 1 && following[0].is_viewer, "the following board lists only people you follow, plus you");
  await as(P);
  const pFollow = (await db.query("select username from public.get_board('weekly', 'following', 50, 0)")).rows.map((r) => r.username).sort();
  ok(JSON.stringify(pFollow) === JSON.stringify(["prog_one", "prog_two"]), "following someone puts them on your following board");

  await db.query(`select public.update_my_settings('{"privacy":{"leaderboard":false}}')`);
  await as(Q);
  ok(!(await db.query("select username from public.get_board('alltime', 'everyone', 100, 0)")).rows.some((r) => r.username === "prog_one"), "turning leaderboards off hides you from everyone else");
  ok(!(await db.query("select username from public.get_weekly_leaderboard(100, 0)")).rows.some((r) => r.username === "prog_one"), "the weekly reader honours the same choice");
  await as(P);
  ok((await db.query("select * from public.get_board('alltime', 'everyone', 100, 0)")).rows.some((r) => r.is_viewer && r.username === "prog_one"), "you still see your own rank while hidden");
  await db.query(`select public.update_my_settings('{"privacy":{"leaderboard":true}}')`);

  await asSuper();
  await db.query("update public.profiles set shadow_banned = true where id = $1", [Q]);
  await as(P);
  ok(!(await db.query("select username from public.get_board('weekly', 'everyone', 100, 0)")).rows.some((r) => r.username === "prog_two"), "shadow-banned accounts are hidden from public boards");
  await as(Q);
  ok((await db.query("select * from public.get_board('weekly', 'everyone', 100, 0)")).rows.some((r) => r.is_viewer && r.username === "prog_two"), "but still see themselves ranked");
  await asSuper();
  await db.query("update public.profiles set shadow_banned = false where id = $1", [Q]);

  await as(null);
  ok((await db.query("select * from public.get_board('streak', 'everyone', 10, 0)")).rows.every((r) => r.is_viewer === false), "anyone can read the public boards");
  await expectError(() => db.query("select * from public.get_board('weekly', 'following', 10, 0)"), /not_authenticated/, "personal scopes need a session");
  await expectError(() => db.query("select public.open_loot_box($1, null, 'prog-open-anon')", [bronze.id]), /permission denied/, "anon cannot open cases");

  // ── The scheduled job ─────────────────────────────────────────────────
  await asSuper();
  await db.query("select public.job_weekly_close()");
  ok((await one("select state from public.leaderboard_seasons where kind = 'weekly' and starts_at = public.week_start(now())")).state === "open", "the job opens the current week");
  ok((await one("select state from public.leaderboard_seasons where kind = 'weekly' and starts_at = public.week_start(now()) - interval '7 days'")).state === "closed", "and closes the week that just ended");
  ok((await one("select count(*)::int n from public.reconcile_ledger()")).n === 0, "the ledger reconciles after purchases, cases, achievements and prizes");
}
