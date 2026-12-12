// DB assertions for migrations 1600 (Learn RPCs) and 1650 (generated
// content): progress, prerequisites, quiz grading, the once-per-course
// reward, and what finishing a course unlocks. Loaded by
// scripts/validate-db.mjs with the shared harness; self-contained.
//
// Answer keys mirror lib/learn/answer-keys.ts (five questions per quiz).
const KEYS = {
  "water-wise": [1, 1, 0, 2, 0],
  "climate-foundations": [1, 0, 1, 1, 0],
  "food-systems": [0, 0, 1, 0, 1],
  "regenerative-food": [1, 2, 0, 1, 2],
};
const wrong = (key, n) => key.map((a, i) => (i < n ? (a + 1) % 3 : a)); // first n answers wrong
const arr = (xs) => `array[${xs.join(",")}]::smallint[]`;

export default async function learn({ db, ok, expectError, as, asSuper, one }) {
  await asSuper();
  const L = (
    await one(
      `insert into auth.users (email, raw_user_meta_data, email_confirmed_at)
       values ('learner@example.com', jsonb_build_object('username', 'learner_one', 'age_confirmed', true, 'terms_accepted', true), now()) returning id`,
    )
  ).id;
  const course = async (slug) => await one("select id, points_reward from public.courses where slug = $1", [slug]);
  const lessons = async (id) => (await db.query("select id from public.lessons where course_id = $1 order by order_index", [id])).rows.map((r) => r.id);
  const balance = async () => Number((await one("select balance from public.wallets where user_id = $1", [L])).balance);
  const submit = async (id, answers) => (await one(`select public.submit_course_quiz($1, ${arr(answers)}) r`, [id])).r;
  const readAll = async (id) => {
    for (const l of await lessons(id)) await db.query("select public.complete_lesson($1)", [l]);
  };

  // Content landed from the generated migration.
  ok((await one("select count(*)::int n from public.courses")).n === 15, "fifteen courses across eight paths");
  ok((await one("select count(*)::int n from public.quizzes z join public.courses c on c.id = z.course_id where jsonb_array_length(z.questions) <> 5")).n === 0, "every course quiz has five questions");
  ok((await one("select count(*)::int n from public.task_templates where requires_course is not null")).n >= 8, "advanced task templates are gated on courses");

  const water = await course("water-wise");
  const waterLessons = await lessons(water.id);
  const climate = await course("climate-foundations");
  const finance = await course("green-finance");
  const financeLessons = await lessons(finance.id);

  await as(L);
  // Clients cannot write progress or read answers directly.
  await expectError(
    () => db.query("insert into public.user_course_progress (user_id, course_id, state) values ($1, $2, 'completed')", [L, water.id]),
    /permission denied/,
    "progress is not client-writable",
  );
  await expectError(() => db.query("select * from public.quiz_keys"), /permission denied/, "quiz answers are unreadable");
  await expectError(() => db.query("select public.award_course_unlocks($1, $2)", [L, water.id]), /permission denied/, "unlock awards are internal");

  // The quiz needs every lesson read first.
  await expectError(() => submit(water.id, KEYS["water-wise"]), /lessons_incomplete/, "quiz refused until every lesson is read");
  const p1 = (await one("select public.complete_lesson($1) r", [waterLessons[0]])).r;
  ok(p1.lessons_done === 1 && p1.lessons_total === waterLessons.length, "complete_lesson reports progress");
  ok((await one("select public.complete_lesson($1) r", [waterLessons[0]])).r.lessons_done === 1, "re-reading a lesson is idempotent");
  for (const id of waterLessons.slice(1)) await db.query("select public.complete_lesson($1)", [id]);
  ok((await one("select count(*)::int n from public.user_course_progress where course_id = $1", [water.id])).n === waterLessons.length + 1, "progress rows: one per lesson plus the course row");

  await expectError(() => submit(water.id, [1]), /answer_every_question/, "partial answers are refused");

  // Advanced water tasks stay out of the pool until the course is done.
  const advWater = (await one("select id from public.task_templates where slug = 'adv-shower-timer-week'")).id;
  await expectError(() => db.query("select public.self_assign_task($1)", [advWater]), /template_locked/, "a course-gated task is locked before the course");

  // Fail first (3 of 5 = 60%), nothing paid.
  const before = await balance();
  const fail = await submit(water.id, wrong(KEYS["water-wise"], 2));
  ok(fail.passed === false && fail.score === 60 && fail.reward.total === 0, "60% fails and pays nothing");
  ok((await balance()) === before, "balance unchanged after a fail");

  // Perfect pass: base + 25% bonus, paid once, with unlocks.
  const pass = await submit(water.id, KEYS["water-wise"]);
  ok(
    pass.passed && pass.perfect && pass.reward.base === water.points_reward && pass.reward.bonus === Math.floor(water.points_reward * 0.25),
    `perfect pass pays ${water.points_reward} + 25% bonus`,
  );
  ok((await balance()) === before + pass.reward.total + 50, "wallet credited the reward plus the First Lesson achievement");
  ok(pass.unlocks.some((u) => u.kind === "achievement" && u.slug === "first-lesson"), "first course awards First Lesson");
  ok(pass.unlocks.some((u) => u.kind === "tasks"), "the result lists the advanced tasks it opened");
  const again = await submit(water.id, KEYS["water-wise"]);
  ok(again.already_completed === true && again.reward.total === 0 && again.unlocks.length === 0, "retaking a passed quiz never pays or unlocks again");
  ok((await one("select count(*)::int n from public.ledger_entries where user_id = $1 and reason in ('learn_completed','quiz_perfect')", [L])).n === 2, "exactly two learn ledger lines (base + bonus)");
  ok((await one("select state from public.user_course_progress where user_id = $1 and course_id = $2 and lesson_id is null", [L, water.id])).state === "completed", "course marked completed");
  ok((await one("select public.self_assign_task($1) r", [advWater])).r !== null, "the advanced task opens once the course is done");

  // Prerequisites: Green Finance needs Climate Foundations.
  await expectError(() => db.query("select public.complete_lesson($1)", [financeLessons[0]]), /course_locked/, "a course with unmet prerequisites is locked");
  await readAll(climate.id);
  const cPass = await submit(climate.id, wrong(KEYS["climate-foundations"], 1));
  ok(cPass.passed && !cPass.perfect && cPass.score === 80 && cPass.reward.base === climate.points_reward && cPass.reward.bonus === 0, "4 of 5 passes at 80% and pays the base only");
  ok(cPass.unlocks.some((u) => u.kind === "title" && u.slug === "title-course-climate-foundations"), "a course awards its title");
  ok((await one("select count(*)::int n from public.user_inventory i join public.reward_items r on r.id = i.item_id where i.user_id = $1 and r.slug = 'title-course-climate-foundations'", [L])).n === 1, "the title lands in the inventory");
  ok((await one("select public.complete_lesson($1) r", [financeLessons[0]])).r.lessons_done === 1, "completing the prerequisite unlocks the next course");

  // A full path (Food Systems → Regenerative Food) awards the path frame and Pathfinder.
  const food = await course("food-systems");
  const regen = await course("regenerative-food");
  await readAll(food.id);
  const fPass = await submit(food.id, KEYS["food-systems"]);
  ok(!fPass.unlocks.some((u) => u.slug === "frame-path-food-systems"), "half a path doesn't award the path frame");
  await readAll(regen.id);
  const rPass = await submit(regen.id, KEYS["regenerative-food"]);
  // By now the learner has earned over 1,200 tapered Spark today, so the
  // daily taper (§7.4) trims the payout; the ledger keeps the raw amount.
  const regenLines = (await db.query("select amount, metadata from public.ledger_entries where user_id = $1 and ref_id = $2 order by id", [L, regen.id])).rows;
  const raw = regenLines.map((r) => Number(r.metadata.raw_amount ?? r.amount));
  ok(raw[0] === 600 && raw[1] === 150, "an expert course pays 600 + 150 before the daily taper");
  ok(rPass.reward.base === Number(regenLines[0].amount) && rPass.reward.base < 600 && regenLines[0].metadata.tapered === true, "the reported reward is what the taper actually paid");
  ok(
    ["frame-path-food-systems", "title-path-food-systems", "pathfinder"].every((s) => rPass.unlocks.some((u) => u.slug === s)),
    "finishing a path awards its frame, its title and Pathfinder",
  );

  await as(null);
  await expectError(() => db.query("select public.complete_lesson($1)", [waterLessons[0]]), /permission denied/, "anon cannot record progress");
  await asSuper();
  ok((await one("select count(*)::int n from public.reconcile_ledger()")).n === 0, "ledger still reconciles after Learn payouts");
}
