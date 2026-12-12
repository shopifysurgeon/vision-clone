"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Markdown from "react-markdown";
import { askVisionChat, deleteChat, getChat, listChats, runChatAction, type ChatView } from "@/lib/chatActions";

type Mode = "chat" | "build";
type ChatItem = { id: string; title: string; updatedAt: Date };

export function VisionPanel({ taskKey, buildSlot }: { taskKey: string; buildSlot?: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<Mode>("chat");
  const [chats, setChats] = useState<ChatItem[]>([]);
  const [chat, setChat] = useState<ChatView | null>(null);
  const [q, setQ] = useState("");
  const [pendingQ, setPendingQ] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const router = useRouter();
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "j") { e.preventDefault(); setOpen((o) => !o); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  useEffect(() => { if (open && mode === "chat") listChats(taskKey, "chat").then(setChats); }, [open, mode, taskKey, chat?.id]);
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [chat, pendingQ]);

  function send(e: React.FormEvent) {
    e.preventDefault();
    const text = q.trim();
    if (!text || busy) return;
    setQ(""); setPendingQ(text);
    start(async () => {
      const r = await askVisionChat(taskKey, chat?.id ?? null, text);
      setPendingQ(null);
      if ("error" in r) return;
      setChat(r);
    });
  }
  function act(messageId: string, i: number) {
    start(async () => { setChat(await runChatAction(messageId, i)); router.refresh(); });
  }

  if (!open) return (
    <button onClick={() => setOpen(true)} className="fixed bottom-5 right-5 z-20 rounded-full bg-acc px-5 py-3 font-semibold text-white shadow-lg">
      Ask Vision <span className="ml-1 text-xs opacity-80">⌘J</span>
    </button>
  );

  return (
    <aside className="fixed inset-y-0 right-0 z-30 flex w-full max-w-[600px] flex-col border-l border-line bg-card shadow-2xl" aria-label="Vision">
      <div className="flex items-center gap-2 border-b border-line px-4 py-3">
        {mode === "chat" && (
          <select className="input max-w-[200px] py-1 text-sm" value={chat?.id ?? ""} aria-label="Past chats"
            onChange={(e) => e.target.value ? getChat(e.target.value).then(setChat) : setChat(null)}>
            <option value="">New chat</option>
            {chats.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
          </select>
        )}
        <div className="mx-auto flex rounded-full bg-soft p-1">
          {(["chat", "build"] as const).map((m) => (
            <button key={m} onClick={() => setMode(m)}
              className={`rounded-full px-4 py-1.5 text-sm font-medium ${mode === m ? (m === "chat" ? "bg-acc text-white" : "bg-ink text-bg") : ""}`}>
              {m === "chat" ? "Chat" : "Build"}
            </button>
          ))}
        </div>
        {mode === "chat" && chat && <button className="text-sm text-mute hover:text-acc" onClick={() => { deleteChat(chat.id); setChat(null); }}>Delete</button>}
        <button onClick={() => setOpen(false)} aria-label="Close" className="text-mute hover:text-ink">✕</button>
      </div>

      {mode === "build" ? buildSlot ?? <p className="p-5 text-sm text-mute">Build chat isn&apos;t set up for this task yet.</p> : (
        <>
          <div className="flex-1 overflow-y-auto px-5 py-4">
            {!chat && !pendingQ && <p className="text-sm text-mute">Ask what this task needs, who is waiting on what, or ask Vision to update the task. Nothing changes until you click a button.</p>}
            {chat?.messages.map((m) => m.role === "user" ? (
              <div key={m.id} className="mb-4 ml-auto w-fit max-w-[85%] whitespace-pre-wrap rounded-xl bg-soft px-3 py-2 text-[14.5px]">{m.text}</div>
            ) : (
              <div key={m.id} className="prose-sm mb-4 text-[14.5px] [&_h2]:mt-3 [&_h2]:font-semibold [&_h3]:mt-3 [&_h3]:font-semibold [&_li]:my-1 [&_ol]:list-decimal [&_ol]:pl-5 [&_p]:my-2 [&_ul]:list-disc [&_ul]:pl-5">
                <Markdown>{m.text}</Markdown>
                {m.actions.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {m.actions.map((a, i) => (
                      <button key={i} disabled={busy || m.done.length > 0} onClick={() => act(m.id, i)} title={a.value || undefined}
                        className="rounded-full border border-line px-3.5 py-1.5 text-sm hover:bg-soft disabled:opacity-50">{a.label}</button>
                    ))}
                  </div>
                )}
              </div>
            ))}
            {pendingQ && <>
              <div className="mb-4 ml-auto w-fit max-w-[85%] whitespace-pre-wrap rounded-xl bg-soft px-3 py-2 text-[14.5px]">{pendingQ}</div>
              <p className="text-sm text-mute">Reading the task…</p>
            </>}
            <div ref={end} />
          </div>
          <div className="flex items-center gap-2 px-5 pb-1.5 text-[13px] text-mute">
            <span className="rounded-full border border-line px-2 py-0.5 text-ink"><span className="mr-1 text-acc">●</span>Task · {taskKey}</span>
            Vision Chat answers about the page you have open
          </div>
          <form onSubmit={send} className="flex gap-2 px-5 pb-5">
            <textarea className="input flex-1 resize-none" rows={2} value={q} placeholder={`Ask about or change Task · ${taskKey}`}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) send(e); }} />
            <button className="btn-dark self-end" disabled={busy || !q.trim()}>Send</button>
          </form>
        </>
      )}
    </aside>
  );
}
