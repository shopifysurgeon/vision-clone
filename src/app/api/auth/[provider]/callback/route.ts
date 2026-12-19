import { NextResponse, type NextRequest } from "next/server";
import { currentUser } from "@/lib/session";
import { exchangeCode, isProvider, LABEL, normalizeShop, shopifyHmacOk, type Provider } from "@/lib/integrations/providers";
import { credentialById, saveConnection } from "@/lib/integrations/store";
import { baseUrl, callbackUrl, clearStateCookie, readStateCookie } from "@/lib/integrations/oauthState";

export const dynamic = "force-dynamic";

function done(req: NextRequest, provider: Provider, path: string, key: "connected" | "error", value: string) {
  const url = new URL(path, baseUrl(req));
  url.searchParams.set(key, value);
  const res = NextResponse.redirect(url);
  clearStateCookie(res, provider);
  return res;
}

/** Where Shopify, Figma and GitHub send the browser back. The code is swapped for a token here, on the server. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ provider: string }> }) {
  const { provider } = await params;
  if (!isProvider(provider)) return new NextResponse("Unknown provider", { status: 404 });
  const q = req.nextUrl.searchParams;

  let s;
  try {
    s = readStateCookie(req, provider, q.get("state"));
  } catch (e) {
    return done(req, provider, "/settings", "error", e instanceof Error ? e.message : String(e));
  }
  const fail = (msg: string) => done(req, provider, s.returnTo, "error", msg);

  if (q.get("error")) return fail(`${LABEL[provider]} sign-in was cancelled: ${q.get("error_description") ?? q.get("error")}`);
  const code = q.get("code");
  if (!code) return fail(`${LABEL[provider]} didn't send a sign-in code back.`);

  const me = await currentUser();
  if (me.id !== s.userId) return fail("The sign-in was started by someone else. Try again.");
  const cred = await credentialById(s.credentialId);
  if (!cred) return fail(`The ${LABEL[provider]} app registration was removed while signing in.`);

  if (provider === "shopify") {
    if (!shopifyHmacOk(q, cred.secret)) return fail("Shopify's reply couldn't be verified. Check the Client Secret in Settings.");
    if (normalizeShop(q.get("shop") ?? "") !== s.shop) return fail("Shopify answered for a different store than the one requested.");
  }

  try {
    const tokens = await exchangeCode(provider, { cred, code, redirectUri: callbackUrl(req, provider), shop: s.shop, verifier: s.verifier });
    const owner = provider === "figma" ? { userId: me.id } : { workspaceId: s.workspaceId! };
    await saveConnection(provider, owner, tokens, cred.id, me.id);
    return done(req, provider, s.returnTo, "connected", provider);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return fail(msg === "fetch failed" ? `Couldn't reach ${LABEL[provider]} to finish signing in. Check the connection and try again.` : msg);
  }
}
