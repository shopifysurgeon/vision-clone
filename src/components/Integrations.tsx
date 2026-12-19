import { headers } from "next/headers";
import { disconnect, removeAppCredential, saveAppCredential } from "@/lib/integrations/actions";
import { LABEL, SCOPES, type Provider } from "@/lib/integrations/providers";

/** The address providers send people back to, as this page was reached (or APP_URL). */
export async function siteUrl() {
  if (process.env.APP_URL) return process.env.APP_URL.replace(/\/+$/, "");
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https");
  return `${proto}://${host}`;
}

export function Banner({ sp }: { sp: Record<string, string | string[] | undefined> }) {
  const error = typeof sp.error === "string" ? sp.error : null;
  const connected = typeof sp.connected === "string" ? sp.connected : null;
  const saved = typeof sp.saved === "string" ? sp.saved : null;
  if (error) return <p role="alert" className="mb-4 rounded-lg border border-acc/40 bg-acc/10 px-4 py-3 text-sm">{error}</p>;
  const name = (p: string) => LABEL[p as Provider] ?? p;
  if (connected) return <p role="status" className="mb-4 rounded-lg border border-line bg-soft px-4 py-3 text-sm">{name(connected)} is connected.</p>;
  if (saved) return <p role="status" className="mb-4 rounded-lg border border-line bg-soft px-4 py-3 text-sm">{saved === "repo" ? "Theme repo saved." : saved === "themeaccess" ? "Theme Access password updated." : `${name(saved)} app details saved.`}</p>;
  return null;
}

function Copy({ label, value }: { label: string; value: string }) {
  return (
    <div className="mt-1 text-sm">
      <span className="text-mute">{label}: </span>
      <code className="select-all break-all rounded bg-soft px-1">{value}</code>
    </div>
  );
}

const PORTAL: Record<Provider, { url: string; name: string }> = {
  shopify: { url: "https://dev.shopify.com/dashboard", name: "Shopify Dev Dashboard" },
  figma: { url: "https://www.figma.com/developers/apps", name: "Figma: My apps" },
  github: { url: "https://github.com/settings/developers", name: "GitHub: OAuth apps" },
};

/** Client ID and Secret form, with the values to paste into the provider's portal. */
export function CredentialForm({ provider, base, saved, workspace }: {
  provider: Provider; base: string; saved: { clientId: string } | null; workspace?: string;
}) {
  return (
    <section className="box" aria-labelledby={`cred-${provider}`}>
      <div className="flex items-baseline justify-between gap-3">
        <h3 id={`cred-${provider}`} className="font-semibold">{workspace ? "This store's own Shopify app" : `${LABEL[provider]} app`}</h3>
        <span className="text-sm text-mute">{saved ? "Saved" : "Not set up"}</span>
      </div>
      <p className="mt-1 text-sm text-mute">
        Register the app in <a className="underline" href={PORTAL[provider].url} target="_blank" rel="noreferrer">{PORTAL[provider].name}</a> with these values:
      </p>
      {provider === "shopify" && <Copy label="App URL" value={`${base}/api/auth/shopify/start`} />}
      <Copy label={provider === "shopify" ? "Allowed redirection URL" : provider === "github" ? "Authorization callback URL" : "Redirect URL"} value={`${base}/api/auth/${provider}/callback`} />
      {provider === "github" && <Copy label="Homepage URL" value={base} />}
      <Copy label="Scopes" value={SCOPES[provider].join(provider === "shopify" ? "," : " ")} />
      <form action={saveAppCredential} className="mt-3 grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
        <input type="hidden" name="provider" value={provider} />
        {workspace && <input type="hidden" name="workspace" value={workspace} />}
        <label className="grid gap-1 text-sm">
          <span className="text-mute">Client ID</span>
          <input className="input" name="clientId" defaultValue={saved?.clientId ?? ""} autoComplete="off" required />
        </label>
        <label className="grid gap-1 text-sm">
          <span className="text-mute">Client Secret{saved ? " (leave blank to keep)" : ""}</span>
          <input className="input" name="secret" type="password" autoComplete="new-password" required={!saved} />
        </label>
        <button className="btn-dark self-end">Save</button>
      </form>
      {saved && (
        <form action={removeAppCredential} className="mt-2">
          <input type="hidden" name="provider" value={provider} />
          {workspace && <input type="hidden" name="workspace" value={workspace} />}
          <button className="text-sm text-mute underline">Remove</button>
        </form>
      )}
    </section>
  );
}

type Conn = { account: string; createdAt: Date; connectedBy: { name: string } | null; expiresAt: Date | null; refreshExpiresAt: Date | null } | null;

/** Shows a connection and its Connect, Reconnect and Disconnect buttons. */
export function ConnectionCard({ provider, title, description, conn, startHref, workspace, ready, canEdit = true, children }: {
  provider: Provider; title: string; description: string; conn: Conn; startHref: string; workspace?: string; ready: boolean; canEdit?: boolean;
  children?: React.ReactNode;
}) {
  const fmt = (d: Date) => d.toLocaleDateString("en", { day: "numeric", month: "short", year: "numeric" });
  return (
    <section className="box" aria-labelledby={`conn-${provider}`}>
      <div className="flex items-baseline justify-between gap-3">
        <h3 id={`conn-${provider}`} className="font-semibold">{title}</h3>
        <span className={`text-sm ${conn ? "font-medium text-ink" : "text-mute"}`}>{conn ? "Connected" : "Not connected"}</span>
      </div>
      <p className="mt-1 text-sm text-mute">{description}</p>
      {conn && (
        <p className="mt-2 text-sm">
          <strong>{conn.account}</strong>
          <span className="text-mute"> · connected {fmt(conn.createdAt)}{conn.connectedBy ? ` by ${conn.connectedBy.name}` : ""}</span>
          {conn.refreshExpiresAt && <span className="text-mute"> · reconnect before {fmt(conn.refreshExpiresAt)}</span>}
        </p>
      )}
      {!ready && <p className="mt-2 text-sm text-mute">Add the {LABEL[provider]} Client ID and Secret in <a className="underline" href="/settings">Settings</a> first.</p>}
      {canEdit && <div className="mt-3 flex flex-wrap items-end gap-2">
        {children ?? (ready && <a className="btn-dark" href={startHref}>{conn ? "Reconnect" : `Connect ${LABEL[provider]}`}</a>)}
        {conn && (
          <form action={disconnect}>
            <input type="hidden" name="provider" value={provider} />
            {workspace && <input type="hidden" name="workspace" value={workspace} />}
            <button className="btn">Disconnect</button>
          </form>
        )}
      </div>}
    </section>
  );
}
