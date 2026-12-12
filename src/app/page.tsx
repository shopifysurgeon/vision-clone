import { redirect } from "next/navigation";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

export default async function Home() {
  const ws = await db.workspace.findFirst({ orderBy: { createdAt: "asc" } });
  if (ws) redirect(`/w/${ws.slug}`);
  return <p className="text-mute">No workspaces yet. Run <code>npm run setup</code> to load sample data.</p>;
}
