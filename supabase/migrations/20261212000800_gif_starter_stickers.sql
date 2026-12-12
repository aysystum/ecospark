-- The starter pack ships with stickers, so the composer's picker is never an
-- empty grid. Assets are the brand-drawn SVGs in public/gifs (served at /gifs
-- by the app). Idempotent: inserts only when the pack has none yet.

insert into public.gif_stickers (pack_id, label, url, tags, position)
select p.id, s.label, '/gifs/' || s.slug || '.svg', s.tags, s.pos
  from public.gif_packs p
  cross join (values
    ('sprout',  'Sprout',   'grow plant green new', 10),
    ('leaf',    'Leaf',     'eco nature green',     20),
    ('globe',   'Globe',    'earth world planet',   30),
    ('spark',   'Spark',    'star reward energy',   40),
    ('drop',    'Water drop','water save blue',     50),
    ('recycle', 'Recycle',  'reuse loop waste',     60),
    ('fire',    'On fire',  'hot streak fire',      70),
    ('clap',    'Applause', 'clap nice well done',  80),
    ('heart',   'Love',     'heart like love',      90),
    ('power',   'Power',    'energy plug on',      100)
  ) as s(slug, label, tags, pos)
 where p.slug = 'ecospark-essentials'
   and not exists (select 1 from public.gif_stickers g where g.pack_id = p.id);
