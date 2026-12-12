-- The sticker catalog is part of the message composer, which also runs for a
-- signed-out visitor who has just opened the app. PostgREST resolves the
-- publishable key as `anon` before a JWT is attached, so the read needs that
-- grant as well. Nothing here is private: a pack name and public sticker URLs.
grant execute on function public.gif_catalog() to anon;
