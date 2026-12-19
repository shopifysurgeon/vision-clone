import "server-only";
import { db } from "../db";

/**
 * What the workspace is connected to, as plain text for the chats' prompts.
 * Only account names and states: tokens never leave the store.
 */
/** What Build itself can do with these connections today. Shown to Build only. */
export const BUILD_LIMITS = `What Vision Build can and cannot do with the connections today:
- It can read and edit the theme files in its git checkout, run \`shopify theme check\`, read Figma frames with figma_frame, and commit on branch task/<KEY>.
- When the user's message asks for it, it can create a draft theme (an unpublished copy of the live theme), push its changes to that draft with create_draft_theme and push_draft_theme (needs the Theme Access password, see Draft themes above), and push the branch and open the pull request with open_pull_request. It never touches the live theme or main, and never posts to the task by itself.
- It cannot see images.`;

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
  const scopes = shopify?.scopes ? shopify.scopes.split(",").join(", ") : "";
  return [
    `Connections for the ${ws.name} workspace (from Settings; the workspace name is not a store):`,
    `- Shopify store: ${shopify ? `${shopify.account} (${state(shopify)})` : "none connected. Connect one in the workspace's Settings."}`,
    `- GitHub: ${github ? `account ${github.account} (${state(github)})` : "none connected"}; theme repo: ${ws.repo ?? "none set"}`,
    `- Figma (the signed-in user's own account): ${figma ? `${figma.account} (${state(figma)})` : "none connected"}`,
    `- Draft themes: ${ws.themeAccessEnc ? "a Theme Access password is saved, so you can create and push draft themes when asked" : "no Theme Access password is saved yet. The user must install Shopify's Theme Access app on the store, create a password and save it in the workspace Settings; then you can do it"}${shopify ? `. (The store's OAuth token, scopes ${scopes || "none listed"}, cannot create themes: Shopify requires an exemption for that.)` : ""}`,
  ].join("\n");
}
