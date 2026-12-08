// DB assertions for migration 1700: feed and moderation, comments, blocks,
// messages and the request rule, Groves (founding cost, join flows), duels
// with locked stakes, world events and the ledger invariant. Loaded by
// scripts/validate-db.mjs with the shared harness; self-contained (creates
// its own users, ends as superuser).

export default async function social({ db, ok, expectError, as, asSuper, one }) {
  await asSuper();
  const mk = async (username, tier = 0) => {
    const id = (await one(
      `insert into auth.users (email, raw_user_meta_data, email_confirmed_at)
       values ($1, jsonb_build_object('username', $2::text, 'age_confirmed', true, 'terms_accepted', true), now()) returning id`,
      [`${username}@example.com`, username],
    )).id;
    if (tier > 0) await db.query("update public.profiles set tier = $2 where id = $1", [id, tier]);
    return id;
  };
  const grant = async (user, amount, key) =>
    db.query("select public.credit_user($1, $2, 'admin_grant', null, null, $3, '{}')", [user, amount, key]);
  const wallet = async (user) => one("select balance::int b, locked::int l from public.wallets where user_id = $1", [user]);
  const moderator = { app_metadata: { app_role: "moderator" } };

  const Ana = await mk("soc_ana", 2);
  const Bo = await mk("soc_bo", 2);
  const Cy = await mk("soc_cy", 1);
  const Dee = await mk("soc_dee", 1);

  // ── Posts: pending until moderated, invisible to everyone else ─────────
  console.log("  posts");
  await as(Ana);
  await expectError(() => db.query("insert into public.posts (body) values ('direct')"), /permission denied/, "clients cannot insert posts directly");
  const p1 = (await one("select public.create_post('Fixed the dripping tap at last. Thanks @soc_bo for the washer tip!', 'public', null) id")).id;
  ok((await one("select moderation from public.posts where id = $1", [p1])).moderation === "pending", "a new post is inserted as pending");
  const ownFeed = (await one("select public.get_feed('global', 20, 0) f")).f;
  ok(ownFeed.some((p) => p.id === p1 && p.moderation === "pending"), "the author sees their own pending post in the feed");
  await as(Bo);
  ok(!(await one("select public.get_feed('global', 20, 0) f")).f.some((p) => p.id === p1), "a pending post is invisible to others in the feed");
  ok((await one("select count(*)::int n from public.posts where id = $1", [p1])).n === 0, "a pending post is invisible to others through RLS");
  await expectError(() => db.query("select public.toggle_like($1)", [p1]), /post_not_found/, "nobody can like a post they can't see");
  await expectError(() => db.query("select public.moderate_post($1, 'allow', '{}')", [p1]), /forbidden/, "a regular user cannot moderate");
  await as(Bo, moderator);
  ok((await one("select public.moderate_post($1, 'allow', '{}') s", [p1])).s === "approved", "a moderator approves the post");
  await asSuper();
  ok((await one("select count(*)::int n from public.notifications where user_id = $1 and title like '%mentioned you'", [Bo])).n === 1, "approval notifies the people mentioned");
  await as(Bo);
  ok((await one("select public.get_feed('global', 20, 0) f")).f.some((p) => p.id === p1), "an approved post appears in others' feeds");
  const like = (await one("select public.toggle_like($1) r", [p1])).r;
  ok(like.liked === true && like.like_count === 1, "liking counts once");
  ok((await one("select public.toggle_like($1) r", [p1])).r.like_count === 0, "liking again removes the like");
  const re = (await one("select public.react_post($1, 'sprout') r", [p1])).r;
  ok(re.reactions.sprout === 1 && re.mine.includes("sprout"), "reactions toggle on");
  await expectError(() => db.query("select public.react_post($1, 'skull')", [p1]), /invalid_reaction/, "reactions come from the fixed set");

  // Comments: one level of replies.
  const c1 = (await one("select public.add_comment($1, 'Nice work!', null) c", [p1])).c;
  await as(Ana);
  const c2 = (await one("select public.add_comment($1, 'Thank you!', $2) c", [p1, c1.id])).c;
  await as(Bo);
  const c3 = (await one("select public.add_comment($1, 'Any time.', $2) c", [p1, c2.id])).c;
  ok(c2.parent_id === c1.id && c3.parent_id === c1.id, "a reply to a reply attaches to the top-level comment (one level deep)");
  ok((await one("select comment_count::int n from public.posts where id = $1", [p1])).n === 3, "comment count tracks replies");
  await expectError(() => db.query("select public.add_comment($1, '   ', null)", [p1]), /comment_empty/, "empty comments are refused");

  // Rate limit: Seedling-scale post limit per hour.
  await as(Dee);
  await asSuper();
  await db.query("update public.profiles set tier = 0 where id = $1", [Dee]);
  await as(Dee);
  for (let i = 0; i < 3; i++) await db.query("select public.create_post($1, 'public', null)", [`Post number ${i} from a careful seedling`]);
  await expectError(() => db.query("select public.create_post('One more for luck', 'public', null)"), /rate_limited/, "posting is rate-limited by tier");

  // ── Blocks: bidirectional and absolute ─────────────────────────────────
  console.log("  blocks and messages");
  await as(Ana);
  await db.query("insert into public.follows (follower_id, following_id) values ($1, $2)", [Ana, Cy]);
  await as(Cy);
  await db.query("insert into public.follows (follower_id, following_id) values ($1, $2)", [Cy, Ana]);
  const dmAC = (await one("select public.start_conversation($1) id", [Ana])).id;
  await db.query("select public.send_message($1, 'Hi Ana, fancy a duel this week?', null)", [dmAC]);
  await as(Ana);
  ok((await one("select public.get_my_conversations() c")).c.some((c) => c.id === dmAC && c.unread === 1 && !c.is_request), "a DM from someone you follow lands in the inbox with an unread count");
  await db.query("select public.block_user($1)", [Cy]);
  ok((await one("select count(*)::int n from public.follows where (follower_id = $1 and following_id = $2) or (follower_id = $2 and following_id = $1)", [Ana, Cy])).n === 0, "blocking removes follows in both directions");
  await expectError(() => db.query("select public.send_message($1, 'still there?', null)", [dmAC]), /blocked/, "the blocker cannot message the blocked user");
  await as(Cy);
  await expectError(() => db.query("select public.send_message($1, 'hello?', null)", [dmAC]), /blocked/, "a blocked user cannot message the blocker");
  await expectError(() => db.query("select public.start_conversation($1)", [Ana]), /blocked/, "a blocked user cannot open a new DM");
  ok(!(await one("select public.get_feed('global', 20, 0) f")).f.some((p) => p.author.id === Ana), "a blocked user no longer sees the blocker's posts");
  await as(Ana);
  ok(!(await one("select public.get_my_conversations() c")).c.some((c) => c.id === dmAC), "the conversation disappears from the blocker's inbox");
  await db.query("select public.unblock_user($1)", [Cy]);

  // Non-members can't read a conversation.
  await as(Bo);
  ok((await one("select count(*)::int n from public.messages where conversation_id = $1", [dmAC])).n === 0, "non-members cannot read a conversation's messages");
  await expectError(() => db.query("select public.get_thread($1, null, 50)", [dmAC]), /conversation_not_found/, "non-members cannot open a thread");
  await expectError(() => db.query("select public.send_message($1, 'let me in', null)", [dmAC]), /conversation_not_found/, "non-members cannot post into a conversation");
  await expectError(() => db.query("insert into public.messages (conversation_id, body) values ($1, 'direct')", [dmAC]), /permission denied/, "clients cannot insert messages directly");

  // Requests: a stranger's DM lands in Requests and is capped until accepted.
  const dmBD = (await one("select public.start_conversation($1) id", [Dee])).id;
  for (let i = 1; i <= 3; i++) await db.query("select public.send_message($1, $2, null)", [dmBD, `Hello there, message ${i}`]);
  await expectError(() => db.query("select public.send_message($1, 'one more', null)", [dmBD]), /request_pending/, "a stranger gets three messages until the request is accepted");
  await as(Dee);
  const deeInbox = (await one("select public.get_my_conversations() c")).c.find((c) => c.id === dmBD);
  ok(deeInbox?.is_request === true && deeInbox.unread === 3, "a DM from someone you don't follow lands in Requests");
  await db.query("select public.respond_message_request($1, true)", [dmBD]);
  const reply = (await one("select public.send_message($1, 'Hi! Happy to chat.', null) m", [dmBD])).m;
  ok(reply.body === "Hi! Happy to chat." && reply.sender.id === Dee, "accepting the request lets both sides talk");
  await as(Bo);
  const thread = (await one("select public.get_thread($1, null, 50) t", [dmBD])).t;
  ok(thread.messages.length === 4 && thread.members.length === 2, "the thread returns messages and members");
  const msgId = thread.messages[0].id;
  await db.query("select public.react_message($1, '🌱')", [msgId]);
  await db.query("select public.edit_message($1, 'Hello there, edited')", [msgId]);
  await db.query("select public.delete_message($1)", [thread.messages[1].id]);
  const after = (await one("select public.get_thread($1, null, 50) t", [dmBD])).t.messages;
  ok(after[0].edited_at && after[0].reactions["🌱"]?.length === 1, "edits and reactions are recorded");
  ok(after[1].deleted_at && after[1].body === null, "a deleted message keeps a placeholder with no body");
  await as(Dee);
  await expectError(() => db.query("select public.edit_message($1, 'hijack')", [msgId]), /message_not_editable/, "only the sender can edit a message");
  await expectError(() => db.query("update public.conversation_members set last_read_at = now() + interval '1 year' where user_id = $1", [Dee]), /permission denied/, "read receipts cannot be forged");

  // ── Groves: founding costs exactly 10,000 and refuses when short ───────
  console.log("  groves");
  const crest = JSON.stringify({ shape: "leaf", emblem: "sprout", primary: "#3f7d5c", secondary: "#ffcb5c" });
  await asSuper();
  await grant(Ana, 4120, "soc-test:ana:1");
  await as(Ana);
  const anaBefore = await wallet(Ana);
  await expectError(() => db.query("select public.create_guild('Short Of Spark', 'short-of-spark', null, $1::jsonb, 'open', 10000)", [crest]), /insufficient_funds/, "founding a Grove refuses cleanly when short of 10,000");
  ok((await wallet(Ana)).b === anaBefore.b && (await one("select count(*)::int n from public.guilds where slug = 'short-of-spark'")).n === 0, "a refused founding moves no Spark and creates no Grove");
  await asSuper();
  await grant(Ana, 8000, "soc-test:ana:2");
  await as(Ana);
  await expectError(() => db.query("select public.create_guild('Bad Crest', 'bad-crest', null, '{\"shape\":\"star\"}'::jsonb, 'open', 10000)"), /invalid_crest/, "crest parameters are validated");
  const before = (await wallet(Ana)).b;
  const g = (await one("select public.create_guild('Rain Catchers', 'rain-catchers', 'Every drop counts.', $1::jsonb, 'request', 10000) g", [crest])).g;
  ok(g.cost === 10000 && g.balance === before - 10000 && (await wallet(Ana)).b === before - 10000, "founding a Grove debits exactly 10,000 Spark");
  await asSuper();
  ok((await one("select count(*)::int n from public.ledger_entries where user_id = $1 and reason = 'guild_creation' and amount = -10000", [Ana])).n === 1, "the founding cost is one guild_creation ledger entry");
  await as(Bo);
  await expectError(() => db.query("select public.join_guild($1)", [g.id]), /grove_requires_request/, "request-only Groves refuse a direct join");
  await db.query("select public.request_join($1, 'Keen to help with rain gardens!')", [g.id]);
  await as(Cy);
  await expectError(() => db.query("select public.decide_join_request($1, $2, true)", [g.id, Bo]), /forbidden/, "only owners and officers decide join requests");
  await as(Ana);
  const grove = (await one("select public.get_grove('rain-catchers') g")).g;
  ok(grove.requests.length === 1 && grove.my_role === "owner", "owners see pending join requests");
  await db.query("select public.decide_join_request($1, $2, true)", [g.id, Bo]);
  await as(Bo);
  const mine = (await one("select public.get_grove('rain-catchers') g")).g;
  ok(mine.my_role === "member" && mine.channel_id, "an approved member joins the roster and the Grove channel");
  ok((await one("select public.get_my_conversations() c")).c.some((c) => c.kind === "guild" && c.id === mine.channel_id), "the Grove channel appears in the member's inbox");
  await db.query("select public.send_message($1, 'Hello Rain Catchers!', null)", [mine.channel_id]);
  await as(Cy);
  ok((await one("select count(*)::int n from public.messages where conversation_id = $1", [mine.channel_id])).n === 0, "non-members cannot read the Grove channel");
  await as(Bo);
  await db.query("select public.leave_guild()");
  ok(!(await one("select public.get_my_conversations() c")).c.some((c) => c.id === mine.channel_id), "leaving a Grove leaves its channel");

  // ── Duels: stakes lock, then release ───────────────────────────────────
  console.log("  duels");
  await asSuper();
  await grant(Bo, 3000, "soc-test:bo:1");
  await grant(Cy, 3000, "soc-test:cy:1");
  await as(Bo);
  await expectError(() => db.query("select public.create_duel($1, 'energy', 168, 100, null)", [Cy]), /duel_requires_follow/, "direct duels go to people you follow");
  await db.query("insert into public.follows (follower_id, following_id) values ($1, $2)", [Bo, Cy]);
  await expectError(() => db.query("select public.create_duel($1, 'energy', 168, 999999, null)", [Cy]), /stake_too_high/, "stakes are capped by tier");
  const bo0 = await wallet(Bo);
  const duel = (await one("select public.create_duel($1, 'energy', 24, 500, 'Lights off, game on') d", [Cy])).d;
  const bo1 = await wallet(Bo);
  ok(bo1.b === bo0.b - 500 && bo1.l === bo0.l + 500 && duel.locked === bo1.l, "the challenger's stake is locked, not spent");
  await as(Cy);
  const cy0 = await wallet(Cy);
  await db.query("select public.accept_duel($1)", [duel.id]);
  const cy1 = await wallet(Cy);
  ok(cy1.b === cy0.b - 500 && cy1.l === cy0.l + 500, "accepting locks the opponent's matching stake");
  await expectError(() => db.query("select public.settle_duel($1)", [duel.id]), /duel_not_finished/, "a running duel cannot be settled early");

  // Cy verifies an energy task inside the window, then the window closes.
  await asSuper();
  const t = (await one(`insert into public.user_tasks (user_id, template_id, assigned_on, expires_at)
    select $1, id, public.local_today($1), now() + interval '6 hours' from public.task_templates where slug = 'thermostat-one-degree' returning id`, [Cy])).id;
  await as(Cy);
  await db.query("select public.submit_task_proof($1, '{}')", [t]);
  await asSuper();
  await db.query("update public.duels set starts_at = now() - interval '25 hours', ends_at = now() - interval '1 minute' where id = $1", [duel.id]);
  await db.query("update public.user_tasks set submitted_at = now() - interval '2 hours', resolved_at = now() - interval '2 hours' where id = $1", [t]);
  const cyMid = await wallet(Cy);
  const boMid = await wallet(Bo);
  await as(Bo);
  const settled = (await one("select public.settle_duel($1) r", [duel.id])).r;
  ok(settled.duel.state === "settled" && settled.duel.winner_id === Cy, "the higher verified score wins the duel");
  await asSuper();
  const cy2 = await wallet(Cy);
  const bo2 = await wallet(Bo);
  ok(cy2.l === cyMid.l - 500 && bo2.l === boMid.l - 500, "settlement releases both locked stakes");
  ok(cy2.b === cyMid.b + 950 && bo2.b === boMid.b, "the winner takes the pot minus the 5% rake; the loser's stake is spent");
  await as(Bo);
  const open = (await one("select public.create_duel(null, null, 72, 200, null) d")).d;
  const bo3 = await wallet(Bo);
  await db.query("select public.cancel_duel($1)", [open.id]);
  const bo4 = await wallet(Bo);
  ok(bo4.b === bo3.b + 200 && bo4.l === bo3.l - 200, "cancelling an open challenge returns the stake in full");
  await asSuper();
  const stale = (await one("insert into public.duels (challenger_id, opponent_id, stake, created_at) values ($1, null, 0, now() - interval '3 days') returning id", [Bo])).id;
  await db.query("select public.job_settle_duels()");
  ok((await one("select state from public.duels where id = $1", [stale])).state === "expired", "unanswered challenges expire after 48 hours");

  // ── World events: verified tasks move progress; settlement pays ────────
  console.log("  world events");
  await asSuper();
  const ev = (await one(`insert into public.world_events (slug, name, description, kind, category, target, unit, starts_at, ends_at, rewards)
    values ('soc-test-water', 'Test water week', 'Test event', 'collective', 'water', 1, 'actions', now() - interval '1 day', now() + interval '3 days',
            '{"participant":100,"early_bonus":40}') returning id`)).id;
  const wt = (await one(`insert into public.user_tasks (user_id, template_id, assigned_on, expires_at)
    select $1, id, public.local_today($1), now() + interval '6 hours' from public.task_templates where slug = 'bucket-warmup-water' returning id`, [Dee])).id;
  await db.query("select public.verify_user_task($1, '{}')", [wt]);
  const evRow = await one("select progress::int p, completed_at from public.world_events where id = $1", [ev]);
  ok(evRow.p === 1 && evRow.completed_at, "a verified task in the category moves the event and records when the target fell");
  await as(Dee);
  ok((await one("select public.get_world_events() e")).e.find((e) => e.id === ev)?.my_contribution === 1, "the event shows the viewer's own contribution");
  await asSuper();
  // Close the event two days after the target fell, with the task inside the window.
  await db.query("update public.world_events set starts_at = now() - interval '4 days', completed_at = now() - interval '3 days', ends_at = now() - interval '1 second' where id = $1", [ev]);
  await db.query("update public.user_tasks set resolved_at = now() - interval '3 days' where id = $1", [wt]);
  const dee0 = await wallet(Dee);
  await db.query("select public.job_settle_world_events()");
  await db.query("select public.job_settle_world_events()");
  ok((await wallet(Dee)).b === dee0.b + 140, "contributors are paid the participant reward and early bonus exactly once");

  // ── Discover respects privacy and blocks ───────────────────────────────
  await as(Dee);
  const disc = (await one("select public.get_discover() d")).d;
  const listed = [...disc.interests, ...disc.nearby, ...disc.tier, ...disc.rising].map((p) => p.id);
  ok(!listed.includes(Dee), "discover never suggests yourself");

  // ── The ledger still reconciles ────────────────────────────────────────
  await asSuper();
  ok((await one("select count(*)::int n from public.reconcile_ledger()")).n === 0, "ledger reconciles after Groves, duels and events (Σ amount = balance + locked)");
}
