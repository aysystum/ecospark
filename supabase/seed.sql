-- ════════════════════════════════════════════════════════════════════════
-- EcoSpark v2 · seed data. Idempotent: safe to re-run.
-- Task values follow the deterministic difficulty table (never model-chosen,
-- §11.5): difficulty 1 → 10, 2 → 30, 3 → 60, 4 → 120, 5 → 250 Spark.
-- CO₂e coefficients are per action, with the source cited (§23.9). They are
-- estimates applied to self-reported action and are labelled as such in-app.
-- ════════════════════════════════════════════════════════════════════════

-- ── Reserved usernames (§10.1) ──────────────────────────────────────────
insert into public.usernames_reserved (username, reason) values
  ('admin','system'),('administrator','system'),('root','system'),('support','system'),('ecospark','brand'),
  ('eco_spark','brand'),('moderator','system'),('mod','system'),('system','system'),('official','impersonation'),
  ('staff','impersonation'),('team','impersonation'),('help','system'),('api','system'),('null','system'),
  ('undefined','system'),('owner','system'),('security','system'),('billing','system'),('spark','brand'),
  ('sparkbot','brand'),('agent','brand'),('assistant','brand'),('verify','system'),('verified','impersonation'),
  ('settings','route'),('dashboard','route'),('profile','route'),('login','route'),('signup','route'),
  ('arena','route'),('wallet','route'),('rewards','route'),('tasks','route'),('learn','route'),
  ('leaderboard','route'),('community','route'),('messages','route'),('notifications','route'),('legal','route')
on conflict do nothing;

-- ── Economy constants (§7, live-editable in the admin panel §22.4) ──────
insert into public.app_config (key, value, description) values
  ('tasks_per_day',            '6',     'Assigned tasks per local day (§11.1)'),
  ('daily_bonus_multiplier',   '1.5',   'Daily bonus task multiplier (§7.1)'),
  ('task_points_by_difficulty','[10,30,60,120,250]', 'Base Spark by difficulty 1–5 (§11.5)'),
  ('daily_login_calendar',     '[5,10,15,20,30,40,50]', '7-day escalating login rewards (§7.1)'),
  ('streak_milestones',        '{"7":100,"30":300,"100":750,"365":2000,"1000":5000}', 'Streak milestone bonuses (§7.1)'),
  ('welcome_grant',            '200',   'Onboarding welcome grant (§10.5)'),
  ('referral_referrer',        '250',   'Paid to the referrer on the referee''s first verified task'),
  ('referral_referee',         '100',   'Paid to the referee on their first verified task'),
  ('referral_milestone',       '1000',  'Referrer milestone at 5 / 25 / 100 referrals'),
  ('taper_threshold_1',        '1200',  'Daily paid Spark after which tapered awards pay rate 1 (§7.4)'),
  ('taper_rate_1',             '0.5',   'Taper rate 1'),
  ('taper_threshold_2',        '2000',  'Daily paid Spark after which tapered awards pay rate 2'),
  ('taper_rate_2',             '0.25',  'Taper rate 2'),
  ('self_assign_daily_cap',    '6',     'Pool self-assignments per local day'),
  ('streak_freeze_cost',       '500',   'Streak freeze price, max 3 held (§7.2)'),
  ('task_reroll_cost',         '150',   'Task reroll price, max 3/day (§7.2)'),
  ('username_change_cost',     '2500',  'Username change price, once per 30 days (§7.2)'),
  ('guild_creation_cost',      '10000', 'Grove creation price (§7.2)'),
  ('season_pass_premium_cost', '15000', 'Premium season track (§23.1)'),
  ('casino_house_edge',        '0.03',  'Universal house edge (§20.2)'),
  ('perp_taker_fee',           '0.0005','Perp taker fee on notional (§20.3)'),
  ('prediction_rake',          '0.03',  'Prediction market rake (§20.4)'),
  ('marketplace_cut',          '0.05',  'Cosmetic marketplace cut (§23.4)'),
  ('casino_max_bet_by_tier',   '{"1":1000,"2":5000,"3":15000,"4":50000,"5":100000}', 'Max casino bet per tier (§20.2)'),
  ('moderation_required',      'false', 'Hold posts for AI moderation before they are visible (§16)'),
  ('ai_monthly_budget_usd',    '50',    'Non-essential AI features disable above this spend (§21.3)')
on conflict (key) do nothing;

-- ── Task templates (§11) ────────────────────────────────────────────────
insert into public.task_templates (slug, title, description, category, difficulty, base_points, co2_grams, impact_source, proof_type, proof_hint, proof_config, cooldown_hours) values
  -- energy
  ('line-dry-laundry','Line-dry a full load of laundry','Skip the tumble dryer for one load. Photo of it on the line or rack.','energy',2,30,1800,'Energy Saving Trust: ~1.8 kg CO₂e per dryer cycle avoided','photo','Clothes drying on a line or rack','{}',48),
  ('thermostat-one-degree','Set your thermostat 1°C closer to outside','Heating or cooling — one degree for a full day.','energy',1,10,600,'IEA: ~6% heating demand per °C; typical home daily share','checkbox','Self-declared','{}',24),
  ('switch-to-led','Replace a bulb with an LED','Swap any incandescent or halogen bulb still in use.','energy',2,30,2400,'US DOE: ~80% less energy than halogen; first-year saving','photo','The new bulb, installed','{}',168),
  ('standby-off','Switch standby devices off at the wall overnight','TV, consoles, chargers, speakers — off at the plug.','energy',1,10,180,'Energy Saving Trust: standby averages ~£50/yr per home','checkbox','Self-declared','{}',24),
  ('cold-wash','Wash a load at 30°C or cold','Modern detergents clean well cold.','energy',1,10,600,'Energy Saving Trust: ~0.6 kg CO₂e per hot wash avoided','checkbox','Self-declared','{}',24),
  ('daylight-hours','No artificial light before sunset','Work by daylight for the whole day.','energy',2,30,150,'Average 60 W lighting load, ~6 h','checkbox','Self-declared','{}',24),
  ('energy-audit','Do a 15-minute home energy walk-through','Find three things using power for no reason and list them.','energy',3,60,500,'Behavioural audit studies: 5–15% household savings','photo','Your list of three','{}',336),
  -- water
  ('bucket-warmup-water','Catch shower warm-up water for plants','Bucket under the tap while it heats up; use it on plants.','water',1,10,40,'Waterwise UK: ~5 L warm-up water per shower','photo','The bucket in use','{}',24),
  ('short-shower','Take a shower under five minutes','Shorter showers are the biggest home water lever.','water',2,30,350,'Energy Saving Trust: hot water ~0.35 kg CO₂e per avoided minute set','checkbox','Self-declared','{}',24),
  ('full-dishwasher','Run the dishwasher only when it is full','One full cycle instead of two half ones.','water',1,10,300,'Which?: ~1 kWh per cycle avoided','checkbox','Self-declared','{}',24),
  ('fix-running-toilet','Fix a running toilet','Replace the flapper or adjust the float. Before/after photo.','water',4,120,1200,'US EPA WaterSense: a leaking toilet wastes ~750 L/day','photo','The repaired cistern','{}',720),
  ('tap-off-brushing','Tap off while brushing — all day','Morning and night.','water',1,10,20,'Waterwise UK: ~6 L per minute of running tap','checkbox','Self-declared','{}',24),
  ('report-leak','Report a public water leak','Burst pipe or running hydrant? Report it to your utility.','water',3,60,2000,'Utility estimates: an unreported leak loses thousands of litres a day','photo','The leak, or your report confirmation','{}',168),
  -- waste
  ('compost-scraps','Compost a day of kitchen scraps','Food waste in landfill becomes methane; compost does not.','waste',2,30,500,'WRAP: ~0.5 kg CO₂e per kg food waste diverted','photo','Scraps going into compost','{}',24),
  ('zero-single-use','A whole day with no single-use plastic','Bags, cups, cutlery, straws, wrappers — none.','waste',3,60,250,'Plastics Europe lifecycle averages','checkbox','Self-declared','{}',24),
  ('repair-not-replace','Repair something instead of replacing it','Sew, glue, patch or re-solder. Show the fix.','waste',4,120,3000,'Restart Project: average repaired item embodied carbon','photo','The repaired item','{}',168),
  ('sort-recycling','Sort a week of recycling properly','Rinse, separate, and check your council''s rules.','waste',1,10,600,'US EPA WARM model, mixed recyclables','photo','Your sorted recycling','{}',168),
  ('refill-bottle','Refill a bottle instead of buying one','Carry a reusable bottle all day.','waste',1,10,80,'Lifecycle of a 500 ml PET bottle','checkbox','Self-declared','{}',24),
  ('swap-donate','Donate or swap three items you no longer use','Clothes, books, kitchenware — give them a second life.','waste',3,60,4000,'WRAP: reuse saves ~ 4 kg CO₂e per three garments','photo','The items you are passing on','{}',336),
  -- transport
  ('bike-or-walk-trip','Swap one car trip for a bike or walk','Any trip under 5 km you would normally drive.','transport',3,60,2100,'UK DESNZ 2024: average petrol car 0.17 kg CO₂e/km, ~12 km round trip','photo','Your bike, your route, or you on it','{}',24),
  ('walk-errand','Walk a 20-minute errand','Keep the timer running while you walk.','transport',2,30,1300,'UK DESNZ 2024 car factor, ~8 km avoided','timer','20-minute timer, server-verified','{"min_seconds":1200}',24),
  ('public-transport','Take public transport instead of a ride','Bus, metro, tram or train for one trip.','transport',2,30,1700,'UK DESNZ 2024: bus vs. car per passenger-km','receipt','Ticket or app receipt','{}',24),
  ('cycle-commute','Cycle for 30 minutes','Commute, errand or just a ride.','transport',4,120,2500,'UK DESNZ 2024 car factor, ~15 km avoided','timer','30-minute timer, server-verified','{"min_seconds":1800}',24),
  ('car-free-day','Go completely car-free for a day','No driving, no rides.','transport',4,120,4000,'Average daily car use ~23 km × 0.17 kg CO₂e','checkbox','Self-declared','{}',72),
  ('tyre-pressure','Check and correct your tyre pressure','Under-inflated tyres burn more fuel.','transport',2,30,800,'US DOE: up to 3% fuel economy loss','photo','The gauge reading','{}',720),
  -- food
  ('plant-based-dinner','Cook a fully plant-based dinner','No meat, fish, dairy or eggs. Show us the plate.','food',2,30,1400,'Poore & Nemecek 2018 (Science), mixed-diet meal vs. plant-based','photo','Your plate','{}',24),
  ('meat-free-day','A whole meat-free day','Breakfast, lunch and dinner — no meat or fish.','food',3,60,3600,'Poore & Nemecek 2018 (Science)','checkbox','Self-declared','{}',24),
  ('seasonal-local','Buy one seasonal, local item','Something grown within 100 km.','food',2,30,400,'DEFRA food miles review','receipt','Receipt showing the item','{}',72),
  ('zero-food-waste','Waste no food today','Plan, use leftovers, freeze what you can''t eat.','food',3,60,1000,'WRAP: average household food waste per day','checkbox','Self-declared','{}',24),
  ('cook-batch','Batch-cook and store three portions','One oven or hob session, three meals.','food',3,60,700,'Cooking energy per portion, batch vs. single','photo','Your stored portions','{}',72),
  -- nature
  ('plant-something','Plant something living','Seed, cutting, sapling — any plant in soil.','nature',3,60,800,'Average first-year sequestration of a young plant; illustrative','photo','You and the plant','{}',72),
  ('bug-hotel','Build a bee or bug hotel','Hollow stems, drilled wood, a sheltered spot.','nature',4,120,200,'Habitat creation; biodiversity rather than carbon','photo','The finished hotel','{}',720),
  ('nature-sit','Sit in nature for 15 minutes, phone away','Notice five species — plant, bird or insect.','nature',2,30,0,'Wellbeing and observation; no carbon claim','timer','15-minute timer, server-verified','{"min_seconds":900}',24),
  ('water-wildlife','Put out water for birds and insects','A shallow dish with a landing stone.','nature',1,10,0,'Biodiversity support; no carbon claim','photo','The water dish','{}',72),
  ('log-a-species','Identify and log one wild species','Use any field guide or app.','nature',2,30,0,'Citizen science contribution','photo','The species you found','{}',24),
  -- community
  ('litter-pick','Pick up 10 pieces of litter','Anywhere public. One photo of the haul before it goes in the right bin.','community',3,60,90,'Litter collection; mostly ecosystem, small carbon','photo','Your haul','{}',24),
  ('teach-a-fact','Teach someone one climate fact','Share something you learned on EcoSpark.','community',1,10,0,'Awareness; no carbon claim','checkbox','Self-declared','{}',24),
  ('local-cleanup','Join an organised local clean-up','Park, beach, street or river.','community',5,250,1500,'Organised clean-up average haul','geo','Check in at the site','{}',168),
  ('lend-a-tool','Lend or borrow a tool instead of buying','Drills sit idle 99% of their life.','community',3,60,5000,'Embodied carbon of a power tool avoided','photo','The borrowed or lent tool','{}',336),
  -- learning
  ('quiz-grid-basics','Quiz: how the grid stays balanced','Three questions on how renewables keep the lights on.','learning',2,30,0,'Learning task','quiz','Pass 2 of 3','{"questions":[{"q":"What keeps the grid stable when wind output suddenly drops?","options":["Batteries and fast-ramping reserves","Turning off every solar panel","Setting electricity prices to zero"]},{"q":"On a sunny grid, which hour usually has the cleanest power?","options":["Midnight","Midday","6 pm"]},{"q":"What does demand response mean?","options":["Building more coal plants","Shifting use to when supply is plentiful","Exporting all power abroad"]}]}',72),
  ('quiz-food-footprint','Quiz: the footprint on your plate','Three questions on where food emissions really come from.','learning',2,30,0,'Learning task','quiz','Pass 2 of 3','{"questions":[{"q":"Which usually matters more for a food''s footprint?","options":["How far it travelled","What it is and how it was produced","Its packaging colour"]},{"q":"Roughly how much of global emissions come from food systems?","options":["About 2%","About 25–30%","About 70%"]},{"q":"Which protein typically has the lowest footprint?","options":["Beef","Lentils","Lamb"]}]}',72)
on conflict (slug) do nothing;

insert into public.task_quiz_keys (template_id, answers, pass_count)
select id, k.answers, 2 from public.task_templates t
join (values ('quiz-grid-basics', array[0,1,1]::smallint[]), ('quiz-food-footprint', array[1,1,1]::smallint[])) as k(slug, answers)
  on k.slug = t.slug
on conflict (template_id) do nothing;

-- ── Learn (§12) ─────────────────────────────────────────────────────────
-- Courses, lessons, quizzes, answer keys, Learn rewards and course-gated
-- task templates are generated from lib/learn into the migration
-- 20261202001650_learn_content.sql (npm run learn:seed), so they ship with
-- the schema and can never drift from the app's catalogue.

-- ── Arena (§20) ─────────────────────────────────────────────────────────
insert into public.casino_games (slug, name, house_edge, config, sort_order) values
  ('dice','Dice',0.03,'{"min_target":1.00,"max_target":98.00}',1),
  ('limbo','Limbo',0.03,'{"max_multiplier":1000000}',2),
  ('crash','Crash',0.03,'{"cycle_seconds":10}',3),
  ('mines','Mines',0.03,'{"grid":25,"min_mines":1,"max_mines":24}',4),
  ('plinko','Plinko',0.03,'{"rows":[8,12,16],"risks":["low","medium","high"]}',5),
  ('keno','Keno',0.03,'{"pool":40,"drawn":10,"max_picks":10}',6),
  ('hilo','Hi-Lo',0.03,'{"decks":1,"tie":"push"}',7),
  ('tower','Tower',0.03,'{"rows":8,"presets":["easy","medium","hard","expert"]}',8),
  ('wheel','Wheel',0.03,'{"segments":[10,20,50],"risks":["low","medium","high"]}',9),
  -- Blackjack under these rules carries ~0.46% edge against basic strategy;
  -- kept as a capped-bet loss-leader per the spec's recommendation (§20.2).
  ('blackjack','Blackjack',0.0046,'{"decks":6,"dealer_stands_soft_17":true,"blackjack_pays":1.5,"max_split_hands":3}',10)
on conflict (slug) do nothing;
update public.casino_games set max_bet = 500 where slug = 'blackjack';

insert into public.markets (symbol, name, description, price, prev_price, volatility, oracle_config) values
  ('RENEW','Renewable Capacity Index','Tracks global renewable build-out; drifts up as the community completes energy tasks.',100,100,0.018,'{"kappa":0.08,"mu":100,"sigma":0.18,"jump_prob":0.002,"jump_scale":0.04,"signal":"energy"}'),
  ('CARBON','Carbon Price Index','A synthetic carbon price with fat-tailed policy shocks.',85,85,0.024,'{"kappa":0.05,"mu":85,"sigma":0.24,"jump_prob":0.003,"jump_scale":0.06,"signal":"transport"}'),
  ('BIODIV','Biodiversity Index','Responds to the community''s nature tasks.',50,50,0.015,'{"kappa":0.1,"mu":50,"sigma":0.15,"jump_prob":0.0015,"jump_scale":0.03,"signal":"nature"}')
on conflict (symbol) do nothing;

insert into public.prediction_markets (question, description, category, outcomes, closes_at, resolves_at, resolution_source)
select 'Will the EcoSpark community log 50,000 nature actions during World Soil Day week?',
       'Resolves YES if the World Soil Day event progress reaches its target before it ends.',
       'community', '[{"key":"yes","label":"Yes"},{"key":"no","label":"No"}]',
       timestamptz '2026-12-07 23:59:59+00', timestamptz '2026-12-08 12:00:00+00',
       'world_events.progress for slug world-soil-day-2026 at ends_at'
where not exists (select 1 from public.prediction_markets where question like 'Will the EcoSpark community log 50,000 nature actions%');

insert into public.world_events (slug, name, description, kind, category, target, unit, starts_at, ends_at, rewards, globe_marker) values
  ('world-soil-day-2026','World Soil Day: 50,000 roots','Plant, compost or mulch — every nature task this week counts toward the global target. Hit it early for a bonus.',
   'collective','nature',50000,'actions', timestamptz '2026-12-01 00:00:00+00', timestamptz '2026-12-07 23:59:59+00',
   '{"participant":500,"early_bonus":250}', '{"lat":-1.29,"lon":36.82,"label":"Nairobi — UNEP"}')
on conflict (slug) do nothing;

-- ── Cosmetics (§14) — original designs, rendered by the client from `data`
insert into public.reward_items (slug, name, description, type, rarity, price, data, supply, requires_tier) values
  ('frame-moss-ring','Moss Ring','A slow living ring of moss light.','frame','common',500,'{"style":"ring","colors":["#3f7d5c","#7fe0a8"],"speed":0.35}',null,0),
  ('frame-tidewire','Tidewire','Twin currents racing around your avatar.','frame','uncommon',1500,'{"style":"wave","colors":["#1fa9c9","#8af0ff"],"speed":0.8}',null,0),
  ('frame-solar-bloom','Solar Bloom','Petals of light that open on hover.','frame','rare',4000,'{"style":"petals","colors":["#ffb547","#ff7a45"],"speed":0.5}',null,3),
  ('frame-aurora-veil','Aurora Veil','A drifting curtain of polar light.','frame','epic',10000,'{"style":"aurora","colors":["#46f0a0","#4fb6ff","#b27dff"],"speed":0.3}',null,4),
  ('frame-heartwood-crown','Heartwood Crown','Golden vines that grow and bloom.','frame','legendary',25000,'{"style":"vines","colors":["#ffcb5c","#7a4a1f"],"speed":0.25}',null,4),
  ('frame-supernova','Supernova','A star collapsing and reigniting, forever.','frame','mythic',50000,'{"style":"nova","colors":["#ffffff","#ff4f8b","#7cf7ff"],"speed":0.6}',100,5),
  ('banner-kelp-forest','Kelp Forest','Parallax kelp swaying in green-blue light.','banner','uncommon',1500,'{"scene":"kelp","layers":4}',null,0),
  ('banner-night-canopy','Night Canopy','Fireflies over a moonlit canopy.','banner','rare',4000,'{"scene":"canopy","layers":5}',null,3),
  ('banner-glacier-dawn','Glacier Dawn','First light on blue ice.','banner','epic',10000,'{"scene":"glacier","layers":5}',null,4),
  ('nameplate-ember-script','Ember Script','Your name, smouldering.','nameplate','rare',4000,'{"effect":"ember","colors":["#ff8a4c","#ffd36b"]}',null,3),
  ('nameplate-prism','Prism Shimmer','A light sweep through a prism.','nameplate','epic',10000,'{"effect":"prism"}',null,4),
  ('title-root-whisperer','Root Whisperer','A title for the patient.','title','common',500,'{"text":"Root Whisperer"}',null,0),
  ('title-tide-turner','Tide Turner','For the ones who shift things.','title','uncommon',1500,'{"text":"Tide Turner"}',null,0),
  ('title-carbon-cutter','Carbon Cutter','Earned in kilograms.','title','rare',4000,'{"text":"Carbon Cutter"}',null,3),
  ('theme-tidal','Tidal','A deep-ocean palette.','theme','rare',4000,'{"theme":"tidal"}',null,0),
  ('theme-ember','Ember','Warm coals and dusk.','theme','rare',4000,'{"theme":"ember"}',null,0),
  ('theme-monochrome','Monochrome','Silver on black.','theme','uncommon',1500,'{"theme":"mono"}',null,0),
  ('theme-biolum','Bioluminescence','Abyssal glow.','theme','epic',10000,'{"theme":"biolum"}',null,4),
  ('globe-topographic','Topographic','Your globe as contour lines.','globe_skin','rare',4000,'{"skin":"topo"}',null,3),
  ('globe-night-lights','Night Lights','The planet after dark, everywhere.','globe_skin','epic',10000,'{"skin":"night"}',null,4),
  ('globe-cartographer','Cartographer','Hand-inked parchment seas.','globe_skin','legendary',25000,'{"skin":"parchment"}',null,4),
  ('emote-sprout-pop','Seed Pop','A seed bursts into a leaf.','emote','common',500,'{"anim":"seed-pop"}',null,0),
  ('emote-wave','Ripple','A ripple of light.','emote','common',500,'{"anim":"ripple"}',null,0),
  ('box-bronze','Bronze Case','Commons and uncommons, with a rare chance.','loot_box','uncommon',750,'{"tint":"#c58a52"}',null,0),
  ('box-silver','Silver Case','Uncommon to legendary.','loot_box','rare',2500,'{"tint":"#c9d3dc"}',null,1),
  ('box-gold','Gold Case','Rare to mythic.','loot_box','epic',7500,'{"tint":"#ffcb5c"}',null,2)
on conflict (slug) do nothing;

-- Loot tables with expected value ≈ 85% of price (§14.2):
--   Bronze 750 : 0.905×500 + 0.075×1,500 + 0.020×4,000              =   645 → 86.0%
--   Silver 2,500: 0.850×1,500 + 0.120×4,000 + 0.027×10,000 + 0.003×25,000 = 2,100 → 84.0%
--   Gold 7,500 : 0.760×4,000 + 0.195×10,000 + 0.037×25,000 + 0.008×50,000 = 6,315 → 84.2%
-- Weights within a rarity are split evenly across that rarity's items.
insert into public.loot_box_tables (box_item_id, entries)
select (select id from public.reward_items where slug = 'box-bronze'), jsonb_build_array(
  jsonb_build_object('item_id', (select id from public.reward_items where slug = 'frame-moss-ring'),     'weight', 302, 'rarity', 'common'),
  jsonb_build_object('item_id', (select id from public.reward_items where slug = 'title-root-whisperer'),'weight', 302, 'rarity', 'common'),
  jsonb_build_object('item_id', (select id from public.reward_items where slug = 'emote-sprout-pop'),    'weight', 301, 'rarity', 'common'),
  jsonb_build_object('item_id', (select id from public.reward_items where slug = 'frame-tidewire'),      'weight', 75,  'rarity', 'uncommon'),
  jsonb_build_object('item_id', (select id from public.reward_items where slug = 'title-carbon-cutter'), 'weight', 20,  'rarity', 'rare'))
on conflict (box_item_id) do nothing;

insert into public.loot_box_tables (box_item_id, entries)
select (select id from public.reward_items where slug = 'box-silver'), jsonb_build_array(
  jsonb_build_object('item_id', (select id from public.reward_items where slug = 'frame-tidewire'),         'weight', 425, 'rarity', 'uncommon'),
  jsonb_build_object('item_id', (select id from public.reward_items where slug = 'banner-kelp-forest'),     'weight', 425, 'rarity', 'uncommon'),
  jsonb_build_object('item_id', (select id from public.reward_items where slug = 'nameplate-ember-script'), 'weight', 120, 'rarity', 'rare'),
  jsonb_build_object('item_id', (select id from public.reward_items where slug = 'frame-aurora-veil'),      'weight', 27,  'rarity', 'epic'),
  jsonb_build_object('item_id', (select id from public.reward_items where slug = 'frame-heartwood-crown'),  'weight', 3,   'rarity', 'legendary'))
on conflict (box_item_id) do nothing;

insert into public.loot_box_tables (box_item_id, entries)
select (select id from public.reward_items where slug = 'box-gold'), jsonb_build_array(
  jsonb_build_object('item_id', (select id from public.reward_items where slug = 'frame-solar-bloom'),     'weight', 380, 'rarity', 'rare'),
  jsonb_build_object('item_id', (select id from public.reward_items where slug = 'banner-night-canopy'),   'weight', 380, 'rarity', 'rare'),
  jsonb_build_object('item_id', (select id from public.reward_items where slug = 'globe-night-lights'),    'weight', 195, 'rarity', 'epic'),
  jsonb_build_object('item_id', (select id from public.reward_items where slug = 'globe-cartographer'),    'weight', 37,  'rarity', 'legendary'),
  jsonb_build_object('item_id', (select id from public.reward_items where slug = 'frame-supernova'),       'weight', 8,   'rarity', 'mythic'))
on conflict (box_item_id) do nothing;

-- ── Achievements (§23.6) ────────────────────────────────────────────────
insert into public.achievements (slug, name, description, category, icon, tier, criteria, points_reward, hidden) values
  ('first-root','First Root','Verify your first task.','action','seed',1,'{"tasks_verified":1}',50,false),
  ('green-thumb','Green Thumb','Verify 50 tasks.','action','leaf',2,'{"tasks_verified":50}',250,false),
  ('old-growth-hands','Old-Growth Hands','Verify 500 tasks.','action','tree',4,'{"tasks_verified":500}',1500,false),
  ('week-of-fire','Week of Fire','Reach a 7-day streak.','consistency','flame',1,'{"streak":7}',100,false),
  ('moon-cycle','Moon Cycle','Reach a 30-day streak.','consistency','moon',2,'{"streak":30}',300,false),
  ('centurion','Centurion','Reach a 100-day streak.','consistency','shield',3,'{"streak":100}',750,false),
  ('orbit','Orbit','Reach a 365-day streak.','consistency','orbit',5,'{"streak":365}',2500,false),
  ('first-lesson','First Lesson','Complete your first course.','learning','book',1,'{"courses":1}',50,false),
  ('pathfinder','Pathfinder','Complete a full learning path.','learning','compass',3,'{"paths":1}',600,false),
  ('first-friend','First Friend','Follow someone.','social','heart',1,'{"following":1}',50,false),
  ('grove-founder','Grove Founder','Found a Grove.','social','crest',3,'{"guild_founded":1}',500,false),
  ('first-roll','First Roll','Place your first Arena bet.','arena','dice',1,'{"bets":1}',50,false),
  ('collector','Collector','Own 10 cosmetics.','collection','gem',2,'{"items":10}',300,false),
  ('ton-saved','A Tonne Lighter','Avert one tonne of CO₂e.','action','globe',4,'{"co2_grams":1000000}',2000,false),
  ('night-owl','Night Owl','Verify a task between 2 and 4 am.','hidden','owl',1,'{"verified_hour_between":[2,4]}',100,true)
on conflict (slug) do nothing;
