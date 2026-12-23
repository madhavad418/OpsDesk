import { NextResponse, type NextRequest } from "next/server";

const PUBLIC_PATHS = [
  "/login", "/api/auth", "/api/cron", "/api/health", "/manifest.webmanifest", "/sw.js",
  // Driver attendance portal: its own LDAP + PIN login, checked in lib/driver-auth.ts.
  "/checkin", "/api/checkin",
];
/** APIs the driver portal calls with its own session cookie. Each re-checks
 *  that session itself (requireSelf); this only lets the request through. */
const DRIVER_APIS = [
  /^\/api\/projects\/[^/]+\/daily$/, /^\/api\/me\/documents$/, /^\/api\/me\/leave$/,
  // Depot tasks: the route itself only admits Depot Ops specialists.
  /^\/api\/projects\/[^/]+\/depot$/,
];

/** First-line gate: unauthenticated visitors are bounced to /login.
 *  This only checks session-cookie presence for fast redirects — every layout
 *  and API route independently re-verifies the session and role against the
 *  database, so a forged cookie gets nothing. */
export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(p + "/"))) {
    return NextResponse.next();
  }
  const hasSession =
    request.cookies.has("authjs.session-token") ||
    request.cookies.has("__Secure-authjs.session-token");
  if (!hasSession && request.cookies.has("opsdesk_driver") && DRIVER_APIS.some((r) => r.test(pathname))) {
    return NextResponse.next();
  }
  if (!hasSession) {
    // APIs get a clean 401; pages get sent to the login screen.
    if (pathname.startsWith("/api/")) {
      return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
    }
    const url = new URL("/login", request.url);
    if (pathname !== "/") url.searchParams.set("next", pathname);
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  matcher: [
    // everything except static assets and metadata files
    "/((?!_next/static|_next/image|favicon.ico|icon.*|apple-icon.*|logo.*|images|fonts).*)",
  ],
};
