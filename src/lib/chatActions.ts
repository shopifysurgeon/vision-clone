"use server";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { db } from "./db";
import { taskContext } from "./taskContext";
import { STATUSES } from "./status";
import { addComment, moveTask, setAssignee, updateDescription } from "./actions";

const MODEL = process.env.VISION_CHAT_MODEL ?? "claude-opus-5-5";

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
You answer questions about the task the user has open, using only the task data you are given.
Lead with the answer. Be short and concrete: name people, dates, PR numbers and what is still open.
When it helps, use sections such as "Still on you" and "Unverified". Say plainly what you cannot see (Figma, Slack, email, the live store).
You cannot change anything yourself. When a change to the task would help, suggest it as an action; the user decides by clicking.
When you suggest actions, include one that dismisses ("Leave it for now").`;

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
  const history: Anthropic.Beta.BetaMessageParam[] = chat.messages.map((m) => ({ role: m.role as "user" | "assistant", content: m.text }));
  try {
    const client = new Anthropic();
    const res = await client.beta.messages.parse({
      model: MODEL,
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "low", format: betaZodOutputFormat(Reply) },
      system: [{ type: "text", text: SYSTEM, cache_control: { type: "ephemeral" } }],
      messages: [
        { role: "user", content: `Team handles: ${ctx.people.map((p) => `${p.handle} = ${p.name}`).join(", ")}\n\nThe page the user has open:\n\n${ctx.text}` },
        { role: "assistant", content: "I have the task open. What would you like to know?" },
        ...history,
        { role: "user", content: q },
      ],
    });
    if (res.stop_reason === "refusal" || !res.parsed_output) {
      await db.chatMessage.create({ data: { chatId: chat.id, role: "assistant", text: "I can't answer that one. Try asking another way." } });
    } else {
      const out = res.parsed_output;
      await db.chatMessage.create({ data: { chatId: chat.id, role: "assistant", text: out.answer, actions: JSON.stringify(out.actions.slice(0, 4)) } });
    }
  } catch (e) {
    console.error("Vision Chat error", e);
    const msg = e instanceof Anthropic.AuthenticationError ? "Vision Chat has no Anthropic API key. Add ANTHROPIC_API_KEY to .env and restart."
      : e instanceof Anthropic.RateLimitError ? "Vision Chat is rate limited. Try again in a minute."
      : e instanceof Anthropic.APIError ? `Vision Chat failed: ${e.message}`
      : "Vision Chat could not reach the Anthropic API. Check that ANTHROPIC_API_KEY is set in .env, then restart.";
    await db.chatMessage.create({ data: { chatId: chat.id, role: "assistant", text: msg } });
  }
  await db.chat.update({ where: { id: chat.id }, data: { updatedAt: new Date() } });
  return getChat(chat.id);
}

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
