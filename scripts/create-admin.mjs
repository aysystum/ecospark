// Creates (or updates) the staff owner account, directly in the project
// database. Writes an auth.users row with a bcrypt password, the matching
// auth.identities email identity, then lets the app's own trigger build the
// profile and wallet. Finally it stamps app_role=owner, confirms the email,
// finishes onboarding and funds the account for testing.
//
//   node scripts/create-admin.mjs <email> <username> <password>
//
// Nothing here is printed except the confirmation line.
import { readFileSync } from "node:fs";
import pg from "pg";

const envText = readFileSync(new URL("../.env.local", import.meta.url), "utf8");
for (const line of envText.split(/\r?\n/)) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
  if (m) process.env[m[1]] ??= m[2];
}

const [email, username, password] = process.argv.slice(2);
if (!email || !username || !password) {
  console.error("usage: node scripts/create-admin.mjs <email> <username> <password>");
  process.exit(2);
}

const c = new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false } });
await c.connect();

try {
  await c.query("begin");

  const existing = await c.query("select id from auth.users where lower(email) = lower($1) limit 1", [email]);
  let id = existing.rows[0]?.id;

  if (!id) {
    const ins = await c.query(
      `insert into auth.users
         (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
          raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
          is_sso_user, is_anonymous, email_change_confirm_status,
          confirmation_token, recovery_token, email_change, email_change_token_new,
          email_change_token_current, phone_change, phone_change_token, reauthentication_token)
       values
         ('00000000-0000-0000-0000-000000000000', gen_random_uuid(), 'authenticated', 'authenticated', $1,
          extensions.crypt($2, extensions.gen_salt('bf')), now(),
          jsonb_build_object('provider', 'email', 'providers', jsonb_build_array('email'), 'app_role', 'owner'),
          jsonb_build_object('username', $3::text, 'display_name', 'EcoSpark Staff', 'age_confirmed', true, 'terms_accepted', true),
          now(), now(), false, false, 0,
          '', '', '', '', '', '', '', '')
       returning id`,
      [email, password, username],
    );
    id = ins.rows[0].id;
  } else {
    await c.query(
      `update auth.users
          set encrypted_password = extensions.crypt($2, extensions.gen_salt('bf')),
              email_confirmed_at = coalesce(email_confirmed_at, now()),
              raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb)
                || jsonb_build_object('provider', 'email', 'providers', jsonb_build_array('email'), 'app_role', 'owner'),
              confirmation_token = coalesce(confirmation_token, ''),
              recovery_token = coalesce(recovery_token, ''),
              email_change = coalesce(email_change, ''),
              email_change_token_new = coalesce(email_change_token_new, ''),
              email_change_token_current = coalesce(email_change_token_current, ''),
              reauthentication_token = coalesce(reauthentication_token, ''),
              updated_at = now()
        where id = $1`,
      [id, password],
    );
  }

  // GoTrue needs the provider identity for password sign-in.
  await c.query(
    `insert into auth.identities (id, user_id, provider_id, provider, identity_data, created_at, updated_at, last_sign_in_at)
     values (gen_random_uuid(), $1::uuid, $2::text, 'email',
             jsonb_build_object('sub', $2::text, 'email', $3::text, 'email_verified', true), now(), now(), now())
     on conflict (provider_id, provider) do update
        set identity_data = excluded.identity_data, updated_at = now()`,
    [id, id, email],
  );

  // A trigger created the profile; finish it and make sure the wallet exists.
  await c.query(
    `update public.profiles
        set verified_at = coalesce(verified_at, now()),
            age_confirmed_at = coalesce(age_confirmed_at, now()),
            terms_accepted_at = coalesce(terms_accepted_at, now()),
            onboarded_at = coalesce(onboarded_at, now())
      where id = $1`,
    [id],
  );
  await c.query("insert into public.wallets (user_id) values ($1) on conflict (user_id) do nothing", [id]);

  // Testing float: 250k Spark, on the ledger like any other grant.
  const balance = await c.query("select balance from public.wallets where user_id = $1", [id]);
  if (Number(balance.rows[0]?.balance ?? 0) < 250000) {
    await c.query(
      `select public.credit_user($1, $2::bigint, 'admin_grant', 'profile', $1::uuid,
                                 'admin-seed-' || $1::text, jsonb_build_object('note', 'staff account testing float'))`,
      [id, 250000 - Number(balance.rows[0]?.balance ?? 0)],
    );
  }

  await c.query("commit");
  console.log(`admin ready: ${email} (username ${username}, app_role owner)`);
} catch (e) {
  await c.query("rollback");
  console.error("failed:", e.message);
  process.exitCode = 1;
} finally {
  await c.end();
}
