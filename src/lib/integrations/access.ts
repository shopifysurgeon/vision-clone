import "server-only";
import { db } from "../db";

const MANAGERS = ["admin", "lead"];

/** Leads and admins of a workspace may connect its store and repo. */
export async function canManageWorkspace(userId: string, workspaceId: string) {
  const m = await db.member.findUnique({ where: { userId_workspaceId: { userId, workspaceId } } });
  return !!m && MANAGERS.includes(m.role);
}

/** App registrations are shared by every workspace, so any lead or admin may set them. */
export async function canManageApps(userId: string) {
  return (await db.member.count({ where: { userId, role: { in: MANAGERS } } })) > 0;
}
