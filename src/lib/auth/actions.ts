"use server";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { db } from "../db";
import { cookieOptions, isHttps, makeCookieValue, SESSION_COOKIE } from "./cookie";
import { dummyHash, hashPassword, MIN_PASSWORD, verifyPassword } from "./password";
import { clientAddress, lockedFor, recordFailure, recordSuccess } from "./rateLimit";
import { createSession, endSession, ownerExists } from "./session";
import { clearSetupCode, setupCodeMatches } from "./setupCode";
import { safeReturn } from "../integrations/oauthState";

/** values: what to put back in the form after an error (never the password). */
export type FormState = { error?: string; values?: Record<string, string> } | undefined;

const normEmail = (v: FormDataEntryValue | null) => String(v ?? "").trim().toLowerCase();

async function startSession() {
  const h = await headers();
  const s = await createSession(h.get("user-agent"));
  (await cookies()).set(SESSION_COOKIE, makeCookieValue(s.id, s.expiresAt), cookieOptions(isHttps(h), s.expiresAt));
}

export async function login(_: FormState, form: FormData): Promise<FormState> {
  const values = { email: String(form.get("email") ?? "") };
  const h = await headers();
  const client = clientAddress(h);
  const wait = lockedFor(client);
  if (wait) return { error: `Too many wrong attempts. Try again in ${wait} minute${wait === 1 ? "" : "s"}.`, values };

  const email = normEmail(form.get("email"));
  const password = String(form.get("password") ?? "");
  const owner = await db.owner.findUnique({ where: { email } });
  // Always run one scrypt check so a wrong email and a wrong password take the same time.
  const ok = await verifyPassword(password, owner?.passwordHash ?? (await dummyHash()));
  if (!owner || !ok) {
    recordFailure(client);
    return { error: "That email and password don't match.", values };
  }
  recordSuccess(client);
  await startSession();
  redirect(safeReturn(String(form.get("next") ?? ""), "/"));
}

export async function setup(_: FormState, form: FormData): Promise<FormState> {
  if (await ownerExists()) redirect("/login");
  const values = Object.fromEntries(["code", "name", "email"].map((k) => [k, String(form.get(k) ?? "")]));
  const h = await headers();
  const client = clientAddress(h);
  const wait = lockedFor(client);
  if (wait) return { error: `Too many wrong attempts. Try again in ${wait} minute${wait === 1 ? "" : "s"}.`, values };
  if (!setupCodeMatches(String(form.get("code") ?? ""))) {
    recordFailure(client);
    return { error: "That setup code is wrong. It's printed in the terminal running the app, and saved in .vision/setup-code.", values };
  }

  const name = String(form.get("name") ?? "").trim();
  const email = normEmail(form.get("email"));
  const password = String(form.get("password") ?? "");
  if (!name) return { error: "Enter your name.", values };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: "Enter a valid email address.", values };
  if (password.length < MIN_PASSWORD) return { error: `Use at least ${MIN_PASSWORD} characters for the password.`, values };
  if (password !== String(form.get("confirm") ?? "")) return { error: "The two passwords don't match.", values };

  const passwordHash = await hashPassword(password);
  try {
    await db.$transaction(async (tx) => {
      if (await tx.owner.count()) throw new Error("taken");
      // Take over the sample lead the app used before sign-in existed, so existing
      // connections and assignments stay with you. Otherwise make a new admin.
      const lead = await tx.user.findUnique({ where: { handle: "alex" } });
      const user = lead
        ? await tx.user.update({ where: { id: lead.id }, data: { name } })
        : await tx.user.create({ data: { name, handle: email.split("@")[0].replace(/[^a-z0-9]/g, "").slice(0, 20) || "owner" } });
      if (!lead) {
        for (const w of await tx.workspace.findMany()) {
          await tx.member.upsert({ where: { userId_workspaceId: { userId: user.id, workspaceId: w.id } }, update: { role: "admin" }, create: { userId: user.id, workspaceId: w.id, role: "admin" } });
        }
      }
      await tx.owner.create({ data: { email, passwordHash, userId: user.id } });
    });
  } catch {
    redirect("/login");
  }
  clearSetupCode();
  recordSuccess(client);
  await startSession();
  redirect("/");
}

export async function logout() {
  const jar = await cookies();
  await endSession(jar.get(SESSION_COOKIE)?.value);
  jar.delete(SESSION_COOKIE);
  redirect("/login");
}

/** Signs out every browser, including this one. */
export async function logoutEverywhere() {
  await db.authSession.deleteMany({});
  (await cookies()).delete(SESSION_COOKIE);
  redirect("/login");
}
