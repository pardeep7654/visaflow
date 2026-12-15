import { NextResponse, type NextRequest } from "next/server";

/**
 * Optimistic auth gate. It only checks that a session cookie EXISTS and sends
 * anonymous visitors to /login early. It is NOT the security boundary — every
 * page, Server Action and Route Handler re-validates the session and tenant
 * membership via the Data Access Layer (src/server/auth/session.ts, src/lib/tenant.ts).
 *
 * Auth pages are deliberately not redirected away from here: a stale or
 * revoked cookie would otherwise cause a redirect loop. Those pages redirect
 * signed-in users after a real session check.
 */
const PUBLIC_PATHS = new Set([
  "/",
  "/login",
  "/register",
  "/check-email",
  "/verify-email",
  "/forgot-password",
  "/reset-password",
  "/invite",
]);

// /api/cron/ authenticates with CRON_SECRET; /api/webhooks/ with provider signatures.
const PUBLIC_PREFIXES = ["/api/auth/", "/api/health", "/api/webhooks/", "/api/cron/"];

const SESSION_COOKIES = ["authjs.session-token", "__Secure-authjs.session-token"];

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  if (PUBLIC_PATHS.has(pathname) || PUBLIC_PREFIXES.some((p) => pathname.startsWith(p))) {
    return NextResponse.next();
  }

  const hasSession = SESSION_COOKIES.some((name) => request.cookies.has(name));
  if (hasSession) return NextResponse.next();

  if (pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const loginUrl = new URL("/login", request.url);
  loginUrl.searchParams.set("callbackUrl", `${pathname}${search}`);
  return NextResponse.redirect(loginUrl);
}

export const config = {
  // Skip Next internals and static files.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|txt|xml)$).*)"],
};
