import { db } from "@/lib/db";
import { currentUser } from "@/lib/session";
import { Banner, ConnectionCard, CredentialForm, siteUrl } from "@/components/Integrations";
import { findConnection } from "@/lib/integrations/store";
import { canManageApps } from "@/lib/integrations/access";
import { PROVIDERS } from "@/lib/integrations/providers";

export const dynamic = "force-dynamic";

export default async function SettingsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const me = await currentUser();
  const base = await siteUrl();
  const [creds, figma, workspaces, manager] = await Promise.all([
    db.appCredential.findMany({ where: { workspaceId: null } }),
    findConnection("figma", { userId: me.id }),
    db.workspace.findMany({ orderBy: { name: "asc" } }),
    canManageApps(me.id),
  ]);
  const saved = (p: string) => creds.find((c) => c.provider === p) ?? null;
  return (
    <div className="mx-auto max-w-3xl">
      <h1 className="mb-1 text-3xl font-bold">Settings</h1>
      <p className="mb-5 text-mute">Signed in as {me.name}.</p>
      <Banner sp={sp} />

      <h2 className="mb-2 mt-6 text-lg font-semibold">Your accounts</h2>
      <ConnectionCard
        provider="figma" title="Figma"
        description="Lets the build chat read the Figma frames linked on a task, using your own Figma access."
        conn={figma} ready={!!saved("figma")} startHref="/api/auth/figma/start?return=/settings"
      />

      <h2 className="mb-2 mt-8 text-lg font-semibold">Client workspaces</h2>
      <p className="mb-3 text-sm text-mute">Each workspace connects its own Shopify store and GitHub repo.</p>
      <ul className="box divide-y divide-line p-0">
        {workspaces.map((w) => (
          <li key={w.id}><a className="flex justify-between px-4 py-3 hover:bg-soft" href={`/w/${w.slug}/settings`}><span>{w.name}</span><span className="text-mute">Connections →</span></a></li>
        ))}
      </ul>

      <h2 className="mb-1 mt-8 text-lg font-semibold">App registrations</h2>
      <p className="mb-3 text-sm text-mute">
        Done once by a lead. Register Vision Clone with each service, then paste its Client ID and Secret here.
        Secrets are encrypted on this server and never sent to the browser.
      </p>
      {manager ? (
        <div className="grid gap-3">
          {PROVIDERS.map((p) => <CredentialForm key={p} provider={p} base={base} saved={saved(p)} />)}
        </div>
      ) : (
        <p className="text-sm text-mute">Ask a lead or admin to set these up.</p>
      )}
    </div>
  );
}
