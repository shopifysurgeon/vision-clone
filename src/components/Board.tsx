"use client";
import Link from "next/link";
import { useMemo, useOptimistic, useRef, useState, useTransition } from "react";
import { STATUSES, DISCIPLINES, PRIORITIES } from "@/lib/status";
import { moveTask, createTask } from "@/lib/actions";
import { Avatar, StatusPill } from "./Avatar";

export type Person = { id: string; name: string; color: string };
export type BoardTask = {
  key: string; title: string; status: string; priority: string; discipline: string; type: string;
  position: number; due: string | null; assignee: Person | null; prs: number; comments: number;
};

const fmt = (d: string) => new Date(d + "T12:00:00").toLocaleDateString(undefined, { month: "short", day: "numeric" });

export function Board({ slug, tasks, people }: { slug: string; tasks: BoardTask[]; people: Person[] }) {
  const [q, setQ] = useState("");
  const [disc, setDisc] = useState("");
  const [who, setWho] = useState("");
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [over, setOver] = useState<string | null>(null);
  const [, start] = useTransition();
  const [view, applyMove] = useOptimistic(tasks, (cur, m: { key: string; status: string; position: number }) =>
    cur.map((t) => (t.key === m.key ? { ...t, status: m.status, position: m.position } : t)));
  const dialog = useRef<HTMLDialogElement>(null);
  const today = new Date().toISOString().slice(0, 10);

  const shown = useMemo(() => view
    .filter((t) => (!q || `${t.key} ${t.title}`.toLowerCase().includes(q.toLowerCase())) && (!disc || t.discipline === disc) && (!who || t.assignee?.id === who))
    .sort((a, b) => a.position - b.position), [view, q, disc, who]);

  function drop(status: string, e: React.DragEvent) {
    e.preventDefault(); setOver(null);
    const key = e.dataTransfer.getData("text/plain");
    const t = view.find((x) => x.key === key);
    if (!t || t.status === status) return;
    const inCol = view.filter((x) => x.status === status);
    const position = inCol.length ? Math.max(...inCol.map((x) => x.position)) + 1 : 0;
    start(async () => { applyMove({ key, status, position }); await moveTask(key, status, position); });
  }

  return (
    <section>
      <div className="mb-4 flex flex-wrap items-center gap-2.5">
        <h2 className="mr-auto text-xl font-semibold">Tasks</h2>
        <input className="input w-56" placeholder="Search tasks" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search tasks" />
        <select className="input" value={disc} onChange={(e) => setDisc(e.target.value)} aria-label="Discipline">
          <option value="">All disciplines</option>{DISCIPLINES.map((d) => <option key={d}>{d}</option>)}
        </select>
        <select className="input" value={who} onChange={(e) => setWho(e.target.value)} aria-label="Assignee">
          <option value="">Anyone</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <button className="btn-dark" onClick={() => dialog.current?.showModal()}>+ New task</button>
      </div>

      <div className="flex items-start gap-3 overflow-x-auto pb-2">
        {STATUSES.map((s) => {
          const list = shown.filter((t) => t.status === s.id);
          const collapsed = "collapsed" in s && s.collapsed && !open[s.id];
          const dnd = {
            onDragOver: (e: React.DragEvent) => { e.preventDefault(); setOver(s.id); },
            onDragLeave: () => setOver(null),
            onDrop: (e: React.DragEvent) => drop(s.id, e),
          };
          if (collapsed) return (
            <button key={s.id} {...dnd} onClick={() => setOpen({ ...open, [s.id]: true })} title={`Show ${s.name}`}
              className={`flex min-h-72 w-[52px] shrink-0 flex-col items-center gap-3 rounded-xl bg-soft pt-4 ${over === s.id ? "outline-2 outline-dashed outline-acc" : ""}`}>
              <span className="rotate-180 text-[13px] font-semibold [writing-mode:vertical-rl]">{s.name}</span>
              <b className="text-sm">{list.length}</b>
            </button>
          );
          return (
            <div key={s.id} {...dnd} className={`min-h-72 w-[280px] shrink-0 rounded-xl bg-soft p-2.5 ${over === s.id ? "outline-2 outline-dashed outline-acc" : ""}`}>
              <div className="mx-1 mb-2.5 flex items-center gap-2 text-[13px]">
                <StatusPill name={s.name} color={s.color} /> {list.length}
                {"collapsed" in s && <button className="ml-auto text-mute hover:text-ink" onClick={() => setOpen({ ...open, [s.id]: false })}>Hide</button>}
              </div>
              {list.map((t) => (
                <Link key={t.key} href={`/tasks/${t.key}`} draggable onDragStart={(e) => e.dataTransfer.setData("text/plain", t.key)}
                  className="mb-2 block rounded-[10px] border border-line bg-card p-3 transition hover:-translate-y-px focus-visible:ring-2 focus-visible:ring-acc">
                  <div className="flex items-center justify-between text-[13px] text-mute">
                    <span>{t.type === "bug" ? "Bug · " : ""}{t.key}</span><Avatar user={t.assignee} />
                  </div>
                  <h3 className="my-1.5 text-[15px] font-medium leading-snug">{t.title}</h3>
                  <div className="flex flex-wrap items-center gap-2 text-[13px] text-mute">
                    <span className={t.priority === "P0" || t.priority === "P1" ? "font-semibold text-acc" : ""}>{t.priority}</span>
                    <span>{t.discipline}</span>
                    {t.due && <span className={t.due < today && t.status !== "done" ? "text-acc" : ""}>{fmt(t.due)}</span>}
                    {t.prs > 0 && <span>{t.prs} PR</span>}
                    {t.comments > 0 && <span>{t.comments} comments</span>}
                  </div>
                </Link>
              ))}
              {!list.length && <p className="py-5 text-center text-sm text-mute">Nothing here</p>}
            </div>
          );
        })}
      </div>

      <dialog ref={dialog} className="m-auto w-[min(460px,92vw)] rounded-2xl border border-line bg-card p-5 text-ink backdrop:bg-black/40">
        <form action={async (f) => { await createTask(slug, f); dialog.current?.close(); }} className="grid gap-2.5">
          <h3 className="text-lg font-semibold">New task</h3>
          <input name="title" className="input" placeholder="Title" required />
          <textarea name="description" className="input" rows={4} placeholder="Description, Figma links, notes" />
          <div className="flex flex-wrap gap-2">
            <select name="priority" className="input" defaultValue="P2">{PRIORITIES.map((p) => <option key={p}>{p}</option>)}</select>
            <select name="discipline" className="input">{DISCIPLINES.map((d) => <option key={d}>{d}</option>)}</select>
            <input name="due" type="date" className="input" aria-label="Due date" />
          </div>
          <div className="flex gap-2"><button className="btn-dark">Create</button><button type="button" className="btn" onClick={() => dialog.current?.close()}>Cancel</button></div>
        </form>
      </dialog>
    </section>
  );
}
