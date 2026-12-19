import "server-only";
import { revalidatePath } from "next/cache";
import { db } from "../db";
import { getToken } from "../integrations/store";
import { createDraftFromRepo, duplicateLiveTheme, pushToDraftTheme } from "../integrations/shopifyThemes";
import { commitAndPush, openPullRequest, repoDir } from "./git";

/**
 * Actions Build can take on the outside world, called as tools when the user's message asks for them.
 * Each returns text for the model to relay. None can touch the live theme or the default branch.
 */

export async function openPrOp(chatId: string): Promise<string> {
  const chat = await db.chat.findUniqueOrThrow({ where: { id: chatId } });
  const task = await db.task.findUniqueOrThrow({ where: { key: chat.taskKey }, include: { workspace: true } });
  const repo = task.workspace.repo;
  if (!repo) return "This workspace has no theme repo set.";
  if (!chat.branch) return "Nothing has been built in this chat yet.";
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
  revalidatePath(`/tasks/${task.key}`);
  return `Pushed branch ${chat.branch} and opened (or found) [PR #${pr.number}](${pr.html_url}), linked to ${task.key}.`;
}

export async function createDraftThemeOp(chatId: string, source: string): Promise<string> {
  const chat = await db.chat.findUniqueOrThrow({ where: { id: chatId } });
  if (chat.draftThemeId) return `This chat already has a draft theme (id ${chat.draftThemeId}). Use push_draft_theme to update it.`;
  const task = await db.task.findUniqueOrThrow({ where: { key: chat.taskKey } });
  const name = `Vision ${task.key} ${task.title}`.slice(0, 50).trim();
  if (source === "repo") {
    const r = await createDraftFromRepo(task.workspaceId, name, repoDir(chatId));
    await db.chat.update({ where: { id: chatId }, data: { draftThemeId: r.themeId } });
    return `Created the standalone unpublished draft theme "${r.name}" from the repo's theme. The live theme was not changed.\nPreview: ${r.preview}\nTheme editor: ${r.editor}`;
  }
  const t = await duplicateLiveTheme(task.workspaceId, name, repoDir(chatId));
  await db.chat.update({ where: { id: chatId }, data: { draftThemeId: t.themeId } });
  return `Created the unpublished draft theme "${t.name}" by duplicating the live theme "${t.liveName}". The live theme was not changed.\nPreview: ${t.preview}\nTheme editor: ${t.editor}`;
}

export async function pushDraftThemeOp(chatId: string): Promise<string> {
  const chat = await db.chat.findUniqueOrThrow({ where: { id: chatId } });
  if (!chat.draftThemeId) return "There is no draft theme yet. Call create_draft_theme first.";
  const task = await db.task.findUniqueOrThrow({ where: { key: chat.taskKey } });
  const r = await pushToDraftTheme(task.workspaceId, chat.draftThemeId, repoDir(chatId));
  return `Pushed the branch's files to the draft theme "${r.name}" (config/settings_data.json left alone).\nPreview: ${r.preview}\nTheme editor: ${r.editor}`;
}
