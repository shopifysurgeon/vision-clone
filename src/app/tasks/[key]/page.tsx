import Link from "next/link";
import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { statusOf } from "@/lib/status";
import { Avatar, StatusPill } from "@/components/Avatar";
import { VisionPanel } from "@/components/VisionPanel";
import { BuildPanel } from "@/components/BuildPanel";
import { TaskActions, AssigneePicker, ReviewerPicker, CommentBox, Description, UnlinkButton } from "@/components/TaskControls";

export const dynamic = "force-dynamic";

const ago = (d: Date) => {
  const s = (Date.now() - d.getTime()) / 1000;
  if (s < 60) return "just now";
  for (const [n, u] of [[604800, "w"], [86400, "d"], [3600, "h"], [60, "m"]] as const) if (s >= n) return `${Math.floor(s / n)}${u} ago`;
  return "";
};

export default async function TaskPage({ params, searchParams }: { params: Promise<{ key: string }>; searchParams: Promise<{ order?: string; only?: string }> }) {
  const { key } = await params;
  const sp = await searchParams;
  const newest = sp.order === "newest";
  const onlyComments = sp.only === "comments";
  const t = await db.task.findUnique({
    where: { key },
    include: {
      workspace: { include: { members: { include: { user: true } } } },
      assignee: true, reviewers: { include: { user: true } }, pullRequests: { orderBy: { number: "desc" } }, plans: true,
      activity: { include: { actor: true }, orderBy: { createdAt: newest ? "desc" : "asc" }, where: onlyComments ? { kind: "comment" } : {} },
      linksFrom: { include: { to: true } }, linksTo: { include: { from: true } },
    },
  });
  if (!t) notFound();
  const s = statusOf(t.status);
  const people = t.workspace.members.map((m) => ({ id: m.user.id, name: m.user.name, color: m.user.color }));
  const links = [...t.linksFrom.map((l) => l.to), ...t.linksTo.map((l) => l.from)];
  const q = (o: Record<string, string | undefined>) => "?" + new URLSearchParams(Object.entries({ order: sp.order, only: sp.only, ...o }).filter(([, v]) => v) as [string, string][]);

  return (
    <div>
      <Link href={`/w/${t.workspace.slug}`} className="text-sm text-mute hover:text-ink">← Back to tasks</Link>
      <div className="mt-3 grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <h1 className="text-3xl font-bold leading-tight">{t.title}</h1>
            <TaskActions taskKey={t.key} status={t.status} />
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
            <b>{t.key}</b><StatusPill name={s.name} color={s.color} />
            <span className={`rounded-md px-2 py-0.5 ${["P0", "P1"].includes(t.priority) ? "bg-acc/10 text-acc" : "bg-soft"}`}>{t.priority}</span>
            <span className="rounded-md bg-soft px-2 py-0.5">{t.type === "bug" ? "Bug" : "Feature"}</span>
            <span className="rounded-md bg-soft px-2 py-0.5">{t.discipline}</span>
            <span className="rounded-md bg-soft px-2 py-0.5">{t.workspace.name}</span>
          </div>
          <p className="mt-2 text-sm text-mute">Created {t.createdAt.toLocaleDateString(undefined, { dateStyle: "medium" })}{t.dueDate && ` · due ${t.dueDate.toLocaleDateString(undefined, { dateStyle: "medium" })}`}</p>

          <Description taskKey={t.key} text={t.description} />

          <div className="box mt-4">
            <div className="label">Plans</div>
            {t.plans.length ? t.plans.map((p) => <div key={p.id}><code className="rounded border border-line px-2 py-0.5 text-sm">{p.path}</code> <span className="text-sm text-mute">drafted by the build chat</span></div>)
              : <p className="text-sm text-mute">No plans yet. Ask the build chat for a plan and it lands here as a draft.</p>}
          </div>

          <div className="box mt-4">
            <div className="mb-2 flex flex-wrap items-center gap-3">
              <h2 className="mr-auto font-semibold">Activity <span className="text-mute">{t.activity.length}</span></h2>
              <Link className="text-sm text-mute hover:text-ink" href={q({ only: onlyComments ? undefined : "comments" })}>{onlyComments ? "☑" : "☐"} only comments</Link>
              <Link className="text-sm text-mute hover:text-ink" href={q({ order: newest ? undefined : "newest" })}>{newest ? "newest first" : "oldest first"}</Link>
            </div>
            {t.activity.map((a) => (
              <div key={a.id} className="flex gap-2.5 border-t border-line py-2.5 text-sm first:border-0">
                {a.actor ? <Avatar user={a.actor} /> : <span className="grid size-6 shrink-0 place-items-center rounded-full bg-acc text-[11px] font-semibold text-white">V</span>}
                <div className="min-w-0">
                  <b>{a.actor?.name ?? a.actorName ?? "Vision"}</b>{a.kind !== "comment" && <> {a.body}</>} <span className="text-mute">· {ago(a.createdAt)}</span>
                  {a.kind === "comment" && <p className="mt-1 whitespace-pre-wrap">{a.body}</p>}
                </div>
              </div>
            ))}
            <CommentBox taskKey={t.key} />
          </div>
        </div>

        <aside className="grid content-start gap-3.5">
          <div className="box"><div className="label">Assignee</div><AssigneePicker taskKey={t.key} value={t.assigneeId} people={people} /></div>
          <div className="box">
            <div className="label">Reviewers ({t.reviewers.length})</div>
            {t.reviewers.map((r) => <div key={r.userId} className="mb-1.5 flex items-center gap-2 text-sm"><Avatar user={r.user} />{r.user.name}</div>)}
            <ReviewerPicker taskKey={t.key} people={people} current={t.reviewers.map((r) => r.userId)} />
          </div>
          <div className="box">
            <div className="label">Linked tasks ({links.length})</div>
            {links.map((l) => { const ls = statusOf(l.status); return (
              <div key={l.id} className="mb-2 text-sm">
                <div className="flex items-start gap-2"><Link href={`/tasks/${l.key}`} className="text-acc">{l.key}</Link><span className="flex-1">{l.title}</span><UnlinkButton taskKey={t.key} other={l.key} /></div>
                <StatusPill name={ls.name} color={ls.color} />
              </div>); })}
            {!links.length && <p className="text-sm text-mute">None. Write &ldquo;link:&rdquo; and a task key in a comment.</p>}
          </div>
          <div className="box">
            <div className="label">Pull requests ({t.pullRequests.length})</div>
            {t.pullRequests.map((p) => (
              <a key={p.id} href={p.url} target="_blank" rel="noreferrer" className="mb-2.5 block text-sm hover:underline">
                <span className={`mr-1.5 rounded px-1.5 text-xs ${p.state === "closed" ? "bg-acc/10 text-acc" : p.state === "merged" ? "bg-purple-500/10 text-purple-600" : "bg-green-600/10 text-green-700"}`}>{p.state}</span>
                <span className="text-mute">{p.repo}#{p.number}</span><br />
                <span className={p.state === "closed" ? "text-mute line-through" : ""}>{p.title}</span>
              </a>
            ))}
            {!t.pullRequests.length && <p className="text-sm text-mute">No pull requests linked. PRs with {t.key} in the title link here.</p>}
          </div>
          <div className="box text-sm">
            <div className="label">Details</div>
            <p>Release: {t.release ?? "No release"}</p>
            <p>Estimate: {t.estimate ? `${t.estimate} h` : "Not set"}</p>
          </div>
        </aside>
      </div>
      <VisionPanel taskKey={t.key} buildSlot={<BuildPanel taskKey={t.key} />} />
    </div>
  );
}
