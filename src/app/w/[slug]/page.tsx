import { notFound } from "next/navigation";
import Link from "next/link";
import { db } from "@/lib/db";
import { Board, type BoardTask } from "@/components/Board";

export const dynamic = "force-dynamic";

export default async function WorkspacePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ws = await db.workspace.findUnique({
    where: { slug },
    include: {
      members: { include: { user: true } },
      tasks: {
        orderBy: [{ position: "asc" }, { createdAt: "desc" }],
        include: { assignee: true, _count: { select: { pullRequests: true, activity: { where: { kind: "comment" } } } } },
      },
    },
  });
  if (!ws) notFound();
  const tasks: BoardTask[] = ws.tasks.map((t) => ({
    key: t.key, title: t.title, status: t.status, priority: t.priority, discipline: t.discipline, type: t.type,
    position: t.position, due: t.dueDate?.toISOString().slice(0, 10) ?? null,
    assignee: t.assignee ? { id: t.assignee.id, name: t.assignee.name, color: t.assignee.color } : null,
    prs: t._count.pullRequests, comments: t._count.activity,
  }));
  const people = ws.members.map((m) => ({ id: m.user.id, name: m.user.name, color: m.user.color }));
  return (
    <>
      <section className="mb-5 rounded-2xl border border-line bg-card px-6 py-5">
        <div className="flex items-start justify-between gap-4">
          <h1 className="text-3xl font-bold leading-tight">{ws.name}</h1>
          <Link href={`/w/${ws.slug}/settings`} className="btn">Connections</Link>
        </div>
        <p className="mt-1 text-mute">{ws.members.length} members · {ws.description}</p>
        {ws.repo && <p className="mt-1 text-sm text-mute">Build chat repo: <code>{ws.repo}</code></p>}
      </section>
      <Board slug={ws.slug} tasks={tasks} people={people} />
    </>
  );
}
