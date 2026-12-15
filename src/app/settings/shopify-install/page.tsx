import { db } from "@/lib/db";
import { normalizeShop } from "@/lib/integrations/providers";

export const dynamic = "force-dynamic";

/** Shopify's install link doesn't say which client it is for, so ask once. */
export default async function ShopifyInstallPage({ searchParams }: { searchParams: Promise<{ shop?: string }> }) {
  const shop = normalizeShop((await searchParams).shop ?? "");
  const workspaces = await db.workspace.findMany({ orderBy: { name: "asc" } });
  if (!shop) return <p className="text-mute">That isn&apos;t a myshopify.com store address.</p>;
  return (
    <div className="mx-auto max-w-xl">
      <h1 className="mb-2 text-2xl font-bold">Which workspace is {shop} for?</h1>
      <p className="mb-4 text-mute">Pick the client workspace. Shopify will ask you to approve access next.</p>
      <ul className="box divide-y divide-line p-0">
        {workspaces.map((w) => (
          <li key={w.id}>
            <a className="flex justify-between px-4 py-3 hover:bg-soft"
               href={`/api/auth/shopify/start?workspace=${encodeURIComponent(w.slug)}&shop=${encodeURIComponent(shop)}`}>
              <span>{w.name}</span><span className="text-mute">Connect →</span>
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}
