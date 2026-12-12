"use client";
import { useState, useTransition } from "react";
import { moveTask, setAssignee, toggleReviewer, addComment, updateDescription, unlinkTask } from "@/lib/actions";
import type { Person } from "./Board";

export function TaskActions({ taskKey, status }: { taskKey: string; status: string }) {
  const [pending, start] = useTransition();
  const go = (s: string) => start(() => moveTask(taskKey, s));
  return (
    <div className="flex flex-wrap gap-2">
      {status === "todo" || status === "backlog" ? <button className="btn" disabled={pending} onClick={() => go("prog")}>Start</button> : null}
      {status !== "rfr" && status !== "done" && <button className="btn" disabled={pending} onClick={() => go("rfr")}>Send for review</button>}
      {status === "blocked" ? <button className="btn" disabled={pending} onClick={() => go("prog")}>Unblock</button>
        : <button className="btn" disabled={pending} onClick={() => go("blocked")}>Block</button>}
      {status !== "done" && <button className="btn" disabled={pending} onClick={() => go("done")}>Mark done</button>}
    </div>
  );
}

export function AssigneePicker({ taskKey, value, people }: { taskKey: string; value: string | null; people: Person[] }) {
  const [pending, start] = useTransition();
  return (
    <select className="input w-full" disabled={pending} value={value ?? ""} aria-label="Assignee"
      onChange={(e) => start(() => setAssignee(taskKey, e.target.value || null))}>
      <option value="">Unassigned</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
    </select>
  );
}

export function ReviewerPicker({ taskKey, people, current }: { taskKey: string; people: Person[]; current: string[] }) {
  const [pending, start] = useTransition();
  return (
    <select className="input mt-1 w-full text-sm" disabled={pending} value="" aria-label="Add or remove reviewer"
      onChange={(e) => e.target.value && start(() => toggleReviewer(taskKey, e.target.value))}>
      <option value="">Add or remove a reviewer</option>
      {people.map((p) => <option key={p.id} value={p.id}>{current.includes(p.id) ? "✓ " : ""}{p.name}</option>)}
    </select>
  );
}

export function UnlinkButton({ taskKey, other }: { taskKey: string; other: string }) {
  const [pending, start] = useTransition();
  return <button aria-label={`Unlink ${other}`} className="text-mute hover:text-acc" disabled={pending} onClick={() => start(() => unlinkTask(taskKey, other))}>✕</button>;
}

export function CommentBox({ taskKey }: { taskKey: string }) {
  const [text, setText] = useState("");
  const [pending, start] = useTransition();
  return (
    <form className="mt-3 grid gap-2" onSubmit={(e) => { e.preventDefault(); const v = text; start(async () => { await addComment(taskKey, v); setText(""); }); }}>
      <textarea className="input" rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder="Add a comment. Write link: NWS-12 to link a task." />
      <div><button className="btn-dark" disabled={pending || !text.trim()}>Comment</button></div>
    </form>
  );
}

export function Description({ taskKey, text }: { taskKey: string; text: string }) {
  const [editing, setEditing] = useState(false);
  const [val, setVal] = useState(text);
  const [pending, start] = useTransition();
  const parts = text.split(/(https?:\/\/\S+)/g);
  return (
    <div className="box mt-4">
      <div className="mb-2 flex items-center"><span className="label mb-0 mr-auto">Description</span>
        {!editing && <button className="text-sm text-mute hover:text-ink" onClick={() => setEditing(true)}>Edit</button>}</div>
      {editing ? (
        <div className="grid gap-2">
          <textarea className="input" rows={6} value={val} onChange={(e) => setVal(e.target.value)} />
          <div className="flex gap-2">
            <button className="btn-dark" disabled={pending} onClick={() => start(async () => { await updateDescription(taskKey, val); setEditing(false); })}>Save</button>
            <button className="btn" onClick={() => { setVal(text); setEditing(false); }}>Cancel</button>
          </div>
        </div>
      ) : (
        <p className="whitespace-pre-wrap">{text ? parts.map((p, i) => i % 2 ? <a key={i} href={p} target="_blank" rel="noreferrer" className="break-all text-acc underline">{p}</a> : p) : <span className="text-mute">No description yet.</span>}</p>
      )}
    </div>
  );
}
