-- ════════════════════════════════════════════════════════════════════════
-- EcoSpark v2 · 1650 · Learn content (spec §12) — GENERATED, do not edit.
--
-- Source of truth: lib/learn/catalogue.ts and lib/learn/answer-keys.ts.
-- Regenerate with: node scripts/build-learn-seed.mts
--
-- Upserts every course, lesson, end-of-course quiz and answer key by slug,
-- so re-running it after a catalogue edit updates live content in place.
-- Progress rows reference lesson ids, which are preserved on update.
-- ════════════════════════════════════════════════════════════════════════

-- Courses.
insert into public.courses (slug, path, title, summary, cover, category, level, duration_min, points_reward, order_index) values
  ('climate-foundations', 'Climate Foundations', 'Climate, Clearly', 'What the greenhouse effect is, where emissions come from, and which levers matter most, in plain language.', '{"motif":"orbits","hue":152}'::jsonb, 'learning', 'beginner', 25, 150, 1),
  ('energy-switch', 'Energy', 'The Energy Switch', 'How the grid works, why renewables got cheap, and the home changes with the biggest payoff.', '{"motif":"waves","hue":42}'::jsonb, 'energy', 'intermediate', 35, 300, 2),
  ('water-wise', 'Water', 'Water Wise', 'Where your water comes from, what it costs to treat and heat, and how to use far less without noticing.', '{"motif":"ripples","hue":195}'::jsonb, 'water', 'beginner', 20, 150, 3),
  ('waste-circularity', 'Waste & Circularity', 'Loop, Don''t Toss', 'Reduce, reuse, repair, recycle, in that order, and why the order matters.', '{"motif":"loops","hue":95}'::jsonb, 'waste', 'beginner', 25, 150, 4),
  ('food-systems', 'Food Systems', 'What''s On Your Plate', 'The surprising truth about food miles, protein footprints and waste.', '{"motif":"seeds","hue":28}'::jsonb, 'food', 'intermediate', 30, 300, 5),
  ('biodiversity-now', 'Biodiversity', 'Biodiversity Now', 'Why species loss matters as much as carbon, and what a single garden or balcony can do.', '{"motif":"leaves","hue":130}'::jsonb, 'nature', 'intermediate', 30, 300, 6),
  ('sustainable-living', 'Sustainable Living', 'Live Lighter', 'A practical tour of the everyday choices that add up, and the ones that don''t.', '{"motif":"grid","hue":170}'::jsonb, 'community', 'beginner', 20, 150, 7),
  ('green-finance', 'Green Finance', 'Money That Grows Things', 'Carbon markets, green bonds and how capital shapes the transition.', '{"motif":"bars","hue":265}'::jsonb, 'learning', 'advanced', 45, 450, 8),
  ('grid-futures', 'Energy', 'Grid Futures', 'Storage, demand response and the 24/7 clean grid: how a power system runs on weather.', '{"motif":"waves","hue":58}'::jsonb, 'energy', 'advanced', 40, 450, 9),
  ('circular-cities', 'Waste & Circularity', 'Circular Cities', 'How cities design waste out: deposit schemes, repair networks, material banks and sharing.', '{"motif":"loops","hue":110}'::jsonb, 'waste', 'advanced', 40, 450, 10),
  ('regenerative-food', 'Food Systems', 'Regenerative Food', 'Soil carbon, agroforestry and the farms that give back more than they take.', '{"motif":"seeds","hue":18}'::jsonb, 'food', 'expert', 50, 600, 11)
on conflict (slug) do update set path = excluded.path, title = excluded.title, summary = excluded.summary, cover = excluded.cover,
  category = excluded.category, level = excluded.level, duration_min = excluded.duration_min,
  points_reward = excluded.points_reward, order_index = excluded.order_index;

-- Prerequisite chains, resolved from slugs to ids.
update public.courses set prerequisites = '{}'::uuid[] where slug = 'climate-foundations';
update public.courses set prerequisites = array(select id from public.courses where slug in ('climate-foundations')) where slug = 'energy-switch';
update public.courses set prerequisites = '{}'::uuid[] where slug = 'water-wise';
update public.courses set prerequisites = '{}'::uuid[] where slug = 'waste-circularity';
update public.courses set prerequisites = '{}'::uuid[] where slug = 'food-systems';
update public.courses set prerequisites = '{}'::uuid[] where slug = 'biodiversity-now';
update public.courses set prerequisites = '{}'::uuid[] where slug = 'sustainable-living';
update public.courses set prerequisites = array(select id from public.courses where slug in ('climate-foundations')) where slug = 'green-finance';
update public.courses set prerequisites = array(select id from public.courses where slug in ('energy-switch')) where slug = 'grid-futures';
update public.courses set prerequisites = array(select id from public.courses where slug in ('waste-circularity')) where slug = 'circular-cities';
update public.courses set prerequisites = array(select id from public.courses where slug in ('food-systems')) where slug = 'regenerative-food';

-- Lessons (bodies are lightweight markdown; figures render client-side).
insert into public.lessons (course_id, order_index, title, body_mdx, media, duration_min)
select c.id, l.ord, l.title, l.body, l.media, l.dur from public.courses c
join (values
  ('climate-foundations', 1, 'The blanket around the planet', 'Greenhouse gases let sunlight in and slow heat on its way back out. Without them Earth would average about −18 °C; with them it''s a liveable 15 °C.

Since 1850, carbon dioxide has risen from about 280 to over 420 parts per million, and the planet has warmed by roughly 1.2 °C.

**Key idea:** warming tracks *cumulative* emissions. Every tonne adds to a running total that stays in the air for centuries, wherever it comes from.', '[{"figure":{"kind":"cumulative-co2"},"check":{"q":"If yearly emissions stopped rising but stayed level, would warming stop?","options":["Yes, straight away","No, the running total keeps growing, so warming continues"],"answer":1,"why":"Warming follows the cumulative total of CO₂, so level emissions still add to it every year. Only reaching net zero stops the total climbing."}}]'::jsonb, 8),
  ('climate-foundations', 2, 'Where emissions come from', 'Globally, electricity and heat make up about 34% of emissions, industry 24%, agriculture and land use 22%, transport 15% and buildings 6%.

Your own footprint is shaped most by **how you move, what you eat, and how your home is heated**. Those three usually make up three-quarters of a personal footprint.', '[{"figure":{"kind":"emissions-split"},"check":{"q":"Which sector emits the most worldwide?","options":["Aviation","Electricity and heat","Shipping"],"answer":1,"why":"Power and heat generation is the largest single source, which is why cleaning up the grid matters so much."}}]'::jsonb, 8),
  ('climate-foundations', 3, 'Levers that matter', 'Big levers:
- electrify heat and transport
- eat more plants
- waste less food
- fly less

Small but real: LEDs, cold washes, line-drying.

Action beats anxiety, and habits compound. A swap you make every week is worth far more than a grand gesture you make once.', '[]'::jsonb, 9),
  ('energy-switch', 1, 'How the grid balances', 'Supply must match demand every second. Batteries, hydro and flexible demand fill the gaps when wind and sun dip.

That''s why running the dishwasher at midday on a sunny day is a real, if small, help: it moves demand to when clean power is plentiful.', '[{"figure":{"kind":"grid-balance"},"check":{"q":"What happens if supply and demand drift apart for a few seconds?","options":["Nothing, the grid stores the difference","The frequency shifts, and reserves must respond"],"answer":1,"why":"A grid holds very little stored energy, so operators keep reserves ready to correct within seconds."}}]'::jsonb, 12),
  ('energy-switch', 2, 'Why renewables won', 'Solar module prices fell about 90% in a decade. New solar and onshore wind are now the cheapest electricity in most of the world.

The cost curve kept falling because every doubling of installed capacity cut prices by roughly a fifth. That''s a learning rate, and it''s why early adopters made it cheaper for everyone.', '[{"figure":{"kind":"cost-curve"}}]'::jsonb, 11),
  ('energy-switch', 3, 'Your home, electrified', 'Heat pumps move heat instead of making it, so they''re typically **about 3× more efficient** than a gas boiler.

Induction hobs, heat-pump dryers and smart thermostats follow the same idea: move or control heat rather than burn fuel for it.', '[{"figure":{"kind":"heat-pump"},"check":{"q":"Why can a heat pump deliver more heat than the electricity it uses?","options":["It burns the electricity hotter","It moves existing heat from outside instead of making it"],"answer":1,"why":"Moving heat takes far less energy than generating it, which is where the 3× comes from."}}]'::jsonb, 12),
  ('water-wise', 1, 'The hidden energy in water', 'Treating, pumping and heating water uses energy. Hot water is often a home''s **second-biggest energy use**, after space heating.

A ten-minute shower can use as much energy as running a fridge for two days.', '[{"figure":{"kind":"shower-calculator"}}]'::jsonb, 10),
  ('water-wise', 2, 'Easy wins', 'Shorter showers, full loads, fixed leaks. A dripping tap can waste **5,000 litres a year**.

Cold washes are the quiet hero: most of a washing machine''s energy goes into heating the water.', '[{"check":{"q":"Where does most of a washing machine''s energy go?","options":["Spinning the drum","Heating the water"],"answer":1,"why":"Heating water dominates. Washing at 30 °C instead of 60 °C cuts a cycle''s energy by more than half."}}]'::jsonb, 10),
  ('waste-circularity', 1, 'The waste hierarchy', 'Reduce first, then reuse, repair and recycle, with landfill last. Recycling is the **fourth-best** option, not the first.

Each step down the ladder keeps less of the energy and material that went into making the thing.', '[{"figure":{"kind":"waste-ladder"},"check":{"q":"You have a working jacket you no longer wear. What''s the best option?","options":["Recycle the fabric","Give it to someone who''ll wear it"],"answer":1,"why":"Reuse keeps the whole jacket, and all the energy that made it, in use. Recycling breaks it down and loses most of that."}}]'::jsonb, 12),
  ('waste-circularity', 2, 'Repair culture', 'Extending a phone''s life by one year saves more than recycling it ever could. About 80% of its lifetime footprint comes from making it.

Repair cafés, spare parts and a small screwdriver set go a long way.', '[]'::jsonb, 13),
  ('food-systems', 1, 'What matters most', 'What you eat matters far more than how far it travelled. Transport is usually **under 10%** of a food''s footprint.

A kilo of beef can be responsible for more than 60 kg of CO₂e; a kilo of lentils, under 1 kg.', '[{"figure":{"kind":"food-footprint"},"check":{"q":"Local beef or imported lentils: which usually has the lower footprint?","options":["Local beef","Imported lentils"],"answer":1,"why":"Production dwarfs transport. Even shipped across the world, lentils come out far ahead."}}]'::jsonb, 15),
  ('food-systems', 2, 'Waste less, eat well', 'About a third of food is wasted. Planning, storing well and loving leftovers are climate action.

Wasted food also wastes the water, land and energy that grew it.', '[]'::jsonb, 15),
  ('biodiversity-now', 1, 'Why species matter', 'Pollinators, soil life and predators hold ecosystems, and our food, together. About three-quarters of leading food crops rely at least partly on pollinators.', '[{"figure":{"kind":"pollinator-plate"}}]'::jsonb, 15),
  ('biodiversity-now', 2, 'A garden as habitat', 'Native plants, water and messy corners turn a small space into a refuge. A balcony with three native flowering plants can feed bees all season.

Leave the leaves: fallen leaves shelter the insects birds feed their young.', '[{"check":{"q":"Which helps wildlife most in a small garden?","options":["A neat lawn and paving","Native plants, water and a wild corner"],"answer":1,"why":"Native plants feed local insects, water draws everything in, and wild corners give shelter."}}]'::jsonb, 15),
  ('sustainable-living', 1, 'The big three', 'Transport, home energy and food make up most personal footprints. Start there, and the rest follows.', '[{"figure":{"kind":"big-three"}}]'::jsonb, 10),
  ('sustainable-living', 2, 'Beware the small stuff', 'Plastic straws matter for oceans, not much for carbon. Know which battle you''re fighting, and pick the swap that fits the goal.', '[{"check":{"q":"You want to cut your carbon footprint fastest. Which swap first?","options":["Switch to a bamboo toothbrush","Swap your weekly car commute for the train"],"answer":1,"why":"Transport is one of the big three; a toothbrush is a rounding error for carbon, though it still helps cut plastic."}}]'::jsonb, 10),
  ('green-finance', 1, 'Carbon markets', 'Cap-and-trade sets a ceiling on total emissions and lets the price find the cheapest cuts. Firms that can cut cheaply sell permits to those that can''t.

The cap tightens each year, so the total falls no matter who does the cutting.', '[{"figure":{"kind":"cap-and-trade"},"check":{"q":"In cap-and-trade, what guarantees emissions fall?","options":["The permit price","The cap tightening over time"],"answer":1,"why":"The price decides who cuts; the shrinking cap decides how much is cut in total."}}]'::jsonb, 15),
  ('green-finance', 2, 'Green bonds', 'Green bonds are debt earmarked for climate projects. Look for third-party verification and clear reporting on what the money actually built, and be wary of vague goals with no numbers.', '[]'::jsonb, 15),
  ('green-finance', 3, 'Your money''s footprint', 'Pensions and savings are invested somewhere. Where matters: moving a pension to a low-carbon fund can outweigh years of personal swaps.

Compounding works for impact too. Money invested early in clean infrastructure keeps working for decades.', '[{"figure":{"kind":"compound-growth"}}]'::jsonb, 15),
  ('grid-futures', 1, 'Storage at every timescale', 'Batteries cover minutes to hours, pumped hydro covers hours to days, and long-duration storage such as hydrogen or thermal stores covers seasons.

The clean grid isn''t one technology; it''s a portfolio matched to timescales.', '[{"check":{"q":"Which storage suits covering a calm, dark week in winter?","options":["Phone-sized batteries","Long-duration storage and interconnection"],"answer":1,"why":"Short batteries shine for hours; seasonal gaps need long-duration storage and links to other regions."}}]'::jsonb, 13),
  ('grid-futures', 2, 'Demand that listens', 'Smart chargers, heat pumps with thermal mass and flexible industry can shift demand to match supply. Moving demand by a few hours is often cheaper than building new supply.', '[{"figure":{"kind":"grid-balance"}}]'::jsonb, 13),
  ('grid-futures', 3, 'Counting clean hours', 'Annual renewable matching can hide fossil power at night. Hourly, 24/7 matching tracks whether every hour is clean, and rewards storage and flexibility honestly.', '[]'::jsonb, 14),
  ('circular-cities', 1, 'Designing waste out', 'Most of a product''s environmental impact is locked in at the design stage. Modular parts, standard screws and recyclable single materials make every later step possible.', '[]'::jsonb, 13),
  ('circular-cities', 2, 'Deposits and take-back', 'Deposit-return schemes routinely reach collection rates above 90% for bottles and cans, because a small refund turns waste into value.

Take-back programmes do the same for electronics and textiles.', '[{"check":{"q":"Why do deposit-return schemes collect so much?","options":["Fines for littering","A small refund turns waste into value"],"answer":1,"why":"A refund gives every bottle a price, so people, shops and collectors all have a reason to bring it back."}}]'::jsonb, 13),
  ('circular-cities', 3, 'The sharing city', 'Tool libraries, repair cafés and shared mobility mean fewer things sit idle. A drill is used for about 13 minutes in its whole life; sharing it serves a street.', '[]'::jsonb, 14),
  ('regenerative-food', 1, 'Living soil', 'Healthy soil holds water, feeds crops and stores carbon. Cover crops, less tillage and diverse rotations keep it covered, alive and rooted year-round.', '[{"check":{"q":"What does a cover crop do between harvests?","options":["Nothing useful","Protects soil, feeds soil life and can store carbon"],"answer":1,"why":"Bare soil erodes and loses carbon; living roots hold it together and feed the microbes that build it."}}]'::jsonb, 16),
  ('regenerative-food', 2, 'Trees on farms', 'Agroforestry mixes trees with crops or grazing. The trees shade animals, break wind, hold soil and store carbon, while still producing fruit, nuts or timber.', '[]'::jsonb, 17),
  ('regenerative-food', 3, 'Measuring what matters', 'Soil carbon is real but hard to measure and can be lost again. Good schemes sample soil over years, pay for practices and outcomes, and stay honest about permanence.', '[]'::jsonb, 17)
) as l(slug, ord, title, body, media, dur) on l.slug = c.slug
on conflict (course_id, order_index) do update set title = excluded.title, body_mdx = excluded.body_mdx,
  media = excluded.media, duration_min = excluded.duration_min;

-- Lessons dropped from the catalogue disappear from live content too.
delete from public.lessons l using public.courses c where c.id = l.course_id and (c.slug, l.order_index) not in (
  ('climate-foundations', 1),
  ('climate-foundations', 2),
  ('climate-foundations', 3),
  ('energy-switch', 1),
  ('energy-switch', 2),
  ('energy-switch', 3),
  ('water-wise', 1),
  ('water-wise', 2),
  ('waste-circularity', 1),
  ('waste-circularity', 2),
  ('food-systems', 1),
  ('food-systems', 2),
  ('biodiversity-now', 1),
  ('biodiversity-now', 2),
  ('sustainable-living', 1),
  ('sustainable-living', 2),
  ('green-finance', 1),
  ('green-finance', 2),
  ('green-finance', 3),
  ('grid-futures', 1),
  ('grid-futures', 2),
  ('grid-futures', 3),
  ('circular-cities', 1),
  ('circular-cities', 2),
  ('circular-cities', 3),
  ('regenerative-food', 1),
  ('regenerative-food', 2),
  ('regenerative-food', 3)
);

-- One end-of-course quiz per course (questions public, answers private).
insert into public.quizzes (course_id, questions, pass_pct) select id, '[{"q":"Warming tracks…","options":["Annual emissions only","Cumulative emissions","Population"]},{"q":"Which sector emits the most worldwide?","options":["Electricity and heat","Aviation","Shipping"]},{"q":"Which of these is a big lever?","options":["Unplugging chargers","Electrifying heat and transport","Paper straws"]},{"q":"Roughly how much has the planet warmed since 1850?","options":["About 0.2 °C","About 1.2 °C","About 4 °C"]},{"q":"Which three areas shape most personal footprints?","options":["Travel, food and home heating","Phones, laundry and lighting","Packaging, paper and plastic"]}]'::jsonb, 70 from public.courses where slug = 'climate-foundations'
  and not exists (select 1 from public.quizzes z where z.course_id = public.courses.id);
update public.quizzes z set questions = '[{"q":"Warming tracks…","options":["Annual emissions only","Cumulative emissions","Population"]},{"q":"Which sector emits the most worldwide?","options":["Electricity and heat","Aviation","Shipping"]},{"q":"Which of these is a big lever?","options":["Unplugging chargers","Electrifying heat and transport","Paper straws"]},{"q":"Roughly how much has the planet warmed since 1850?","options":["About 0.2 °C","About 1.2 °C","About 4 °C"]},{"q":"Which three areas shape most personal footprints?","options":["Travel, food and home heating","Phones, laundry and lighting","Packaging, paper and plastic"]}]'::jsonb, pass_pct = 70 from public.courses c where c.id = z.course_id and c.slug = 'climate-foundations';
insert into public.quizzes (course_id, questions, pass_pct) select id, '[{"q":"Grid supply and demand must match…","options":["Daily","Every second","Monthly"]},{"q":"In a decade, solar module prices fell by about…","options":["10%","50%","90%"]},{"q":"How efficient is a heat pump compared with a gas boiler?","options":["About the same","About 3×","About half"]},{"q":"What fills the gap when wind and sun dip?","options":["Batteries, hydro and flexible demand","Nothing, the lights go out","Turning off every solar panel"]},{"q":"Why did renewable costs keep falling?","options":["Each doubling of capacity cut prices by about a fifth","Governments fixed the price","Sunlight became stronger"]}]'::jsonb, 70 from public.courses where slug = 'energy-switch'
  and not exists (select 1 from public.quizzes z where z.course_id = public.courses.id);
update public.quizzes z set questions = '[{"q":"Grid supply and demand must match…","options":["Daily","Every second","Monthly"]},{"q":"In a decade, solar module prices fell by about…","options":["10%","50%","90%"]},{"q":"How efficient is a heat pump compared with a gas boiler?","options":["About the same","About 3×","About half"]},{"q":"What fills the gap when wind and sun dip?","options":["Batteries, hydro and flexible demand","Nothing, the lights go out","Turning off every solar panel"]},{"q":"Why did renewable costs keep falling?","options":["Each doubling of capacity cut prices by about a fifth","Governments fixed the price","Sunlight became stronger"]}]'::jsonb, pass_pct = 70 from public.courses c where c.id = z.course_id and c.slug = 'energy-switch';
insert into public.quizzes (course_id, questions, pass_pct) select id, '[{"q":"Hot water is often a home''s…","options":["Smallest energy use","Second-biggest energy use","Zero energy use"]},{"q":"How much can a dripping tap waste in a year?","options":["50 litres","5,000 litres","5 litres"]},{"q":"Which is the best easy win?","options":["Shorter showers","Bottled water","Hotter washes"]},{"q":"Where does most of a washing machine''s energy go?","options":["The display","Spinning the drum","Heating the water"]},{"q":"Why does saving water also save energy?","options":["Water is treated, pumped and often heated","It doesn''t","Taps run on electricity"]}]'::jsonb, 70 from public.courses where slug = 'water-wise'
  and not exists (select 1 from public.quizzes z where z.course_id = public.courses.id);
update public.quizzes z set questions = '[{"q":"Hot water is often a home''s…","options":["Smallest energy use","Second-biggest energy use","Zero energy use"]},{"q":"How much can a dripping tap waste in a year?","options":["50 litres","5,000 litres","5 litres"]},{"q":"Which is the best easy win?","options":["Shorter showers","Bottled water","Hotter washes"]},{"q":"Where does most of a washing machine''s energy go?","options":["The display","Spinning the drum","Heating the water"]},{"q":"Why does saving water also save energy?","options":["Water is treated, pumped and often heated","It doesn''t","Taps run on electricity"]}]'::jsonb, pass_pct = 70 from public.courses c where c.id = z.course_id and c.slug = 'water-wise';
insert into public.quizzes (course_id, questions, pass_pct) select id, '[{"q":"What''s at the top of the waste hierarchy?","options":["Recycle","Reduce","Landfill"]},{"q":"Where does recycling rank?","options":["First","Fourth","Last"]},{"q":"What''s best for a working phone?","options":["Recycle it","Keep using it longer","Bin it"]},{"q":"Most of a phone''s lifetime footprint comes from…","options":["Making it","Charging it","Shipping it to you"]},{"q":"Which comes straight after reduce?","options":["Landfill","Incinerate","Reuse"]}]'::jsonb, 70 from public.courses where slug = 'waste-circularity'
  and not exists (select 1 from public.quizzes z where z.course_id = public.courses.id);
update public.quizzes z set questions = '[{"q":"What''s at the top of the waste hierarchy?","options":["Recycle","Reduce","Landfill"]},{"q":"Where does recycling rank?","options":["First","Fourth","Last"]},{"q":"What''s best for a working phone?","options":["Recycle it","Keep using it longer","Bin it"]},{"q":"Most of a phone''s lifetime footprint comes from…","options":["Making it","Charging it","Shipping it to you"]},{"q":"Which comes straight after reduce?","options":["Landfill","Incinerate","Reuse"]}]'::jsonb, pass_pct = 70 from public.courses c where c.id = z.course_id and c.slug = 'waste-circularity';
insert into public.quizzes (course_id, questions, pass_pct) select id, '[{"q":"Food transport is usually what share of the footprint?","options":["Under 10%","About 50%","Over 80%"]},{"q":"About how much food is wasted?","options":["About a third","About 1%","About 90%"]},{"q":"Which protein usually has the lowest footprint?","options":["Beef","Lentils","Lamb"]},{"q":"What matters most for a food''s footprint?","options":["What it is and how it was produced","How far it travelled","Its packaging colour"]},{"q":"Wasted food also wastes…","options":["Nothing else","The water, land and energy that grew it","Only the money you spent"]}]'::jsonb, 70 from public.courses where slug = 'food-systems'
  and not exists (select 1 from public.quizzes z where z.course_id = public.courses.id);
update public.quizzes z set questions = '[{"q":"Food transport is usually what share of the footprint?","options":["Under 10%","About 50%","Over 80%"]},{"q":"About how much food is wasted?","options":["About a third","About 1%","About 90%"]},{"q":"Which protein usually has the lowest footprint?","options":["Beef","Lentils","Lamb"]},{"q":"What matters most for a food''s footprint?","options":["What it is and how it was produced","How far it travelled","Its packaging colour"]},{"q":"Wasted food also wastes…","options":["Nothing else","The water, land and energy that grew it","Only the money you spent"]}]'::jsonb, pass_pct = 70 from public.courses c where c.id = z.course_id and c.slug = 'food-systems';
insert into public.quizzes (course_id, questions, pass_pct) select id, '[{"q":"Pollinators matter because…","options":["They look nice","Much of our food depends on them","They only eat pests"]},{"q":"What makes the best garden habitat?","options":["A paved yard","Native plants, water and wild corners","Plastic grass"]},{"q":"How does biodiversity loss compare with carbon?","options":["It doesn''t matter","It matters less","It matters as much"]},{"q":"Why leave fallen leaves in a corner?","options":["They shelter insects that birds feed their young","They keep cats away","They have no use"]},{"q":"What share of leading food crops rely partly on pollinators?","options":["About 5%","About three-quarters","All of them"]}]'::jsonb, 70 from public.courses where slug = 'biodiversity-now'
  and not exists (select 1 from public.quizzes z where z.course_id = public.courses.id);
update public.quizzes z set questions = '[{"q":"Pollinators matter because…","options":["They look nice","Much of our food depends on them","They only eat pests"]},{"q":"What makes the best garden habitat?","options":["A paved yard","Native plants, water and wild corners","Plastic grass"]},{"q":"How does biodiversity loss compare with carbon?","options":["It doesn''t matter","It matters less","It matters as much"]},{"q":"Why leave fallen leaves in a corner?","options":["They shelter insects that birds feed their young","They keep cats away","They have no use"]},{"q":"What share of leading food crops rely partly on pollinators?","options":["About 5%","About three-quarters","All of them"]}]'::jsonb, pass_pct = 70 from public.courses c where c.id = z.course_id and c.slug = 'biodiversity-now';
insert into public.quizzes (course_id, questions, pass_pct) select id, '[{"q":"What are the big three footprints?","options":["Transport, home energy and food","Straws, bags and cups","Phones, books and pens"]},{"q":"Plastic straws matter most for…","options":["Carbon","Oceans","Air quality"]},{"q":"Where should you start?","options":["The big three","The smallest item","Nowhere"]},{"q":"Which swap cuts carbon the most?","options":["A bamboo toothbrush","A train instead of a weekly car commute","Paper bags"]},{"q":"Why focus on habits you repeat?","options":["They compound week after week","They''re more fun","They cost nothing"]}]'::jsonb, 70 from public.courses where slug = 'sustainable-living'
  and not exists (select 1 from public.quizzes z where z.course_id = public.courses.id);
update public.quizzes z set questions = '[{"q":"What are the big three footprints?","options":["Transport, home energy and food","Straws, bags and cups","Phones, books and pens"]},{"q":"Plastic straws matter most for…","options":["Carbon","Oceans","Air quality"]},{"q":"Where should you start?","options":["The big three","The smallest item","Nowhere"]},{"q":"Which swap cuts carbon the most?","options":["A bamboo toothbrush","A train instead of a weekly car commute","Paper bags"]},{"q":"Why focus on habits you repeat?","options":["They compound week after week","They''re more fun","They cost nothing"]}]'::jsonb, pass_pct = 70 from public.courses c where c.id = z.course_id and c.slug = 'sustainable-living';
insert into public.quizzes (course_id, questions, pass_pct) select id, '[{"q":"Cap-and-trade sets…","options":["A price floor only","A ceiling, and lets the price find the cheapest cuts","No limit"]},{"q":"Green bonds are…","options":["Shares","Debt earmarked for climate projects","Grants"]},{"q":"Your pension is…","options":["Always green","Not invested","Invested somewhere, and where matters"]},{"q":"What should you look for in a green bond?","options":["Third-party verification and clear reporting","A leafy logo","The highest interest rate"]},{"q":"In cap-and-trade, emissions fall because…","options":["The cap tightens over time","Permits are free","Prices always rise"]}]'::jsonb, 70 from public.courses where slug = 'green-finance'
  and not exists (select 1 from public.quizzes z where z.course_id = public.courses.id);
update public.quizzes z set questions = '[{"q":"Cap-and-trade sets…","options":["A price floor only","A ceiling, and lets the price find the cheapest cuts","No limit"]},{"q":"Green bonds are…","options":["Shares","Debt earmarked for climate projects","Grants"]},{"q":"Your pension is…","options":["Always green","Not invested","Invested somewhere, and where matters"]},{"q":"What should you look for in a green bond?","options":["Third-party verification and clear reporting","A leafy logo","The highest interest rate"]},{"q":"In cap-and-trade, emissions fall because…","options":["The cap tightens over time","Permits are free","Prices always rise"]}]'::jsonb, pass_pct = 70 from public.courses c where c.id = z.course_id and c.slug = 'green-finance';
insert into public.quizzes (course_id, questions, pass_pct) select id, '[{"q":"Which storage covers minutes to hours best?","options":["Seasonal hydrogen","Batteries","Coal stockpiles"]},{"q":"Demand response means…","options":["Building more coal plants","Exporting all power abroad","Shifting use to when supply is plentiful"]},{"q":"Why can annual renewable matching mislead?","options":["It hides fossil power in hours with no clean supply","It counts too much solar","It ignores wind"]},{"q":"What does 24/7 matching reward?","options":["Night-time coal","Storage and flexibility","Higher bills"]},{"q":"A clean grid is best described as…","options":["One perfect technology","A portfolio matched to timescales","Solar panels only"]}]'::jsonb, 70 from public.courses where slug = 'grid-futures'
  and not exists (select 1 from public.quizzes z where z.course_id = public.courses.id);
update public.quizzes z set questions = '[{"q":"Which storage covers minutes to hours best?","options":["Seasonal hydrogen","Batteries","Coal stockpiles"]},{"q":"Demand response means…","options":["Building more coal plants","Exporting all power abroad","Shifting use to when supply is plentiful"]},{"q":"Why can annual renewable matching mislead?","options":["It hides fossil power in hours with no clean supply","It counts too much solar","It ignores wind"]},{"q":"What does 24/7 matching reward?","options":["Night-time coal","Storage and flexibility","Higher bills"]},{"q":"A clean grid is best described as…","options":["One perfect technology","A portfolio matched to timescales","Solar panels only"]}]'::jsonb, pass_pct = 70 from public.courses c where c.id = z.course_id and c.slug = 'grid-futures';
insert into public.quizzes (course_id, questions, pass_pct) select id, '[{"q":"Where is most of a product''s impact locked in?","options":["At disposal","At design","In the shop"]},{"q":"Deposit-return schemes often collect…","options":["Under 20%","Exactly half","Over 90%"]},{"q":"Which design choice helps repair?","options":["Glued-shut cases","Modular parts and standard screws","Mixed fused materials"]},{"q":"A tool library works because…","options":["Most tools sit idle almost all the time","Tools are expensive to recycle","It replaces shops"]},{"q":"Take-back programmes do what?","options":["Charge extra fees","Return products to makers for reuse or recycling","Ban products"]}]'::jsonb, 70 from public.courses where slug = 'circular-cities'
  and not exists (select 1 from public.quizzes z where z.course_id = public.courses.id);
update public.quizzes z set questions = '[{"q":"Where is most of a product''s impact locked in?","options":["At disposal","At design","In the shop"]},{"q":"Deposit-return schemes often collect…","options":["Under 20%","Exactly half","Over 90%"]},{"q":"Which design choice helps repair?","options":["Glued-shut cases","Modular parts and standard screws","Mixed fused materials"]},{"q":"A tool library works because…","options":["Most tools sit idle almost all the time","Tools are expensive to recycle","It replaces shops"]},{"q":"Take-back programmes do what?","options":["Charge extra fees","Return products to makers for reuse or recycling","Ban products"]}]'::jsonb, pass_pct = 70 from public.courses c where c.id = z.course_id and c.slug = 'circular-cities';
insert into public.quizzes (course_id, questions, pass_pct) select id, '[{"q":"Which practice keeps soil covered between harvests?","options":["Deep ploughing","Cover crops","Burning stubble"]},{"q":"Agroforestry means…","options":["Clearing forest for farms","Indoor farming","Mixing trees with crops or grazing"]},{"q":"Why is soil carbon tricky to credit?","options":["It''s hard to measure and can be lost again","It''s invisible to science","It never changes"]},{"q":"Less tillage helps soil by…","options":["Making it drier","Keeping its structure and life intact","Removing roots"]},{"q":"Good soil-carbon schemes…","options":["Pay once and never check","Count every field as carbon-negative","Sample over years and stay honest about permanence"]}]'::jsonb, 70 from public.courses where slug = 'regenerative-food'
  and not exists (select 1 from public.quizzes z where z.course_id = public.courses.id);
update public.quizzes z set questions = '[{"q":"Which practice keeps soil covered between harvests?","options":["Deep ploughing","Cover crops","Burning stubble"]},{"q":"Agroforestry means…","options":["Clearing forest for farms","Indoor farming","Mixing trees with crops or grazing"]},{"q":"Why is soil carbon tricky to credit?","options":["It''s hard to measure and can be lost again","It''s invisible to science","It never changes"]},{"q":"Less tillage helps soil by…","options":["Making it drier","Keeping its structure and life intact","Removing roots"]},{"q":"Good soil-carbon schemes…","options":["Pay once and never check","Count every field as carbon-negative","Sample over years and stay honest about permanence"]}]'::jsonb, pass_pct = 70 from public.courses c where c.id = z.course_id and c.slug = 'regenerative-food';

insert into public.quiz_keys (quiz_id, answers)
select z.id, k.answers from public.quizzes z join public.courses c on c.id = z.course_id
join (values
  ('climate-foundations', array[1,0,1,1,0]::smallint[]),
  ('energy-switch', array[1,2,1,0,0]::smallint[]),
  ('water-wise', array[1,1,0,2,0]::smallint[]),
  ('waste-circularity', array[1,1,1,0,2]::smallint[]),
  ('food-systems', array[0,0,1,0,1]::smallint[]),
  ('biodiversity-now', array[1,1,2,0,1]::smallint[]),
  ('sustainable-living', array[0,1,0,1,0]::smallint[]),
  ('green-finance', array[1,1,2,0,0]::smallint[]),
  ('grid-futures', array[1,2,0,1,1]::smallint[]),
  ('circular-cities', array[1,2,1,0,1]::smallint[]),
  ('regenerative-food', array[1,2,0,1,2]::smallint[])
) as k(slug, answers) on k.slug = c.slug
on conflict (quiz_id) do update set answers = excluded.answers;

-- Earned Learn cosmetics: never sold (purchasable false, no price).
insert into public.reward_items (slug, name, description, type, rarity, price, data, purchasable) values
  ('title-course-climate-foundations', 'Climate Literate', 'Finished Climate, Clearly.', 'title', 'uncommon', null, '{"text":"Climate Literate"}'::jsonb, false),
  ('title-course-energy-switch', 'Switched On', 'Finished The Energy Switch.', 'title', 'uncommon', null, '{"text":"Switched On"}'::jsonb, false),
  ('title-course-biodiversity-now', 'Habitat Builder', 'Finished Biodiversity Now.', 'title', 'uncommon', null, '{"text":"Habitat Builder"}'::jsonb, false),
  ('title-course-sustainable-living', 'Everyday Expert', 'Finished Live Lighter.', 'title', 'uncommon', null, '{"text":"Everyday Expert"}'::jsonb, false),
  ('title-course-green-finance', 'Green Ledger', 'Finished Money That Grows Things.', 'title', 'rare', null, '{"text":"Green Ledger"}'::jsonb, false),
  ('title-course-grid-futures', 'Grid Whisperer', 'Finished Grid Futures.', 'title', 'rare', null, '{"text":"Grid Whisperer"}'::jsonb, false),
  ('title-course-circular-cities', 'Loop Closer', 'Finished Circular Cities.', 'title', 'rare', null, '{"text":"Loop Closer"}'::jsonb, false),
  ('title-course-regenerative-food', 'Soil Keeper', 'Finished Regenerative Food.', 'title', 'epic', null, '{"text":"Soil Keeper"}'::jsonb, false),
  ('frame-path-energy', 'Current', 'A ring of moving charge. Finish every Energy course.', 'frame', 'epic', null, '{"style":"wave","colors":["#ffcb5c","#ff9f45"],"speed":0.9}'::jsonb, false),
  ('title-path-energy', 'Energy Pathfinder', 'Finished the Energy path.', 'title', 'epic', null, '{"text":"Energy Pathfinder"}'::jsonb, false),
  ('frame-path-waste-circularity', 'Closed Loop', 'An unbroken loop of light. Finish every Waste & Circularity course.', 'frame', 'epic', null, '{"style":"ring","colors":["#9be15d","#46f0a0"],"speed":0.5}'::jsonb, false),
  ('title-path-waste-circularity', 'Circularity Pathfinder', 'Finished the Waste & Circularity path.', 'title', 'epic', null, '{"text":"Circularity Pathfinder"}'::jsonb, false),
  ('frame-path-food-systems', 'Harvest Ring', 'Seeds that sprout around your avatar. Finish every Food Systems course.', 'frame', 'epic', null, '{"style":"petals","colors":["#ffb547","#7fe0a8"],"speed":0.4}'::jsonb, false),
  ('title-path-food-systems', 'Food Pathfinder', 'Finished the Food Systems path.', 'title', 'epic', null, '{"text":"Food Pathfinder"}'::jsonb, false)
on conflict (slug) do update set name = excluded.name, description = excluded.description, rarity = excluded.rarity, data = excluded.data;

-- Advanced task templates that a course opens in the user's pool (§12).
insert into public.task_templates (slug, title, description, category, difficulty, base_points, co2_grams, proof_type, proof_hint, origin) values
  ('adv-shower-timer-week', 'Keep every shower under 5 minutes for a week', 'Seven days, every shower timed. Log the week''s total.', 'water', 4, 120, 2400, 'photo', 'A photo or screenshot of your week''s timer log', 'curated'),
  ('adv-greywater-garden', 'Water the garden with greywater', 'Rinse water or a shower bucket instead of the hose for a week of watering.', 'water', 3, 60, 300, 'photo', 'The bucket or greywater setup in use', 'curated'),
  ('adv-standby-audit', 'Run a standby power audit', 'Use a plug meter or your smart meter to find the three biggest standby draws at home, then fix one.', 'energy', 4, 120, 3200, 'photo', 'The meter reading on the device you fixed', 'curated'),
  ('adv-off-peak-week', 'Shift big loads off-peak for a week', 'Laundry, dishwasher and EV charging only in your grid''s cleanest hours.', 'energy', 3, 60, 1500, 'checkbox', 'Self-declared', 'curated'),
  ('adv-zero-waste-shop', 'Do a full shop with zero packaging', 'Refill station, market or your own containers for one full grocery shop.', 'waste', 4, 120, 600, 'receipt', 'Receipt from the refill shop or market', 'curated'),
  ('adv-repair-cafe', 'Fix something at a repair café', 'Find a local repair café or community fix-it session and repair one item there.', 'waste', 5, 250, 4000, 'photo', 'The repaired item at the café', 'curated'),
  ('adv-plant-protein-week', 'Eat plant protein for a week', 'Seven days of lentils, beans, tofu or similar as your main protein.', 'food', 4, 120, 12000, 'checkbox', 'Self-declared', 'curated'),
  ('adv-native-planting', 'Plant three native flowering plants', 'Pot or bed, any three species native to where you live.', 'nature', 3, 60, 200, 'photo', 'The three plants in their new home', 'curated'),
  ('adv-cover-crop-pot', 'Sow a cover crop in a bed or pot', 'Clover, vetch or mustard over bare soil, to keep it alive between plantings.', 'food', 3, 60, 200, 'photo', 'The sown bed or pot', 'curated')
on conflict (slug) do update set title = excluded.title, description = excluded.description, difficulty = excluded.difficulty,
  base_points = excluded.base_points, co2_grams = excluded.co2_grams, proof_type = excluded.proof_type, proof_hint = excluded.proof_hint;
update public.task_templates t set requires_course = c.id from public.courses c, (values
  ('adv-shower-timer-week', 'water-wise'),
  ('adv-greywater-garden', 'water-wise'),
  ('adv-standby-audit', 'energy-switch'),
  ('adv-off-peak-week', 'grid-futures'),
  ('adv-zero-waste-shop', 'waste-circularity'),
  ('adv-repair-cafe', 'circular-cities'),
  ('adv-plant-protein-week', 'food-systems'),
  ('adv-native-planting', 'biodiversity-now'),
  ('adv-cover-crop-pot', 'regenerative-food')
) as m(task, course) where t.slug = m.task and c.slug = m.course;
