import { connect } from "./db.mjs";

const EMAIL = "qa.arena@ecospark.test";
const PASSWORD = "Spark-QA-2026!";

const client = await connect();
await client.query("begin");
try {
  const existing = await client.query(`select id from auth.users where email = $1`, [EMAIL]);
  let id = existing.rows[0]?.id;
  if (id) {
    await client.query(
      `update auth.users set encrypted_password = crypt($2, gen_salt('bf')), email_confirmed_at = now(), banned_until = null, deleted_at = null, updated_at = now() where id = $1`,
      [id, PASSWORD],
    );
  } else {
    const ins = await client.query(
      `insert into auth.users (
         instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
         raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
         confirmation_token, recovery_token, email_change_token_new, email_change
       ) values (
         '00000000-0000-0000-0000-000000000000', gen_random_uuid(), 'authenticated', 'authenticated',
         $1, crypt($2, gen_salt('bf')), now(),
         '{"provider":"email","providers":["email"]}', '{"username":"qaarena"}', now(), now(), '', '', '', ''
       ) returning id`,
      [EMAIL, PASSWORD],
    );
    id = ins.rows[0].id;
    await client.query(
      `insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
       values (gen_random_uuid(), $1::uuid, $1::text, jsonb_build_object('sub', $1::text, 'email', $2::text), 'email', now(), now(), now())`,
      [String(id), EMAIL],
    );
  }
  await client.query(
    `insert into public.profiles (id, username, display_name, tier, age_confirmed_at, terms_accepted_at, onboarded_at, referral_code)
     values ($1, 'qaarena', 'QA Arena', 3, now(), now(), now(), upper(substr(md5(random()::text), 1, 8)))
     on conflict (id) do update set tier = 3, age_confirmed_at = now(), terms_accepted_at = now(),
       onboarded_at = now(), banned_until = null, ban_reason = null, deleted_at = null`,
    [id],
  );
  await client.query(
    `insert into public.wallets (user_id, balance) values ($1, 500000)
     on conflict (user_id) do update set balance = 500000, updated_at = now()`,
    [id],
  );
  await client.query("commit");
  console.log(JSON.stringify({ id, email: EMAIL, password: PASSWORD }));
} catch (e) {
  await client.query("rollback");
  console.error(e.message);
  process.exitCode = 1;
} finally {
  await client.end();
}
