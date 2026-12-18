import "server-only";
import { db } from "../db";

/**
 * What the workspace is connected to, as plain text for the chats' prompts.
 * Only account names and states: tokens never leave the store.
 */
export async function connectionsSummary(workspaceId: string, userId: string | null) {
  const [ws, rows] = await Promise.all([
    db.workspace.findUniqueOrThrow({ where: { id: workspaceId } }),
    db.connection.findMany({
      where: { OR: [{ workspaceId }, ...(userId ? [{ userId }] : [])] },
      include: { connectedBy: true },
      orderBy: { updatedAt: "desc" },
    }),
  ]);
  const pick = (p: string) => rows.find((r) => r.provider === p);
  const state = (r: (typeof rows)[number]) => {
    const expired = r.expiresAt && r.expiresAt.getTime() < Date.now() && !r.refreshEnc;
    const by = r.connectedBy ? `, connected by ${r.connectedBy.name}` : "";
    return `${expired ? "sign-in expired, reconnect in Settings" : "connected"}${by}, since ${r.createdAt.toISOString().slice(0, 10)}`;
  };
  const shopify = pick("shopify"), github = pick("github"), figma = pick("figma");
  return [
    `Connections for the ${ws.name} workspace (from Settings; the workspace name is not a store):`,
    `- Shopify store: ${shopify ? `${shopify.account} (${state(shopify)})` : "none connected. Connect one in the workspace's Settings."}`,
    `- GitHub: ${github ? `account ${github.account} (${state(github)})` : "none connected"}; theme repo: ${ws.repo ?? "none set"}`,
    `- Figma (the signed-in user's own account): ${figma ? `${figma.account} (${state(figma)})` : "none connected"}`,
  ].join("\n");
}
