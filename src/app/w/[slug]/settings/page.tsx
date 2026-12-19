import { notFound } from "next/navigation";
import Link from "next/link";
import { db } from "@/lib/db";
import { currentUser } from "@/lib/session";
import { Banner, ConnectionCard, CredentialForm, siteUrl } from "@/components/Integrations";
import { findConnection, getCredential } from "@/lib/integrations/store";
import { canManageWorkspace } from "@/lib/integrations/access";
import { setThemeAccess, setWorkspaceRepo } from "@/lib/integrations/actions";

export const dynamic = "force-dynamic";

export default async function WorkspaceSettings({ params, searchParams }: {
  params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ slug }, sp] = await Promise.all([params, searchParams]);
  const ws = await db.workspace.findUnique({ where: { slug } });
  if (!ws) notFound();
  const me = await currentUser();
  const base = await siteUrl();
  const [manager, shopify, github, shopifyApp, githubApp, ownShopifyApp] = await Promise.all([
    canManageWorkspace(me.id, ws.id),
    findConnection("shopify", { workspaceId: ws.id }),
    findConnection("github", { workspaceId: ws.id }),
    getCredential("shopify", ws.id),
    getCredential("github", ws.id),
    db.appCredential.findFirst({ where: { provider: "shopify", workspaceId: ws.id } }),
  ]);
  const ret = encodeURIComponent(`/w/${ws.slug}/settings`);

  return (
    <div className="mx-auto max-w-3xl">
      <p className="text-sm text-mute"><Link className="underline" href={`/w/${ws.slug}`}>{ws.name}</Link> / Settings</p>
      <h1 className="mb-5 mt-1 text-3xl font-bold">Connections</h1>
      <Banner sp={sp} />
      {!manager && <p className="mb-4 text-sm text-mute">Only a lead or admin of {ws.name} can change these.</p>}

      <div className="grid gap-3">
        <ConnectionCard
          provider="shopify" title="Shopify store" workspace={ws.slug} conn={shopify} ready={!!shopifyApp} canEdit={manager} startHref=""
          description="The client store this workspace builds for. Used for theme previews and reading the live theme."
        >
          {shopifyApp && (
            <form action="/api/auth/shopify/start" method="get" className="flex flex-wrap items-end gap-2">
              <input type="hidden" name="workspace" value={ws.slug} />
              <input type="hidden" name="return" value={`/w/${ws.slug}/settings`} />
              <label className="grid gap-1 text-sm">
                <span className="text-mute">Store address</span>
                <input className="input w-72" name="shop" placeholder="store-name.myshopify.com" defaultValue={shopify?.account ?? ""} required
                       pattern="[A-Za-z0-9][A-Za-z0-9\-]*(\.myshopify\.com)?" title="The store's myshopify.com address, not its custom domain" />
              </label>
              <button className="btn-dark">{shopify ? "Reconnect" : "Connect Shopify store"}</button>
            </form>
          )}
        </ConnectionCard>

        <ConnectionCard
          provider="github" title="GitHub" workspace={ws.slug} conn={github} ready={!!githubApp} canEdit={manager}
          startHref={`/api/auth/github/start?workspace=${encodeURIComponent(ws.slug)}&return=${ret}`}
          description="Lets the build chat clone the theme repo, push task branches and open pull requests."
        />

        <section className="box" aria-labelledby="ta-h">
          <h3 id="ta-h" className="font-semibold">Theme Access password</h3>
          <p className="mt-1 text-sm text-mute">
            Lets the build chat create draft (unpublished) themes on the store and push code to them. It never touches the live theme.
            In the Shopify admin install the free <b>Theme Access</b> app, create a password for Vision and paste it here (it starts with <code>shptka_</code>).
          </p>
          <p className="mt-2 text-sm">Status: {ws.themeAccessEnc ? <b>saved</b> : <span className="text-mute">not set</span>}</p>
          <form action={setThemeAccess} className="mt-3 flex flex-wrap items-end gap-2">
            <input type="hidden" name="workspace" value={ws.slug} />
            <input className="input w-72" name="password" type="password" autoComplete="off" aria-label="Theme Access password" placeholder={ws.themeAccessEnc ? "Paste a new one to replace it" : "shptka_…"} disabled={!manager} />
            <button className="btn" disabled={!manager}>Save</button>
            {ws.themeAccessEnc && <button className="btn" name="remove" value="1" disabled={!manager}>Remove</button>}
          </form>
        </section>

        <section className="box" aria-labelledby="repo-h">
          <h3 id="repo-h" className="font-semibold">Theme repo</h3>
          <p className="mt-1 text-sm text-mute">The repo the build chat works in, as owner/name.</p>
          <form action={setWorkspaceRepo} className="mt-3 flex flex-wrap items-end gap-2">
            <input type="hidden" name="workspace" value={ws.slug} />
            <input className="input w-72" name="repo" aria-label="Theme repo" defaultValue={ws.repo ?? ""} placeholder="owner/store-theme" disabled={!manager} />
            <button className="btn" disabled={!manager}>Save</button>
          </form>
        </section>

        {manager && (
          <details className="mt-2">
            <summary className="cursor-pointer text-sm text-mute">Advanced: a Shopify app just for this store</summary>
            <p className="my-2 text-sm text-mute">
              A Shopify app with custom distribution installs on one store only. For a client store, make one in the Dev Dashboard,
              choose Custom distribution with this store&apos;s address, and save its details here. Dev stores can use the shared app.
            </p>
            <CredentialForm provider="shopify" base={base} workspace={ws.slug} saved={ownShopifyApp} />
          </details>
        )}
      </div>
    </div>
  );
}
