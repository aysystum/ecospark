import { NextResponse, type NextRequest } from "next/server";
import { isDemoMode } from "@/lib/env";
import { hasRole, updateSession } from "@/lib/supabase/proxy";

/**
 * Edge gate — spec §6.2 layer 1 and session refresh.
 *
 * Proxy is not an authorisation boundary on its own: every admin page
 * re-checks the role in a Server Component, and RLS enforces it again in the
 * database. Its job is to refresh the session cookie, bounce signed-out users
 * away from the app, and make /admin indistinguishable from a URL that does
 * not exist for anyone who is not staff.
 */

const APP_PREFIXES = [
  "/dashboard", "/tasks", "/learn", "/leaderboard", "/rewards", "/wallet", "/arena",
  "/community", "/messages", "/profile", "/settings", "/notifications",
];
const AUTH_PAGES = ["/login", "/signup"];

function matches(pathname: string, prefixes: string[]) {
  return prefixes.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

/**
 * A dead confirmation or recovery link lands wherever Supabase's Site URL
 * points — query string and hash attached, often on the home page. Nothing
 * can read that hash on the server, but the query is enough to send the
 * person to the sign-in page with a sentence they can act on.
 */
function linkErrorMessage(code: string, description: string | null): string {
  if (code === "otp_expired") return "That link has expired or was already used. Log in and we'll send a fresh one.";
  if (code === "access_denied") return "That link was already used or has expired. Log in to continue.";
  return description?.replace(/\+/g, " ").replace(/_/g, " ") ?? "That link couldn't be used. Log in to continue.";
}

function notFound(request: NextRequest) {
  // Rewrite to a path with no route so Next renders the real not-found page
  // with a genuine 404 — not a 403, not a redirect.
  return NextResponse.rewrite(new URL("/_es_404", request.url));
}

export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const isAdmin = pathname === "/admin" || pathname.startsWith("/admin/");

  // A refused email link is not a page: send it to the form that can fix it.
  const authError = request.nextUrl.searchParams.get("error_code") ?? request.nextUrl.searchParams.get("error");
  if (authError && pathname !== "/login") {
    const url = new URL("/login", request.url);
    url.searchParams.set("error", linkErrorMessage(authError, request.nextUrl.searchParams.get("error_description")));
    return NextResponse.redirect(url);
  }

  if (isDemoMode) {
    // No backend: the app is browsable with a fixture user; admin never exists.
    return isAdmin ? notFound(request) : NextResponse.next();
  }

  const { response, user } = await updateSession(request);

  // Signed out, /admin renders the staff sign-in. Signed in without the role,
  // it must stay indistinguishable from a URL that does not exist.
  if (isAdmin && user && !hasRole(user, "support")) return notFound(request);

  if (!user && matches(pathname, APP_PREFIXES)) {
    const url = new URL("/login", request.url);
    url.searchParams.set("next", pathname + search);
    return NextResponse.redirect(url);
  }

  if (user && matches(pathname, AUTH_PAGES)) {
    return NextResponse.redirect(new URL("/dashboard", request.url));
  }

  return response;
}

export const config = {
  matcher: [
    // Everything except static assets, image optimisation and metadata files.
    "/((?!_next/static|_next/image|favicon.ico|icon|apple-icon|opengraph-image|twitter-image|robots.txt|sitemap.xml|manifest.webmanifest|textures/|companions/|games/|learn/|.*\\.(?:png|jpg|jpeg|webp|svg|ico|ktx2|woff2?)$).*)",
  ],
};
