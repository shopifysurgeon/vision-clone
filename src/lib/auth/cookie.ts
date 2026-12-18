import crypto from "node:crypto";
import { derivedKey } from "../secretKey";

// The session cookie is "<session id>.<expiry ms>.<HMAC-SHA256>", signed with a key derived
// from the app secret. The signature stops forged or edited cookies before any database
// lookup; the AuthSession row lets sign-out end a session before it expires.
export const SESSION_COOKIE = "vc_session";
export const SESSION_DAYS = 30;

const sign = (body: string) => crypto.createHmac("sha256", derivedKey("session-cookie")).update(body).digest("base64url");

export function makeCookieValue(sessionId: string, expiresAt: Date) {
  const body = `${sessionId}.${expiresAt.getTime()}`;
  return `${body}.${sign(body)}`;
}

/** Returns the session id if the cookie is untampered and unexpired, else null. */
export function readCookieValue(value: string | undefined): string | null {
  if (!value) return null;
  const parts = value.split(".");
  if (parts.length !== 3) return null;
  const [id, exp, mac] = parts;
  const want = Buffer.from(sign(`${id}.${exp}`));
  const got = Buffer.from(mac);
  if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return null;
  if (!/^\d+$/.test(exp) || Number(exp) < Date.now()) return null;
  return id;
}

/** Secure cookies need https. Locally the app runs on http://localhost, behind a tunnel on https. */
export function isHttps(headers: Headers, url?: string) {
  const proto = headers.get("x-forwarded-proto")?.split(",")[0].trim();
  if (proto) return proto === "https";
  if (url) return url.startsWith("https:");
  return process.env.NODE_ENV === "production" && (process.env.APP_URL ?? "").startsWith("https:");
}

export function cookieOptions(secure: boolean, expires: Date) {
  return { httpOnly: true, secure, sameSite: "lax" as const, path: "/", expires };
}
