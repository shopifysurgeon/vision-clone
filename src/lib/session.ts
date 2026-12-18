import { db } from "./db";

/**
 * The person the app acts as: the owner who signed in. The middleware has already turned
 * away anyone without a valid session, so this needs no cookie and also works in the build
 * chat's background work. Before the owner exists (first run) it falls back to the sample lead.
 */
export async function currentUser() {
  const owner = await db.owner.findFirst({ include: { user: true } });
  if (owner) return owner.user;
  return db.user.findFirstOrThrow({ where: { handle: "alex" } });
}
