"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "../db";
import { currentUser } from "../session";
import { canManageApps, canManageWorkspace } from "./access";
import { isProvider, type Provider } from "./providers";
import { clearThemeAccessPassword, saveThemeAccessPassword } from "./shopifyThemes";
import { deleteCredential, removeConnection, saveCredential } from "./store";

function provider(form: FormData): Provider {
  const p = String(form.get("provider") ?? "");
  if (!isProvider(p)) throw new Error("Unknown provider");
  return p;
}

async function workspaceFrom(form: FormData) {
  const slug = String(form.get("workspace") ?? "");
  if (!slug) return null;
  const ws = await db.workspace.findUniqueOrThrow({ where: { slug } });
  const me = await currentUser();
  if (!(await canManageWorkspace(me.id, ws.id))) throw new Error("Only a lead or admin of this workspace can change this.");
  return ws;
}

const backTo = (ws: { slug: string } | null) => (ws ? `/w/${ws.slug}/settings` : "/settings");

/** Saves a Client ID and Secret: the shared one, or a workspace's own Shopify app. */
export async function saveAppCredential(form: FormData) {
  const p = provider(form);
  const ws = await workspaceFrom(form);
  if (!ws && !(await canManageApps((await currentUser()).id))) throw new Error("Only a lead or admin can change app registrations.");
  if (ws && p !== "shopify") throw new Error("Only Shopify apps are set per workspace.");
  const clientId = String(form.get("clientId") ?? "").trim();
  const secret = String(form.get("secret") ?? "").trim();
  let error = "";
  try {
    if (!clientId) throw new Error("Paste the Client ID");
    await saveCredential(p, ws?.id ?? null, clientId, secret);
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  revalidatePath(backTo(ws));
  redirect(`${backTo(ws)}?${error ? `error=${encodeURIComponent(error)}` : `saved=${p}`}`);
}

export async function removeAppCredential(form: FormData) {
  const p = provider(form);
  const ws = await workspaceFrom(form);
  if (!ws && !(await canManageApps((await currentUser()).id))) throw new Error("Only a lead or admin can change app registrations.");
  await deleteCredential(p, ws?.id ?? null);
  revalidatePath(backTo(ws));
}

/** Forgets a sign-in. The token stays valid at the provider until the app is uninstalled or revoked there. */
export async function disconnect(form: FormData) {
  const p = provider(form);
  const me = await currentUser();
  if (p === "figma") {
    await removeConnection(p, { userId: me.id });
    revalidatePath("/settings");
    return;
  }
  const ws = await workspaceFrom(form);
  if (!ws) throw new Error("Missing workspace");
  await removeConnection(p, { workspaceId: ws.id });
  revalidatePath(backTo(ws));
}

export async function setWorkspaceRepo(form: FormData) {
  const ws = await workspaceFrom(form);
  if (!ws) throw new Error("Missing workspace");
  const repo = String(form.get("repo") ?? "").trim().replace(/^https:\/\/github\.com\//, "").replace(/\.git$/, "").replace(/\/+$/, "");
  if (repo && !/^[\w.-]+\/[\w.-]+$/.test(repo)) redirect(`${backTo(ws)}?error=${encodeURIComponent("Use the owner/name form, e.g. acme/store-theme.")}`);
  await db.workspace.update({ where: { id: ws.id }, data: { repo: repo || null } });
  revalidatePath(backTo(ws));
  redirect(`${backTo(ws)}?saved=repo`);
}

/** Saves the Theme Access password the build chat uses to create and push draft themes. */
export async function setThemeAccess(form: FormData) {
  const ws = await workspaceFrom(form);
  if (!ws) throw new Error("Missing workspace");
  let error = "";
  try {
    if (String(form.get("remove") ?? "")) await clearThemeAccessPassword(ws.id);
    else await saveThemeAccessPassword(ws.id, String(form.get("password") ?? ""));
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  revalidatePath(backTo(ws));
  redirect(`${backTo(ws)}?${error ? `error=${encodeURIComponent(error)}` : "saved=themeaccess"}`);
}
