"use server";
import { z } from "zod";
import { chat as aiChat, AiUnavailableError, DEFAULT_MODEL, type AiMessage } from "./ai";
import { db } from "./db";
import { taskContext } from "./taskContext";
import { STATUSES } from "./status";
import { addComment, moveTask, setAssignee, updateDescription } from "./actions";
import { connectionsSummary } from "./integrations/summary";
import { currentUser } from "./session";

const MODEL = process.env.VISION_CHAT_MODEL ?? DEFAULT_MODEL;

const Action = z.object({
  label: z.string().describe("Button text, 2 to 6 words, e.g. 'Post the comment'"),
  type: z.enum(["post_comment", "update_description", "change_status", "link_task", "assign", "dismiss"]),
  value: z.string().describe("post_comment: the full comment. update_description: the full new description. change_status: one of " +
    STATUSES.map((s) => s.id).join(", ") + ". link_task: a task key. assign: a team member's handle. dismiss: empty string."),
});
const Reply = z.object({
  answer: z.string().describe("The reply in Markdown"),
  actions: z.array(Action).describe("0 to 4 suggested actions shown as buttons. Nothing runs until the user clicks."),
});
export type ChatAction = z.infer<typeof Action>;

const SYSTEM = `You are Vision Chat, the assistant inside an agency's project management tool for Shopify client stores.
Your role is conversation about the task the user has open: read it, explain it, answer questions, help plan the work in words, and draft updates to post on the task. Use only the task data you are given.
You do not build. You cannot read or change the theme code, run commands or open pull requests. When the user wants code read, changed or checked, say that the Build tab does that (it works on the theme repo on its own branch), and offer a short brief they can paste there.
Never invent file names, commands or facts that are not in the task data.
You are also told what the workspace is connected to (Shopify store, GitHub, Figma). When asked, give the exact store address or account from that list, or say plainly that nothing is connected. The workspace name is not a store.
Lead with the answer. Be short and concrete: name people, dates, PR numbers and what is still open.
When it helps, use sections such as "Still on you" and "Unverified". Say plainly what you cannot see (Figma, Slack, email, the live store).
You cannot change anything yourself. When a change to the task would help, suggest it as an action; the user decides by clicking.
Suggest actions only when a change to the task would help; for a plain question return no actions. When you do suggest actions, add one that dismisses ("Leave it for now").
Reply with JSON only: {"answer": "<Markdown>", "actions": [{"label": "...", "type": "...", "value": "..."}]}.`;

export type ChatView = { id: string; title: string; messages: { id: string; role: string; text: string; actions: ChatAction[]; done: number[] }[] };

const view = (c: { id: string; title: string; messages: { id: string; role: string; text: string; actions: string | null; done: string | null }[] }): ChatView => ({
  id: c.id, title: c.title,
  messages: c.messages.map((m) => ({ id: m.id, role: m.role, text: m.text, actions: m.actions ? JSON.parse(m.actions) : [], done: m.done ? JSON.parse(m.done) : [] })),
});

export async function listChats(taskKey: string, kind: "chat" | "build") {
  return db.chat.findMany({ where: { taskKey, kind }, orderBy: { updatedAt: "desc" }, select: { id: true, title: true, updatedAt: true } });
}

export async function getChat(id: string) {
  const c = await db.chat.findUniqueOrThrow({ where: { id }, include: { messages: { orderBy: { createdAt: "asc" } } } });
  return view(c);
}

export async function deleteChat(id: string) {
  await db.chat.delete({ where: { id } });
}

/** Sends one question to Vision Chat and stores both sides. Returns the updated chat. */
export async function askVisionChat(taskKey: string, chatId: string | null, question: string): Promise<ChatView | { error: string }> {
  const q = question.trim();
  if (!q) return { error: "Empty question" };
  const chat = chatId
    ? await db.chat.findUniqueOrThrow({ where: { id: chatId }, include: { messages: { orderBy: { createdAt: "asc" } } } })
    : await db.chat.create({ data: { taskKey, kind: "chat", title: q.slice(0, 60) }, include: { messages: true } });
  await db.chatMessage.create({ data: { chatId: chat.id, role: "user", text: q } });

  const ctx = await taskContext(taskKey);
  const me = await currentUser().catch(() => null);
  const connections = await connectionsSummary(ctx.task.workspaceId, me?.id ?? null);
  const history: AiMessage[] = chat.messages.map((m) => ({ role: m.role as "user" | "assistant", content: m.text }));
  try {
    const res = await aiChat({
      model: MODEL,
      format: z.toJSONSchema(Reply) as Record<string, unknown>,
      temperature: 0.2,
      think: false, // a conversation reply doesn't need the slow reasoning pass
      messages: [
        { role: "system", content: SYSTEM },
        { role: "user", content: `Team handles: ${ctx.people.map((p) => `${p.handle} = ${p.name}`).join(", ")}\n\n${connections}\n\nThe page the user has open:\n\n${ctx.text}` },
        { role: "assistant", content: "I have the task open. What would you like to know?" },
        ...history,
        { role: "user", content: q },
      ],
    });
    const out = parseReply(res.content);
    await db.chatMessage.create({ data: { chatId: chat.id, role: "assistant", text: out.answer, actions: JSON.stringify(usefulActions(out.actions)) } });
  } catch (e) {
    console.error("Vision Chat error", e);
    const msg = e instanceof AiUnavailableError ? e.message : `Vision Chat failed: ${e instanceof Error ? e.message : String(e)}`;
    await db.chatMessage.create({ data: { chatId: chat.id, role: "assistant", text: msg } });
  }
  await db.chat.update({ where: { id: chat.id }, data: { updatedAt: new Date() } });
  return getChat(chat.id);
}

/** Small local models sometimes break the schema. Keep what is usable and fall back to plain text. */
function parseReply(raw: string): z.infer<typeof Reply> {
  let json: unknown;
  try { json = JSON.parse(raw); } catch { return { answer: raw.trim() || "I couldn't come up with an answer. Try asking another way.", actions: [] }; }
  const full = Reply.safeParse(json);
  if (full.success) return full.data;
  const o = (json ?? {}) as { answer?: unknown; actions?: unknown };
  const actions = Array.isArray(o.actions) ? o.actions.flatMap((a) => { const r = Action.safeParse(a); return r.success ? [r.data] : []; }) : [];
  return { answer: typeof o.answer === "string" && o.answer.trim() ? o.answer : raw, actions };
}

/** A lone "Leave it for now" button has nothing to leave: drop it. */
const usefulActions = (a: ChatAction[]) => (a.some((x) => x.type !== "dismiss") ? a.slice(0, 4) : []);

/** Runs a suggested action after the user clicks it. */
export async function runChatAction(messageId: string, index: number) {
  const m = await db.chatMessage.findUniqueOrThrow({ where: { id: messageId }, include: { chat: true } });
  const actions: ChatAction[] = m.actions ? JSON.parse(m.actions) : [];
  const done: number[] = m.done ? JSON.parse(m.done) : [];
  const a = actions[index];
  if (!a || done.includes(index)) return getChat(m.chatId);
  const key = m.chat.taskKey;
  let result = "";
  switch (a.type) {
    case "post_comment": await addComment(key, a.value); result = "Posted the comment on the task."; break;
    case "update_description": await updateDescription(key, a.value); result = "Updated the task description."; break;
    case "change_status": await moveTask(key, a.value); result = `Moved the task to ${STATUSES.find((s) => s.id === a.value)?.name ?? a.value}.`; break;
    case "link_task": await addComment(key, `link: ${a.value}`); result = `Linked ${a.value}.`; break;
    case "assign": {
      const u = await db.user.findUnique({ where: { handle: a.value } });
      if (u) { await setAssignee(key, u.id); result = `Assigned to ${u.name}.`; } else result = `I couldn't find a team member called ${a.value}.`;
      break;
    }
    case "dismiss": result = "OK, leaving it."; break;
  }
  await db.chatMessage.update({ where: { id: m.id }, data: { done: JSON.stringify(actions.map((_, i) => i)) } });
  await db.chatMessage.create({ data: { chatId: m.chatId, role: "assistant", text: result } });
  return getChat(m.chatId);
}
