"use server";
import fs from "node:fs/promises";
import path from "node:path";
import { revalidatePath } from "next/cache";
import { db } from "../db";
import { addComment } from "../actions";
import { startBuild, stopBuild, isRunning } from "./runner";
import { commitAndPush, openPullRequest, repoDir, uploadsDir } from "./git";
import { getToken } from "../integrations/store";

export type BuildView = {
  id: string; title: string; status: string; branch: string | null; costUsd: number; running: boolean;
  messages: { id: string; role: string; text: string }[];
};

export async function listBuildChats(taskKey: string) {
  return db.chat.findMany({ where: { taskKey, kind: "build" }, orderBy: { updatedAt: "desc" }, select: { id: true, title: true } });
}

export async function getBuildChat(id: string): Promise<BuildView> {
  const c = await db.chat.findUniqueOrThrow({ where: { id }, include: { messages: { orderBy: { createdAt: "asc" } } } });
  return { id: c.id, title: c.title, status: c.status, branch: c.branch, costUsd: c.costUsd, running: isRunning(c.id),
    messages: c.messages.map((m) => ({ id: m.id, role: m.role, text: m.text })) };
}

/** Sends a message to a build chat (creating it if needed). Attached images are saved for the agent to read. */
export async function sendBuild(taskKey: string, chatId: string | null, form: FormData): Promise<BuildView | { error: string }> {
  const text = String(form.get("text") ?? "").trim();
  const files = form.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
  if (!text && !files.length) return { error: "Write what to build or attach a screenshot" };
  const chat = chatId ? await db.chat.findUniqueOrThrow({ where: { id: chatId } })
    : await db.chat.create({ data: { taskKey, kind: "build", title: (text || "Screenshot").slice(0, 60) } });
  if (isRunning(chat.id)) return { error: "Vision Build is still working. Stop it first or wait." };

  const saved: string[] = [];
  if (files.length) {
    const dir = uploadsDir(chat.id);
    await fs.mkdir(dir, { recursive: true });
    for (const f of files.slice(0, 6)) {
      if (!f.type.startsWith("image/") || f.size > 10 * 1024 * 1024) continue;
      const name = `${Date.now()}-${path.basename(f.name).replace(/[^\w.-]/g, "_")}`;
      await fs.writeFile(path.join(dir, name), Buffer.from(await f.arrayBuffer()));
      saved.push(`../uploads/${name}`);
    }
  }
  const shown = text + (saved.length ? `\n\n[${saved.length} screenshot${saved.length > 1 ? "s" : ""} attached]` : "");
  await db.chatMessage.create({ data: { chatId: chat.id, role: "user", text: shown } });
  const prompt = text + (saved.length ? `\n\nThe user attached ${saved.length} screenshot(s) (${saved.join(", ")}). You cannot view images, so ask them to describe what matters.` : "");
  try {
    await startBuild(chat.id, prompt || "Look at the attached screenshots.");
  } catch (e) {
    await db.chatMessage.create({ data: { chatId: chat.id, role: "assistant", text: e instanceof Error ? e.message : String(e) } });
  }
  return getBuildChat(chat.id);
}

export async function stopBuildChat(chatId: string) {
  stopBuild(chatId);
}

/** Commits the work, pushes task/<KEY>, opens (or finds) the PR and links it to the task. */
export async function pushAndOpenPR(chatId: string): Promise<BuildView> {
  const chat = await db.chat.findUniqueOrThrow({ where: { id: chatId } });
  const task = await db.task.findUniqueOrThrow({ where: { key: chat.taskKey }, include: { workspace: true } });
  const repo = task.workspace.repo!;
  try {
    if (!chat.branch) throw new Error("Nothing has been built in this chat yet");
    const token = await getToken("github", { workspaceId: task.workspaceId });
    await commitAndPush(repoDir(chatId), chat.branch, `${task.key} ${task.title}`, token);
    const pr = await openPullRequest(repo, chat.branch, `${task.key} ${task.title}`,
      `Built with Vision Build for ${task.key}.\n\nPlan: \`plans/${task.key}-plan.md\``, token);
    const repoName = repo.split("/")[1];
    await db.pullRequest.upsert({
      where: { repo_number_taskId: { repo: repoName, number: pr.number, taskId: task.id } },
      create: { repo: repoName, number: pr.number, title: pr.title, state: "open", url: pr.html_url, taskId: task.id },
      update: { state: "open", title: pr.title },
    });
    await db.activity.create({ data: { taskId: task.id, kind: "pr", body: `linked pull request ${repo}#${pr.number}`, actorName: "Vision" } });
    await db.chatMessage.create({ data: { chatId, role: "assistant", text: `Pushed \`${chat.branch}\` and opened [PR #${pr.number}](${pr.html_url}). It is linked to ${task.key}.` } });
    revalidatePath(`/tasks/${task.key}`);
  } catch (e) {
    await db.chatMessage.create({ data: { chatId, role: "assistant", text: `Push failed: ${e instanceof Error ? e.message : String(e)}` } });
  }
  return getBuildChat(chatId);
}

/** Posts text from the build chat to the task as a comment. Only runs when the user clicks. */
export async function postBuildReply(chatId: string, messageId: string): Promise<BuildView> {
  const [chat, msg] = await Promise.all([db.chat.findUniqueOrThrow({ where: { id: chatId } }), db.chatMessage.findUniqueOrThrow({ where: { id: messageId } })]);
  // Only the "Draft reply" section, stopping at the next heading (such as Vision's "Changed files").
  const draft = msg.text.split(/^#+\s*Draft reply\s*$/im)[1]?.split(/^#+\s/m)[0]?.trim() || msg.text;
  await addComment(chat.taskKey, draft);
  await db.chatMessage.create({ data: { chatId, role: "step", text: "Posted the reply on the task" } });
  return getBuildChat(chatId);
}
