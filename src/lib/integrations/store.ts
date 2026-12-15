import "server-only";
import { db } from "../db";
import { decrypt, encrypt } from "../crypto";
import { refreshTokens, type Provider, type TokenSet } from "./providers";

export type Owner = { workspaceId: string } | { userId: string };

/** The app registration to use: a workspace's own Shopify app first, then the shared one. */
export async function getCredential(provider: Provider, workspaceId?: string | null) {
  const row =
    (workspaceId && (await db.appCredential.findFirst({ where: { provider, workspaceId } }))) ||
    (await db.appCredential.findFirst({ where: { provider, workspaceId: null } }));
  return row ? { id: row.id, clientId: row.clientId, secret: decrypt(row.secretEnc), workspaceId: row.workspaceId } : null;
}

export async function credentialById(id: string) {
  const row = await db.appCredential.findUnique({ where: { id } });
  return row ? { id: row.id, clientId: row.clientId, secret: decrypt(row.secretEnc), workspaceId: row.workspaceId } : null;
}

/** Every stored Shopify app, used to work out which app an install link came from. */
export async function allShopifyCredentials() {
  const rows = await db.appCredential.findMany({ where: { provider: "shopify" } });
  return rows.map((r) => ({ id: r.id, clientId: r.clientId, secret: decrypt(r.secretEnc), workspaceId: r.workspaceId }));
}

/** Saves a Client ID and, when given, a new secret. A blank secret keeps the stored one. */
export async function saveCredential(provider: Provider, workspaceId: string | null, clientId: string, secret: string) {
  const existing = await db.appCredential.findFirst({ where: { provider, workspaceId } });
  if (existing) {
    return db.appCredential.update({ where: { id: existing.id }, data: { clientId, ...(secret ? { secretEnc: encrypt(secret) } : {}) } });
  }
  if (!secret) throw new Error("Paste the Client Secret too");
  return db.appCredential.create({ data: { provider, workspaceId, clientId, secretEnc: encrypt(secret) } });
}

export async function deleteCredential(provider: Provider, workspaceId: string | null) {
  await db.appCredential.deleteMany({ where: { provider, workspaceId } });
}

const ownerWhere = (o: Owner) => ("workspaceId" in o ? { workspaceId: o.workspaceId } : { userId: o.userId });

export function findConnection(provider: Provider, owner: Owner) {
  return db.connection.findFirst({ where: { provider, ...ownerWhere(owner) }, include: { connectedBy: true }, orderBy: { updatedAt: "desc" } });
}

/** Stores a fresh sign-in, replacing any earlier one for the same owner. */
export async function saveConnection(provider: Provider, owner: Owner, t: TokenSet, credentialId: string, connectedById: string) {
  await db.connection.deleteMany({ where: { provider, ...ownerWhere(owner) } });
  return db.connection.create({
    data: {
      provider, ...ownerWhere(owner), account: t.account, credentialId, connectedById, scopes: t.scopes,
      accessEnc: encrypt(t.access), refreshEnc: t.refresh ? encrypt(t.refresh) : null,
      expiresAt: t.expiresAt ?? null, refreshExpiresAt: t.refreshExpiresAt ?? null,
    },
  });
}

export async function removeConnection(provider: Provider, owner: Owner) {
  await db.connection.deleteMany({ where: { provider, ...ownerWhere(owner) } });
}

const ENV_FALLBACK: Partial<Record<Provider, string>> = { github: "GITHUB_TOKEN", figma: "FIGMA_TOKEN" };
const refreshing = new Map<string, Promise<string>>();

/**
 * Returns a usable access token, refreshing it a minute before it expires.
 * Falls back to the old .env token (GITHUB_TOKEN, FIGMA_TOKEN) when nothing is connected.
 */
export async function getToken(provider: Provider, owner: Owner): Promise<string | null> {
  const conn = await findConnection(provider, owner);
  if (!conn) {
    const env = ENV_FALLBACK[provider];
    return (env && process.env[env]) || null;
  }
  if (!conn.expiresAt || conn.expiresAt.getTime() - Date.now() > 60_000) return decrypt(conn.accessEnc);
  if (!conn.refreshEnc || !conn.credentialId) throw new Error(`The ${provider} sign-in for ${conn.account} has expired. Reconnect it in Settings.`);

  // One refresh at a time per connection: Shopify and Figma retire the old token on refresh.
  const pending = refreshing.get(conn.id);
  if (pending) return pending;
  const job = (async () => {
    const cred = await credentialById(conn.credentialId!);
    if (!cred) throw new Error(`The ${provider} app registration was removed. Add it again in Settings, then reconnect.`);
    const t = await refreshTokens(provider, { cred, refresh: decrypt(conn.refreshEnc!), account: conn.account });
    await db.connection.update({
      where: { id: conn.id },
      data: {
        accessEnc: encrypt(t.access), refreshEnc: t.refresh ? encrypt(t.refresh) : conn.refreshEnc,
        expiresAt: t.expiresAt ?? null, ...(t.refreshExpiresAt ? { refreshExpiresAt: t.refreshExpiresAt } : {}),
        ...(t.scopes ? { scopes: t.scopes } : {}),
      },
    });
    return t.access;
  })().finally(() => refreshing.delete(conn.id));
  refreshing.set(conn.id, job);
  return job;
}
