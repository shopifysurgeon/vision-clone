import "server-only";
import crypto from "node:crypto";
import { safeEqual } from "../crypto";

export type Provider = "shopify" | "figma" | "github";
export const PROVIDERS: Provider[] = ["shopify", "figma", "github"];
export const isProvider = (p: string): p is Provider => (PROVIDERS as string[]).includes(p);

/** Who owns a connection: Shopify and GitHub belong to a workspace, Figma to a person. */
export const SCOPE_OF: Record<Provider, "workspace" | "user"> = { shopify: "workspace", github: "workspace", figma: "user" };

export const LABEL: Record<Provider, string> = { shopify: "Shopify", figma: "Figma", github: "GitHub" };

export const SCOPES: Record<Provider, string[]> = {
  shopify: ["read_themes", "write_themes"],
  figma: ["current_user:read", "file_content:read", "file_metadata:read", "file_comments:read"],
  github: ["repo"],
};

export type TokenSet = {
  access: string;
  refresh?: string | null;
  expiresAt?: Date | null;
  refreshExpiresAt?: Date | null;
  scopes: string;
  account: string;
};

type Cred = { clientId: string; secret: string };

const inSeconds = (s: unknown) => (typeof s === "number" && s > 0 ? new Date(Date.now() + s * 1000) : null);

async function json(res: Response, what: string) {
  const text = await res.text();
  if (!res.ok) throw new Error(`${what} failed: ${res.status} ${text.slice(0, 300)}`);
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new Error(`${what} returned something that isn't JSON`);
  }
}
const form = (o: Record<string, string>) => new URLSearchParams(o).toString();
const FORM = { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" };

// ---------- Shopify ----------

/** A store's permanent address, e.g. northwind.myshopify.com. Custom domains are not accepted. */
export function normalizeShop(input: string): string | null {
  let s = input.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  if (s && !s.includes(".")) s = `${s}.myshopify.com`;
  return /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(s) ? s : null;
}

/** Checks the hmac Shopify adds to install and callback URLs. */
export function shopifyHmacOk(params: URLSearchParams, secret: string) {
  const hmac = params.get("hmac");
  if (!hmac) return false;
  const message = [...params.entries()]
    .filter(([k]) => k !== "hmac" && k !== "signature")
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join("&");
  const digest = crypto.createHmac("sha256", secret).update(message).digest("hex");
  return safeEqual(digest, hmac);
}

function shopifyTokens(shop: string, d: Record<string, unknown>): TokenSet {
  return {
    access: String(d.access_token),
    refresh: (d.refresh_token as string) ?? null,
    expiresAt: inSeconds(d.expires_in),
    refreshExpiresAt: inSeconds(d.refresh_token_expires_in),
    scopes: String(d.scope ?? ""),
    account: shop,
  };
}

// ---------- shared ----------

export function authorizeUrl(p: Provider, o: { cred: Cred; redirectUri: string; state: string; shop?: string; challenge?: string }) {
  if (p === "shopify") {
    const q = form({ client_id: o.cred.clientId, scope: SCOPES.shopify.join(","), redirect_uri: o.redirectUri, state: o.state });
    return `https://${o.shop}/admin/oauth/authorize?${q}`;
  }
  if (p === "figma") {
    const q = form({
      client_id: o.cred.clientId, redirect_uri: o.redirectUri, scope: SCOPES.figma.join(","), state: o.state,
      response_type: "code", code_challenge: o.challenge!, code_challenge_method: "S256",
    });
    return `https://www.figma.com/oauth?${q}`;
  }
  const q = form({ client_id: o.cred.clientId, redirect_uri: o.redirectUri, scope: SCOPES.github.join(" "), state: o.state, allow_signup: "false" });
  return `https://github.com/login/oauth/authorize?${q}`;
}

/** Swaps the callback's code for tokens. Runs on the server only. */
export async function exchangeCode(p: Provider, o: { cred: Cred; code: string; redirectUri: string; shop?: string; verifier?: string }): Promise<TokenSet> {
  if (p === "shopify") {
    const d = await json(await fetch(`https://${o.shop}/admin/oauth/access_token`, {
      method: "POST", headers: FORM,
      body: form({ client_id: o.cred.clientId, client_secret: o.cred.secret, code: o.code, expiring: "1" }),
    }), "Shopify token exchange");
    return shopifyTokens(o.shop!, d);
  }
  if (p === "figma") {
    const d = await json(await fetch("https://api.figma.com/v1/oauth/token", {
      method: "POST",
      headers: { ...FORM, Authorization: `Basic ${Buffer.from(`${o.cred.clientId}:${o.cred.secret}`).toString("base64")}` },
      body: form({ redirect_uri: o.redirectUri, code: o.code, grant_type: "authorization_code", code_verifier: o.verifier! }),
    }), "Figma token exchange");
    const access = String(d.access_token);
    const me = await json(await fetch("https://api.figma.com/v1/me", { headers: { Authorization: `Bearer ${access}` } }), "Figma profile");
    return {
      access, refresh: (d.refresh_token as string) ?? null, expiresAt: inSeconds(d.expires_in),
      scopes: SCOPES.figma.join(","), account: String(me.handle ?? me.email ?? d.user_id_string ?? "Figma user"),
    };
  }
  const d = await json(await fetch("https://github.com/login/oauth/access_token", {
    method: "POST", headers: FORM,
    body: form({ client_id: o.cred.clientId, client_secret: o.cred.secret, code: o.code, redirect_uri: o.redirectUri }),
  }), "GitHub token exchange");
  if (d.error) throw new Error(`GitHub token exchange failed: ${d.error_description ?? d.error}`);
  const access = String(d.access_token);
  const me = await json(await fetch("https://api.github.com/user", {
    headers: { Authorization: `Bearer ${access}`, Accept: "application/vnd.github+json", "User-Agent": "vision-clone" },
  }), "GitHub profile");
  return {
    access, refresh: (d.refresh_token as string) ?? null, expiresAt: inSeconds(d.expires_in),
    refreshExpiresAt: inSeconds(d.refresh_token_expires_in), scopes: String(d.scope ?? ""), account: String(me.login),
  };
}

/** Gets a new access token with the stored refresh token. */
export async function refreshTokens(p: Provider, o: { cred: Cred; refresh: string; account: string }): Promise<Omit<TokenSet, "account" | "scopes"> & { scopes?: string }> {
  if (p === "shopify") {
    const d = await json(await fetch(`https://${o.account}/admin/oauth/access_token`, {
      method: "POST", headers: FORM,
      body: form({ client_id: o.cred.clientId, client_secret: o.cred.secret, grant_type: "refresh_token", refresh_token: o.refresh }),
    }), "Shopify token refresh");
    return shopifyTokens(o.account, d);
  }
  if (p === "figma") {
    const d = await json(await fetch("https://api.figma.com/v1/oauth/refresh", {
      method: "POST",
      headers: { ...FORM, Authorization: `Basic ${Buffer.from(`${o.cred.clientId}:${o.cred.secret}`).toString("base64")}` },
      body: form({ refresh_token: o.refresh }),
    }), "Figma token refresh");
    // Figma keeps the same refresh token.
    return { access: String(d.access_token), refresh: o.refresh, expiresAt: inSeconds(d.expires_in) };
  }
  const d = await json(await fetch("https://github.com/login/oauth/access_token", {
    method: "POST", headers: FORM,
    body: form({ client_id: o.cred.clientId, client_secret: o.cred.secret, grant_type: "refresh_token", refresh_token: o.refresh }),
  }), "GitHub token refresh");
  if (d.error) throw new Error(`GitHub token refresh failed: ${d.error_description ?? d.error}`);
  return {
    access: String(d.access_token), refresh: (d.refresh_token as string) ?? o.refresh,
    expiresAt: inSeconds(d.expires_in), refreshExpiresAt: inSeconds(d.refresh_token_expires_in),
  };
}

export function pkcePair() {
  const verifier = crypto.randomBytes(48).toString("base64url");
  const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}
