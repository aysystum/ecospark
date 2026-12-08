// End-to-end check of the rewards path against the live project:
// password sign-in → open cases until a duplicate converts to Spark →
// equip an owned frame → read the profile's equipped map back.
//
//   node scripts/verify-rewards.mjs <email> <password>
import { readFileSync } from "node:fs";

const envText = readFileSync(new URL("../.env.local", import.meta.url), "utf8");
for (const line of envText.split(/\r?\n/)) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
  if (m) process.env[m[1]] ??= m[2];
}
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const [email, password] = process.argv.slice(2);

const call = async (path, init = {}) => {
  const res = await fetch(`${url}${path}`, {
    ...init,
    headers: {
      apikey: key,
      Authorization: `Bearer ${init.token ?? key}`,
      "Content-Type": "application/json",
      ...(init.headers ?? {}),
    },
  });
  const text = await res.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  return { status: res.status, body };
};

const login = await fetch(`${url}/auth/v1/token?grant_type=password`, {
  method: "POST",
  headers: { apikey: key, "Content-Type": "application/json" },
  body: JSON.stringify({ email, password }),
});
const session = await login.json();
if (!session.access_token) {
  console.error("LOGIN FAILED", login.status, JSON.stringify(session).slice(0, 300));
  process.exit(1);
}
console.log("login ok · app_role =", session.user.app_metadata?.app_role);

const token = session.access_token;
const boxes = await call("/rest/v1/reward_items?select=id,slug,price&type=eq.loot_box&order=price", { token });
console.log("cases:", boxes.body.map((b) => `${b.slug}@${b.price}`).join(", "));

const bronze = boxes.body.find((b) => b.slug === "box-bronze");

let sawDuplicate = null;
for (let i = 0; i < 8; i++) {
  const r = await call("/rest/v1/rpc/open_loot_box", {
    method: "POST",
    token,
    body: JSON.stringify({ p_box: bronze.id, p_client_seed: "verify-seed", p_idempotency_key: `verify-${Date.now()}-${i}` }),
  });
  if (r.status !== 200) {
    console.error("OPEN FAILED", r.status, JSON.stringify(r.body).slice(0, 400));
    process.exit(1);
  }
  const item = r.body.item;
  const line = `#${i + 1} ${item.rarity} ${item.name}${r.body.duplicate ? ` · DUPLICATE +${r.body.spark_refund} Spark` : ""} · balance ${r.body.balance}`;
  console.log(line);
  if (r.body.duplicate) sawDuplicate = r.body;
}
if (!sawDuplicate) console.log("no duplicate in 8 rolls (random) — conversion path not exercised");

const inv = await call("/rest/v1/user_inventory?select=item_id,reward_items(slug,type,name)&limit=5", { token });
const frame = inv.body.find((r) => r.reward_items?.type === "frame");
if (frame) {
  const eq = await call("/rest/v1/rpc/equip_item", {
    method: "POST",
    token,
    body: JSON.stringify({ p_slot: "frame", p_item: frame.item_id }),
  });
  console.log("equip:", eq.status, JSON.stringify(eq.body).slice(0, 160));
} else {
  console.log("no frame owned yet");
}

const profile = await call("/rest/v1/rpc/get_my_profile", { method: "POST", token, body: "{}" });
console.log("profile equipped:", JSON.stringify(profile.body?.equipped ?? null));

const openings = await call("/rest/v1/loot_box_openings?select=duplicate,spark_refund,opened_at&order=opened_at.desc&limit=3", { token });
console.log("openings:", openings.status, JSON.stringify(openings.body).slice(0, 240));
