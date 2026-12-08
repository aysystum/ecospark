// DB assertions for migration 1500: settings, privacy, Arena self-exclusion
// and account deletion. Loaded by scripts/validate-db.mjs with the shared
// harness; self-contained (creates its own users, ends as superuser).

export default async function settings({ db, ok, expectError, as, asSuper, one }) {
  await asSuper();
  const mk = async (email, username) =>
    (await one(
      `insert into auth.users (email, raw_user_meta_data, email_confirmed_at)
       values ($1, jsonb_build_object('username', $2::text, 'age_confirmed', true, 'terms_accepted', true), now()) returning id`,
      [email, username],
    )).id;
  const S1 = await mk("settings.one@example.com", "settings_one");
  const S2 = await mk("settings.two@example.com", "settings_two");
  const settingsOf = async (id) => (await one("select settings from public.profiles where id = $1", [id])).settings;
  const s2Before = JSON.stringify(await settingsOf(S2));

  // Settings: a validated deep merge into the caller's own row.
  await as(S1);
  await db.query(`select public.update_my_settings('{"privacy":{"visibility":"followers"},"notifications":{"streak":{"email":false}}}'::jsonb)`);
  const merged = (await one(`select public.update_my_settings('{"privacy":{"leaderboard":false},"motion":"reduced"}'::jsonb) s`)).s;
  ok(
    merged.privacy.visibility === "followers" && merged.privacy.leaderboard === false && merged.notifications.streak.email === false && merged.motion === "reduced",
    "settings patches deep-merge into the document instead of replacing it",
  );
  await asSuper();
  ok(JSON.stringify(await settingsOf(S2)) === s2Before, "settings merge touches only the caller's row");
  await as(S1);
  await expectError(() => db.query(`select public.update_my_settings('{"privacy":{"visibility":"everyone"}}')`), /invalid_setting/, "settings values are validated server-side");
  await expectError(() => db.query(`select public.update_my_settings('{"wallet":{"balance":1}}')`), /invalid_setting/, "unknown settings sections are refused");
  await expectError(() => db.query(`select public.update_my_settings('{"notifications":{"system":{"email":false}}}')`), /system_notices_required/, "security notices cannot be switched off");
  await expectError(() => db.query("select public.update_my_settings('{}')"), /invalid_setting/, "an empty settings patch is refused");

  const prefs = (await one("select public.update_my_preferences(array['water','food','water'], 6::smallint, 'volt') r")).r;
  ok(prefs.daily_goal === 6 && prefs.companion === "volt" && prefs.interests.length === 2, "interests, daily goal and companion update through the RPC");
  await expectError(() => db.query("select public.update_my_preferences(array['crypto'], 3::smallint, 'fern')"), /invalid_interest/, "unknown interests are refused");
  await expectError(() => db.query("update public.profiles set interests = '{energy}', daily_goal = 1 where id = $1", [S1]), /permission denied/, "interests and daily goal are not client-writable columns");
  await expectError(() => db.query("update public.profiles set self_excluded_until = null, deleted_at = null where id = $1", [S1]), /permission denied/, "self-exclusion and deletion are not client-writable columns");

  // Arena self-exclusion: immediate, extend-only, permanent = infinity.
  await expectError(() => db.query("select public.set_self_exclusion('7d', 'ok')"), /confirmation_mismatch/, "self-exclusion requires the typed confirmation");
  await db.query("select public.set_self_exclusion('30d', 'exclude me')");
  const ex1 = await one("select (public.get_my_profile()).self_excluded_until u");
  ok(ex1.u && new Date(ex1.u).getTime() > Date.now() + 29 * 864e5, "self-exclusion takes effect immediately (30 days)");
  await expectError(() => db.query("select public.set_self_exclusion('24h', 'exclude me')"), /self_exclusion_cannot_shorten/, "self-exclusion cannot be shortened");
  const ex2 = await one("select (public.get_my_profile()).self_excluded_until u");
  ok(new Date(ex2.u).getTime() === new Date(ex1.u).getTime(), "a refused shorter exclusion leaves the original end date");
  await db.query("select public.set_self_exclusion('permanent', ' Exclude Me ')");
  ok((await one("select (public.get_my_profile()).self_excluded_until = 'infinity'::timestamptz p")).p === true, "a permanent exclusion is stored as infinity");
  await expectError(() => db.query("select public.set_self_exclusion('30d', 'exclude me')"), /self_exclusion_cannot_shorten/, "a permanent exclusion cannot be shortened");
  ok((await one("select count(*)::int n from public.notifications where user_id = $1 and kind = 'arena'", [S1])).n === 2, "each exclusion leaves an Arena notice on record");

  // Public profile: privacy applied in the database.
  await as(S2);
  const hidden = (await one("select public.get_public_profile('settings_one') r")).r;
  ok(hidden?.restricted === true && hidden.reason === "followers" && !("stats" in hidden), "a followers-only profile shows identity only to non-followers");
  await db.query("insert into public.follows (follower_id, following_id) values ($1, $2)", [S2, S1]);
  const shown = (await one("select public.get_public_profile('settings_one') r")).r;
  ok(shown?.restricted === false && shown.country === null && typeof shown.stats?.tasks_verified === "number", "followers see the full profile; country stays hidden while location sharing is off");
  await as(S1);
  await db.query("update public.profiles set country = 'IN' where id = $1", [S1]);
  await db.query(`select public.update_my_settings('{"privacy":{"locationLight":true}}')`);
  await as(S2);
  ok((await one("select public.get_public_profile('settings_one') r")).r?.country === "IN", "country appears once the owner shares their location");
  await as(null);
  ok((await one("select public.get_public_profile('settings_one') r")).r?.restricted === true, "anon sees identity only on a followers-only profile");

  // Account deletion: soft, with a 30-day grace period.
  await as(S1);
  await expectError(() => db.query("select public.request_account_deletion('settings_two')"), /confirmation_mismatch/, "deletion requires typing your own username");
  await db.query("select public.request_account_deletion('SETTINGS_ONE')");
  ok(!!(await one("select (public.get_my_profile()).deleted_at d")).d, "account deletion sets deleted_at");
  await as(S2);
  ok((await one("select count(*)::int n from public.profiles where id = $1", [S1])).n === 0, "a profile pending deletion disappears for everyone else");
  ok((await one("select public.get_public_profile('settings_one') r")).r === null, "a profile pending deletion has no public page");
  await as(S1);
  ok((await one("select public.cancel_account_deletion() r")).r === true && !(await one("select (public.get_my_profile()).deleted_at d")).d, "deletion can be cancelled within the grace period");
  await expectError(() => db.query("select public.cancel_account_deletion()"), /nothing_to_cancel/, "cancelling twice is refused cleanly");
  await as(null);
  await expectError(() => db.query(`select public.update_my_settings('{"motion":"reduced"}')`), /permission denied/, "anon cannot call the settings RPCs");
  await asSuper();
}
