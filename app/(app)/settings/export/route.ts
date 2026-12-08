import { connection } from "next/server";
import { clientIp, rateLimit } from "@/lib/auth/guards";
import { buildDataExport } from "@/lib/data/account";

/**
 * GET /settings/export — "Download my data" (§18). Built on the server from
 * the caller's own rows, read under RLS with their session, so it can never
 * contain anything their account couldn't already see. Never cached.
 */
export async function GET() {
  await connection();
  if (!rateLimit(`export:${await clientIp()}`, 5, 10 * 60_000).ok) {
    return text("You've downloaded your data a few times in a row. Wait ten minutes, then try again.", 429);
  }

  const result = await buildDataExport();
  if (!result) return text("Sign in to download your data.", 401);

  return new Response(result.body, {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="${result.filename.replace(/[^\w.-]/g, "_")}"`,
      "Cache-Control": "no-store, private",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function text(body: string, status: number) {
  return new Response(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
}
