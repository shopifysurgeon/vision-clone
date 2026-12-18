import { NextResponse, type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { currentUser } from "@/lib/session";
import { canManageWorkspace } from "@/lib/integrations/access";
import { authorizeUrl, isProvider, LABEL, normalizeShop, pkcePair, SCOPE_OF, shopifyHmacOk } from "@/lib/integrations/providers";
import { allShopifyCredentials, getCredential } from "@/lib/integrations/store";
import { callbackUrl, newState, safeReturn, setStateCookie } from "@/lib/integrations/oauthState";

export const dynamic = "force-dynamic";

function back(req: NextRequest, path: string, error: string) {
  const url = new URL(path, req.nextUrl.origin);
  url.searchParams.set("error", error);
  return NextResponse.redirect(url);
}

/**
 * Starts a sign-in. Called from the Connect buttons, and by Shopify itself when someone
 * opens the app's install link (then it carries shop, hmac and timestamp instead of a workspace).
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ provider: string }> }) {
  const { provider } = await params;
  if (!isProvider(provider)) return new NextResponse("Unknown provider", { status: 404 });
  const q = req.nextUrl.searchParams;
  const me = await currentUser();
  let returnTo = safeReturn(q.get("return"), "/settings");

  let workspaceId: string | undefined;
  let shop: string | undefined;
  let cred: Awaited<ReturnType<typeof getCredential>> = null;

  if (provider === "shopify" && q.get("hmac")) {
    // Opened from Shopify's install link. Work out which of our Shopify apps signed it.
    const s = normalizeShop(q.get("shop") ?? "");
    if (!s) return back(req, returnTo, "That isn't a myshopify.com store address.");
    const match = (await allShopifyCredentials()).find((c) => shopifyHmacOk(q, c.secret));
    if (!match) return back(req, returnTo, "Shopify's install request couldn't be verified. Check the Client Secret in Settings.");
    shop = s;
    cred = match;
    const known = await db.connection.findFirst({ where: { provider: "shopify", account: s } });
    workspaceId = match.workspaceId ?? known?.workspaceId ?? undefined;
    if (!workspaceId) {
      const only = await db.workspace.findMany({ take: 2 });
      if (only.length === 1) workspaceId = only[0].id;
      else return NextResponse.redirect(new URL(`/settings/shopify-install?shop=${encodeURIComponent(s)}`, req.nextUrl.origin));
    }
  } else if (SCOPE_OF[provider] === "workspace") {
    const ws = await db.workspace.findUnique({ where: { slug: q.get("workspace") ?? "" } });
    if (!ws) return back(req, returnTo, "Pick a workspace first.");
    workspaceId = ws.id;
    returnTo = safeReturn(q.get("return"), `/w/${ws.slug}/settings`);
    if (provider === "shopify") {
      const s = normalizeShop(q.get("shop") ?? "");
      if (!s) return back(req, returnTo, "Enter the store's myshopify.com address, e.g. northwind.myshopify.com.");
      shop = s;
    }
  }

  if (workspaceId) {
    if (!(await canManageWorkspace(me.id, workspaceId))) return back(req, returnTo, "Only a lead or admin of this workspace can connect it.");
    const ws = await db.workspace.findUniqueOrThrow({ where: { id: workspaceId } });
    if (!q.get("return")) returnTo = `/w/${ws.slug}/settings`;
  }

  cred ??= await getCredential(provider, workspaceId);
  if (!cred) return back(req, "/settings", `Add the ${LABEL[provider]} Client ID and Secret here first.`);

  const state = newState();
  const pkce = provider === "figma" ? pkcePair() : null;
  const res = NextResponse.redirect(
    authorizeUrl(provider, { cred, redirectUri: callbackUrl(req, provider), state, shop, challenge: pkce?.challenge }),
  );
  setStateCookie(res, { state, provider, credentialId: cred.id, userId: me.id, workspaceId, shop, verifier: pkce?.verifier, returnTo });
  return res;
}
