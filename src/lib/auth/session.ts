import crypto from "node:crypto";
import { db } from "../db";
import { readCookieValue, SESSION_DAYS } from "./cookie";

/** Checks a session cookie against the database. Used by the middleware and the layout. */
export async function validSession(cookie: string | undefined): Promise<boolean> {
  const id = readCookieValue(cookie);
  if (!id) return false;
  const s = await db.authSession.findUnique({ where: { id } });
  return !!s && s.expiresAt > new Date();
}

export async function createSession(userAgent: string | null) {
  // Old sessions are cleared out here instead of on a timer.
  await db.authSession.deleteMany({ where: { expiresAt: { lt: new Date() } } });
  const id = crypto.randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 864e5);
  await db.authSession.create({ data: { id, expiresAt, userAgent: userAgent?.slice(0, 300) } });
  return { id, expiresAt };
}

export async function endSession(cookie: string | undefined) {
  const id = readCookieValue(cookie);
  if (id) await db.authSession.deleteMany({ where: { id } });
}

export const ownerExists = async () => (await db.owner.count()) > 0;
