import "server-only";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { findConnection, getToken } from "./store";

const run = promisify(execFile);
const API = "2026-01";

type Gql<T> = { data?: T; errors?: { message: string }[] };

async function admin<T>(shop: string, token: string, query: string, variables: Record<string, unknown> = {}): Promise<T> {
  const res = await fetch(`https://${shop}/admin/api/${API}/graphql.json`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-shopify-access-token": token },
    body: JSON.stringify({ query, variables }),
  });
  const text = await res.text();
  if (res.status === 401 || res.status === 403) throw new Error(`Shopify refused the request (${res.status}). The connection may have expired, or the app lacks theme access. ${text.slice(0, 200)}`);
  if (!res.ok) throw new Error(`Shopify returned ${res.status}: ${text.slice(0, 300)}`);
  const body = JSON.parse(text) as Gql<T>;
  if (body.errors?.length) throw new Error(`Shopify: ${body.errors.map((e) => e.message).join("; ")}`);
  return body.data as T;
}

/** The workspace's connected store and a working token, or an error the user can act on. */
async function store(workspaceId: string) {
  const conn = await findConnection("shopify", { workspaceId });
  if (!conn) throw new Error("No Shopify store is connected to this workspace. Connect one in Settings.");
  return { shop: conn.account, token: (await getToken("shopify", { workspaceId }))! };
}

export type ShopTheme = { id: string; numericId: string; name: string; role: string };
const numeric = (gid: string) => gid.split("/").pop()!;

export async function listThemes(workspaceId: string): Promise<{ shop: string; themes: ShopTheme[] }> {
  const { shop, token } = await store(workspaceId);
  const d = await admin<{ themes: { nodes: { id: string; name: string; role: string }[] } }>(shop, token, `{ themes(first: 50) { nodes { id name role } } }`);
  return { shop, themes: d.themes.nodes.map((t) => ({ ...t, numericId: numeric(t.id) })) };
}

export const previewUrl = (shop: string, themeId: string) => `https://${shop}/?preview_theme_id=${themeId}`;
export const editorUrl = (shop: string, themeId: string) => `https://${shop}/admin/themes/${themeId}/editor`;

/** Copies the live theme into a new unpublished theme. The live theme is only read. */
export async function duplicateLiveTheme(workspaceId: string, name: string) {
  const { shop, token } = await store(workspaceId);
  const { themes } = await listThemes(workspaceId);
  const live = themes.find((t) => t.role === "MAIN");
  if (!live) throw new Error("The store has no live theme to copy.");
  const d = await admin<{ themeDuplicate: { newTheme: { id: string; name: string; role: string } | null; userErrors: { message: string }[] } }>(
    shop, token,
    `mutation($id: ID!, $name: String) { themeDuplicate(id: $id, name: $name) { newTheme { id name role } userErrors { message } } }`,
    { id: live.id, name },
  );
  const r = d.themeDuplicate;
  if (r.userErrors.length || !r.newTheme) throw new Error(`Shopify couldn't duplicate the live theme: ${r.userErrors.map((e) => e.message).join("; ") || "no theme returned"}`);
  if (r.newTheme.role === "MAIN") throw new Error("Refusing to continue: the duplicate came back as the live theme.");
  const id = numeric(r.newTheme.id);
  return { shop, themeId: id, name: r.newTheme.name, liveName: live.name, preview: previewUrl(shop, id), editor: editorUrl(shop, id) };
}

/**
 * Uploads the checkout's theme files to the chat's draft theme with Shopify CLI.
 * Never pushes to the live theme: the target's role is checked first, and the token
 * goes in the environment rather than the command line.
 */
export async function pushToDraftTheme(workspaceId: string, themeId: string, cwd: string) {
  const { shop, token } = await store(workspaceId);
  const { themes } = await listThemes(workspaceId);
  const target = themes.find((t) => t.numericId === themeId);
  if (!target) throw new Error("That draft theme no longer exists in the store. Create a new one.");
  if (target.role === "MAIN") throw new Error("Refusing to push: that theme is live.");
  try {
    const { stdout, stderr } = await run(
      "shopify", ["theme", "push", "--store", shop, "--theme", themeId, "--nodelete", "--no-color", "--path", cwd, "--ignore", "config/settings_data.json"],
      { env: { ...process.env, SHOPIFY_CLI_THEME_TOKEN: token, SHOPIFY_FLAG_FORCE: "1", CI: "1" }, timeout: 240_000, maxBuffer: 8 * 1024 * 1024 },
    );
    return { shop, themeId, name: target.name, log: (stdout + stderr).trim().slice(-1500), preview: previewUrl(shop, themeId), editor: editorUrl(shop, themeId) };
  } catch (e) {
    const err = e as { stdout?: string; stderr?: string; message: string };
    throw new Error(`shopify theme push failed: ${((err.stdout ?? "") + (err.stderr ?? "") || err.message).trim().slice(-800)}`);
  }
}
