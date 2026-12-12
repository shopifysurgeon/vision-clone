import { db } from "./db";
// Placeholder until email sign-in lands: acts as the workspace lead.
export async function currentUser() {
  return db.user.findFirstOrThrow({ where: { handle: "alex" } });
}
