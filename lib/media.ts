/** Resolve a stored media reference to a fetchable URL (client-safe). */
export function resolveMedia(path: string | null | undefined): string | null {
  if (!path) return null;
  if (path.startsWith("http") || path.startsWith("/")) return path;
  // Static library artwork ships with the app bundle.
  if (path.startsWith("library/")) return `/${path}`;
  // Curated sticker assets are bundled too (admin packs may also be https).
  if (path.startsWith("/gifs/")) return path;
  // Everything else lives in the public media bucket.
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL;
  return base ? `${base}/storage/v1/object/public/media/${path}` : `/${path}`;
}
