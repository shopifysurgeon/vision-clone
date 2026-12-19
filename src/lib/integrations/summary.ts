import "server-only";
import { db } from "../db";

/**
 * What the workspace is connected to, as plain text for the chats' prompts.
 * Only account names and states: tokens never leave the store.
 */
/** What Build itself can do with these connections today. Shown to Build only. */
export const BUILD_LIMITS = `What Vision Build can and cannot do with the connections today:
- It can read and edit the theme files in its git checkout, run \`shopify theme check\`, and commit on branch task/<KEY>.
- It cannot use the Shopify store token. The token is stored, but no build tool pushes a theme, creates a draft (unpublished) theme or opens the store. It never touches the live theme.
- The user's "Push and open PR" button pushes the branch to GitHub. Putting the code into a draft theme on the store is a separate step the user or a developer runs, for example with \`shopify theme push --unpublished\`, until a button for it exists.
- It cannot open Figma links without a Figma token and cannot see images.`;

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
    `- Shopify theme access: ${shopify ? `an access token is stored for ${shopify.account} with scopes ${scopes || "(none listed)"}` : "no token, because no store is connected"}`,
  ].join("\n");
}
