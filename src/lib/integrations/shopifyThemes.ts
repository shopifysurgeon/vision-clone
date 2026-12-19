import "server-only";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { db } from "../db";
import { decrypt, encrypt } from "../crypto";
import { findConnection } from "./store";

/**
 * Draft themes through Shopify CLI and a Theme Access password (shptka_…).
 * The Admin API's theme mutations need an exemption from Shopify; Theme Access doesn't.
 * The password goes in the environment, never on a command line. The live theme is only read.
 */
const run = promisify(execFile);

export async function saveThemeAccessPassword(workspaceId: string, password: string) {
  const pw = password.trim();
  if (!/^shptka_[A-Za-z0-9]+$/.test(pw)) throw new Error("That doesn't look like a Theme Access password. It starts with shptka_.");
  await db.workspace.update({ where: { id: workspaceId }, data: { themeAccessEnc: encrypt(pw) } });
}
export const clearThemeAccessPassword = (workspaceId: string) => db.workspace.update({ where: { id: workspaceId }, data: { themeAccessEnc: null } });

async function access(workspaceId: string) {
  const ws = await db.workspace.findUniqueOrThrow({ where: { id: workspaceId } });
  const conn = await findConnection("shopify", { workspaceId });
  if (!conn) throw new Error("No Shopify store is connected to this workspace. Connect one in Settings.");
  if (!ws.themeAccessEnc) throw new Error("No Theme Access password is saved for this workspace. Install Shopify's Theme Access app on the store, create a password and paste it under Settings.");
  return { shop: conn.account, password: decrypt(ws.themeAccessEnc) };
}

async function cli(a: { shop: string; password: string }, args: string[], cwd?: string, timeout = 240_000) {
  try {
    const { stdout, stderr } = await run("shopify", [...args, "--store", a.shop, "--no-color"], {
      cwd, timeout, maxBuffer: 16 * 1024 * 1024,
      env: { ...process.env, SHOPIFY_CLI_THEME_TOKEN: a.password, SHOPIFY_FLAG_FORCE: "1", CI: "1", SHOPIFY_CLI_NO_ANALYTICS: "1" },
    });
    return { stdout, text: stdout + (stderr ? "\n" + stderr : "") };
  } catch (e) {
    const err = e as { stdout?: string; stderr?: string; message: string };
    const out = ((err.stdout ?? "") + "\n" + (err.stderr ?? "")).trim() || err.message;
    if (/401|403|unauthor|invalid.*(token|password)|Access denied/i.test(out)) throw new Error(`Shopify rejected the Theme Access password for ${a.shop}. Create a new one in the Theme Access app and save it in Settings.`);
    throw new Error(out.slice(-900));
  }
}

export type ShopTheme = { id: number | string; name: string; role: string };

const json = <T>(s: string): T => {
  const start = s.search(/[[{]/);
  return JSON.parse(s.slice(start)) as T;
};

export async function listThemes(workspaceId: string) {
  const a = await access(workspaceId);
  const themes = json<ShopTheme[]>((await cli(a, ["theme", "list", "--json"])).stdout);
  return { shop: a.shop, themes: themes.map((t) => ({ ...t, id: String(t.id), role: String(t.role).toLowerCase() })) };
}

export const previewUrl = (shop: string, themeId: string) => `https://${shop}/?preview_theme_id=${themeId}`;
export const editorUrl = (shop: string, themeId: string) => `https://${shop}/admin/themes/${themeId}/editor`;

/** Copies the live theme into a new unpublished theme: pull it, push it as a new theme. */
export async function duplicateLiveTheme(workspaceId: string, name: string) {
  const a = await access(workspaceId);
  const { themes } = await listThemes(workspaceId);
  const live = themes.find((t) => t.role === "live" || t.role === "main");
  if (!live) throw new Error("The store has no live theme to copy.");
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "vision-live-"));
  try {
    await cli(a, ["theme", "pull", "--theme", String(live.id), "--path", tmp]);
    const { stdout: out } = await cli(a, ["theme", "push", "--unpublished", "--theme", name, "--path", tmp, "--json"]);
    const res = json<{ theme?: { id: number | string; name: string; role: string } }>(out);
    if (!res.theme) throw new Error(`Shopify CLI didn't say which theme it created: ${out.slice(-300)}`);
    if (String(res.theme.role).toLowerCase() !== "unpublished") throw new Error(`Refusing to continue: the new theme's role is ${res.theme.role}.`);
    const id = String(res.theme.id);
    return { shop: a.shop, themeId: id, name: res.theme.name, liveName: live.name, preview: previewUrl(a.shop, id), editor: editorUrl(a.shop, id) };
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
}

/** Uploads the checkout's files to the chat's draft theme. Refuses the live theme. */
export async function pushToDraftTheme(workspaceId: string, themeId: string, cwd: string) {
  const a = await access(workspaceId);
  const { themes } = await listThemes(workspaceId);
  const target = themes.find((t) => t.id === themeId);
  if (!target) throw new Error("That draft theme no longer exists in the store. Create a new one.");
  if (target.role === "live" || target.role === "main") throw new Error("Refusing to push: that theme is live.");
  const { text: log } = await cli(a, ["theme", "push", "--theme", themeId, "--nodelete", "--path", cwd, "--ignore", "config/settings_data.json"]);
  return { shop: a.shop, themeId, name: target.name, log: log.trim().slice(-1500), preview: previewUrl(a.shop, themeId), editor: editorUrl(a.shop, themeId) };
}
