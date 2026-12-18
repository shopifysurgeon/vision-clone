import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE } from "@/lib/auth/cookie";
import { validSession } from "@/lib/auth/session";

// Every page, API route and server action (including the build and task chats) needs the
// owner's session. Only the sign-in and first-run pages are open.
// Runs on Node.js (not Edge) so it can check the session in the database.
export const config = {
  runtime: "nodejs",
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.svg$).*)"],
};

const OPEN = ["/login", "/setup"];

export async function middleware(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  if (OPEN.includes(pathname)) return NextResponse.next();

  if (await validSession(req.cookies.get(SESSION_COOKIE)?.value)) return NextResponse.next();

  // API calls and server actions get a plain 401 instead of a page.
  const isAction = req.method !== "GET" && req.method !== "HEAD";
  if (pathname.startsWith("/api/") || isAction) {
    return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  }
  const url = req.nextUrl.clone();
  url.pathname = "/login";
  url.search = pathname === "/" ? "" : `?next=${encodeURIComponent(pathname + search)}`;
  return NextResponse.redirect(url);
}
