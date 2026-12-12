-- ════════════════════════════════════════════════════════════════════════
-- EcoSpark v2 · 12120003 · Hero images for the standing pool
--
-- Every active template that lacks artwork receives the category-matched
-- library piece, so the tasks page presents a full, premium card list on
-- day one. AI generation keeps its own picks; custom tasks carry theirs.
-- ════════════════════════════════════════════════════════════════════════

update public.task_templates t
set image_url = m.path
from (values
  ('energy',    'library/energy-meter.jpg'),
  ('water',     'library/water-barrel.jpg'),
  ('waste',     'library/waste-bins.jpg'),
  ('transport', 'library/transport-bike.jpg'),
  ('food',      'library/food-market.jpg'),
  ('nature',    'library/nature-tree.jpg'),
  ('community', 'library/community-shelf.jpg'),
  ('learning',  'library/learning-notes.jpg')
) as m(category, path)
where t.category::text = m.category
  and t.image_url is null
  and t.status = 'active';
