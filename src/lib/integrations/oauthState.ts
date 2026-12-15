import "server-only";
import type { NextRequest, NextResponse } from "next/server";
import { decrypt, encrypt, randomToken, safeEqual } from "../crypto";
import type { Provider } from "./providers";

/** What the start route remembers for the callback, kept in an encrypted, httpOnly cookie. */
export type OAuthState = {
  state: string;
  provider: Provider;
  credentialId: string;
  userId: string;
  workspaceId?: string;
  shop?: string;
  verifier?: string;
  returnTo: string;
  exp: number;
};

const cookieName = (p: Provider) => `vc_oauth_${p}`;
const TEN_MINUTES = 10 * 60;

export function newState() {
  return randomToken(24);
}

export function setStateCookie(res: NextResponse, s: Omit<OAuthState, "exp">) {
  res.cookies.set(cookieName(s.provider), encrypt(JSON.stringify({ ...s, exp: Date.now() + TEN_MINUTES * 1000 })), {
    httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/api/auth", maxAge: TEN_MINUTES,
  });
}

/** Reads and checks the cookie against the state the provider sent back. */
export function readStateCookie(req: NextRequest, provider: Provider, returned: string | null): OAuthState {
  const raw = req.cookies.get(cookieName(provider))?.value;
  if (!raw) throw new Error("The sign-in took too long or was started in another browser. Try again.");
  let s: OAuthState;
  try {
    s = JSON.parse(decrypt(raw));
  } catch {
    throw new Error("The sign-in could not be checked. Try again.");
  }
  if (s.provider !== provider || s.exp < Date.now()) throw new Error("The sign-in took too long. Try again.");
  if (!returned || !safeEqual(returned, s.state)) throw new Error("The sign-in didn't match the one started here. Try again.");
  return s;
}

export function clearStateCookie(res: NextResponse, provider: Provider) {
  res.cookies.set(cookieName(provider), "", { path: "/api/auth", maxAge: 0 });
}

/** The base address the provider redirects back to. Set APP_URL when the app runs behind a tunnel. */
export function baseUrl(req: NextRequest) {
  return (process.env.APP_URL ?? req.nextUrl.origin).replace(/\/+$/, "");
}
export const callbackUrl = (req: NextRequest, p: Provider) => `${baseUrl(req)}/api/auth/${p}/callback`;

/** Only same-site paths, so the return address can't send anyone elsewhere. */
export function safeReturn(path: string | null, fallback: string) {
  return path && path.startsWith("/") && !path.startsWith("//") && !path.startsWith("/\\") ? path : fallback;
}
