"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Markdown from "react-markdown";
import { createDraftTheme, getBuildChat, listBuildChats, postBuildReply, pushAndOpenPR, pushDraftTheme, sendBuild, stopBuildChat, type BuildView } from "@/lib/build/actions";

type Msg = BuildView["messages"][number];
type Group = { kind: "steps"; items: Msg[] } | { kind: "msg"; m: Msg };

function group(msgs: Msg[]): Group[] {
  const out: Group[] = [];
  for (const m of msgs) {
    const last = out[out.length - 1];
    if (m.role === "step") { if (last?.kind === "steps") last.items.push(m); else out.push({ kind: "steps", items: [m] }); }
    else out.push({ kind: "msg", m });
  }
  return out;
}

function Steps({ items, live }: { items: Msg[]; live: boolean }) {
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(-3);
  return (
    <div className="mb-4 rounded-xl border border-line p-3">
      <div className="mb-1 flex items-center gap-2 text-sm">
        <b>{live ? "Working" : "Steps"}</b>
        {items.length > 3 && <button className="text-mute hover:text-ink" onClick={() => setAll(!all)}>{all ? "Fewer steps" : `All ${items.length} steps`}</button>}
      </div>
      {!all && items.length > 3 && <p className="text-xs text-mute">{items.length - 3} earlier steps</p>}
      {shown.map((s) => <p key={s.id} className="truncate font-mono text-[12.5px] text-mute" title={s.text}>{s.text}</p>)}
    </div>
  );
}

export function BuildPanel({ taskKey }: { taskKey: string }) {
  const [chats, setChats] = useState<{ id: string; title: string }[]>([]);
  const [chat, setChat] = useState<BuildView | null>(null);
  const [text, setText] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [err, setErr] = useState("");
  const [busy, start] = useTransition();
  const router = useRouter();
  const end = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => { listBuildChats(taskKey).then(setChats); }, [taskKey, chat?.id]);
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [chat?.messages.length]);
  useEffect(() => {
    if (!chat?.running) return;
    const t = setInterval(async () => {
      const next = await getBuildChat(chat.id);
      setChat(next);
      if (!next.running) router.refresh();
    }, 1500);
    return () => clearInterval(t);
  }, [chat?.id, chat?.running, router]);

  function send(e: React.FormEvent) {
    e.preventDefault();
    if (busy || (!text.trim() && !files.length)) return;
    const form = new FormData();
    form.set("text", text);
    files.forEach((f) => form.append("files", f));
    start(async () => {
      const r = await sendBuild(taskKey, chat?.id ?? null, form);
      if ("error" in r) { setErr(r.error); return; }
      setErr(""); setText(""); setFiles([]); setChat(r);
    });
  }
  const live = !!chat?.running;
  const groups = group(chat?.messages ?? []);

  return (
    <>
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-5 py-2 text-sm">
        <select className="input max-w-[220px] py-1 text-sm" value={chat?.id ?? ""} aria-label="Build chats"
          onChange={(e) => e.target.value ? getBuildChat(e.target.value).then(setChat) : setChat(null)}>
          <option value="">New build chat</option>
          {chats.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
        </select>
        {chat && <span className="rounded-full border border-line px-2 py-0.5 text-xs"><span className={live ? "text-green-600" : "text-mute"}>●</span> {live ? "Running" : "Not running"}</span>}
        {chat && !live && (
          <span className="ml-auto flex flex-wrap gap-2">
            {chat.draftThemeId
              ? <button className="btn py-1" disabled={busy} onClick={() => start(async () => { setChat(await pushDraftTheme(chat.id)); })}>Push to draft theme</button>
              : <button className="btn py-1" disabled={busy} onClick={() => start(async () => { setChat(await createDraftTheme(chat.id)); })}>Create draft theme</button>}
            <button className="btn py-1" disabled={busy} onClick={() => start(async () => { setChat(await pushAndOpenPR(chat.id)); router.refresh(); })}>Push and open PR</button>
          </span>
        )}
        {live && <button className="btn ml-auto py-1" onClick={() => stopBuildChat(chat!.id)}>Stop</button>}
      </div>

      <div className="flex-1 overflow-y-auto px-5 py-4">
        {!chat && <p className="text-sm text-mute">Vision Build works on its own branch, <code>task/{taskKey}</code>, in a copy of the theme repo. Ask for a plan first, paste a Figma link or attach screenshots. It never pushes or posts to the task unless you click.</p>}
        {groups.map((g, i) => g.kind === "steps" ? <Steps key={g.items[0].id} items={g.items} live={live && i === groups.length - 1} /> :
          g.m.role === "user" ? (
            <div key={g.m.id} className="mb-4 ml-auto w-fit max-w-[85%] whitespace-pre-wrap rounded-xl bg-soft px-3 py-2 text-[14.5px]">{g.m.text}</div>
          ) : (
            <div key={g.m.id} className="mb-4 text-[14.5px] [&_code]:rounded [&_code]:bg-soft [&_code]:px-1 [&_h2]:mt-3 [&_h2]:font-semibold [&_h3]:mt-3 [&_h3]:font-semibold [&_li]:my-1 [&_ol]:list-decimal [&_ol]:pl-5 [&_p]:my-2 [&_table]:my-2 [&_td]:border [&_td]:border-line [&_td]:px-2 [&_th]:border [&_th]:border-line [&_th]:px-2 [&_ul]:list-disc [&_ul]:pl-5">
              <Markdown>{g.m.text}</Markdown>
              {/^#+\s*Draft reply\s*$/im.test(g.m.text) && !live && (
                <button className="mt-1 rounded-full border border-line px-3 py-1 text-sm hover:bg-soft" disabled={busy}
                  onClick={() => start(async () => { setChat(await postBuildReply(chat!.id, g.m.id)); router.refresh(); })}>Post the draft reply to the task</button>
              )}
            </div>
          ))}
        <div ref={end} />
      </div>

      <div className="flex items-center gap-2 px-5 pb-1.5 text-[13px] text-mute">
        <span className="rounded-full border border-line px-2 py-0.5 text-ink"><span className="mr-1 text-acc">●</span>Task · {taskKey}</span>
        Vision Build gets the team and task from Vision
      </div>
      {err && <p className="px-5 pb-1 text-sm text-acc">{err}</p>}
      {files.length > 0 && <p className="px-5 pb-1 text-sm text-mute">{files.map((f) => f.name).join(", ")} <button className="text-acc" onClick={() => setFiles([])}>Remove</button></p>}
      <form onSubmit={send} className="flex gap-2 px-5 pb-5">
        <input ref={fileInput} type="file" accept="image/*" multiple hidden onChange={(e) => setFiles(Array.from(e.target.files ?? []))} />
        <button type="button" className="btn self-end" onClick={() => fileInput.current?.click()} aria-label="Attach screenshots">📎</button>
        <textarea className="input flex-1 resize-none" rows={2} value={text} placeholder="Describe what to build or change" disabled={live}
          onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) send(e); }}
          onPaste={(e) => { const imgs = Array.from(e.clipboardData.files).filter((f) => f.type.startsWith("image/")); if (imgs.length) setFiles((f) => [...f, ...imgs]); }} />
        <button className="btn-dark self-end" disabled={busy || live}>Send</button>
      </form>
    </>
  );
}
