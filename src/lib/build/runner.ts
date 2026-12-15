import "server-only";
import fs from "node:fs/promises";
import path from "node:path";
import { db } from "../db";
import { chat as aiChat, AiUnavailableError, DEFAULT_MODEL, type AiMessage } from "../ai";
import { TOOLS, runTool } from "./tools";
import { taskContext } from "../taskContext";
import { ensureCheckout } from "./git";
import { getToken } from "../integrations/store";
import { currentUser } from "../session";

const MODEL = process.env.VISION_BUILD_MODEL ?? DEFAULT_MODEL;
const MAX_STEPS = Number(process.env.VISION_BUILD_MAX_STEPS ?? 40);
const running = new Map<string, AbortController>();

const step = (chatId: string, text: string) => db.chatMessage.create({ data: { chatId, role: "step", text } });

function describeTool(name: string, input: Record<string, unknown>) {
  const p = String(input.path ?? "");
  switch (name) {
    case "read_file": return `Read ${p}`;
    case "write_file": return `Wrote ${p}`;
    case "edit_file": return `Edited ${p}`;
    case "run_command": return `Ran ${String(input.command ?? "").slice(0, 200)}`;
    case "search": return `Searched for ${String(input.pattern ?? "")}`;
    case "list_files": return `Listed ${p || "."}`;
    default: return name;
  }
}

function systemAppend(taskText: string, key: string, standards: string, hasFigma: boolean) {
  return `You are Vision Build, working on one task for an agency that builds Shopify themes.
You work in a checkout of the client's theme repo, on branch task/${key}. The current directory is the repo root.

Rules:
- Read docs/theme-standards.md first and follow it. Reuse existing blocks, sections and snippets before writing new ones.
- When asked for a plan, write it to plans/${key}-plan.md as a short step-by-step Markdown plan grounded in the actual files, then summarise it.
- When you need a decision, stop and ask. Give the options as a numbered list so the user can answer with a number.
- Never push, publish, or touch the live theme. The user pushes the branch and opens the PR with a button.
- Do not post anything to the task. If useful, end with a short draft reply the user could post, under the heading "Draft reply".
- Use the tools to read and change files. Paths are relative to the repo root. Look before you edit: read a file before changing it.
- A Figma link is a design reference. ${hasFigma ? "FIGMA_TOKEN is set in the environment: you may call the Figma REST API with curl (run_command), e.g. curl -H \"Authorization: Bearer $FIGMA_TOKEN\" \"https://api.figma.com/v1/files/<key>/nodes?ids=<node-id>\", to read the frame." : "You cannot open Figma here, so ask for a screenshot if the design matters."}
- You cannot see images. If the user attaches screenshots, ask them to describe what matters in words.
- Finish with what changed, which files, and what the user should check in the preview.

The task, from the project tool:
${taskText}

docs/theme-standards.md:
${standards || "(missing)"}`;
}

export function isRunning(chatId: string) {
  return running.has(chatId);
}

export function stopBuild(chatId: string) {
  running.get(chatId)?.abort();
}

/** Starts a build turn in the background. Progress is written to the chat as it happens. */
export async function startBuild(chatId: string, prompt: string) {
  if (running.has(chatId)) throw new Error("This build chat is already working");
  const chat = await db.chat.findUniqueOrThrow({ where: { id: chatId } });
  const ctx = await taskContext(chat.taskKey);
  const repo = ctx.task.workspace.repo;
  if (!repo) throw new Error("This workspace has no theme repo set");
  const branch = chat.branch ?? `task/${chat.taskKey}`;
  const abort = new AbortController();
  running.set(chatId, abort);
  await db.chat.update({ where: { id: chatId }, data: { status: "running", branch } });

  void (async () => {
    try {
      await step(chatId, `Opening ${repo} on branch ${branch}`);
      const me = await currentUser();
      const githubToken = await getToken("github", { workspaceId: ctx.task.workspaceId });
      const figmaToken = await getToken("figma", { userId: me.id }).catch(() => null);
      const cwd = await ensureCheckout(chatId, repo, branch, githubToken);
      const standards = await fs.readFile(path.join(cwd, "docs/theme-standards.md"), "utf8").catch(() => "");
      const earlier = await db.chatMessage.findMany({ where: { chatId, role: { in: ["user", "assistant"] } }, orderBy: { createdAt: "asc" } });
      const history: AiMessage[] = earlier.slice(0, -1).map((m) => ({ role: m.role as "user" | "assistant", content: m.text }));
      const messages: AiMessage[] = [
        { role: "system", content: systemAppend(ctx.text, chat.taskKey, standards, !!figmaToken) },
        ...history,
        { role: "user", content: prompt },
      ];
      await agentLoop(chatId, cwd, messages, abort.signal, figmaToken ? { FIGMA_TOKEN: figmaToken } : {});
    } catch (e) {
      const aborted = abort.signal.aborted;
      const text = aborted ? "Stopped." : e instanceof AiUnavailableError ? e.message : `The build failed: ${e instanceof Error ? e.message : String(e)}`;
      await db.chatMessage.create({ data: { chatId, role: "assistant", text } });
      if (!aborted) console.error("Vision Build error", e);
    } finally {
      running.delete(chatId);
      await db.chat.update({ where: { id: chatId }, data: { status: "idle" } });
      await savePlan(chatId).catch(() => {});
    }
  })();
}

/** Asks the model, runs the tools it calls, and repeats until it answers without a tool call. */
async function agentLoop(chatId: string, cwd: string, messages: AiMessage[], signal: AbortSignal, env: Record<string, string>) {
  for (let i = 0; i < MAX_STEPS; i++) {
    const res = await aiChat({ model: MODEL, messages, tools: TOOLS, temperature: 0.2, signal });
    if (res.content.trim()) await db.chatMessage.create({ data: { chatId, role: "assistant", text: res.content } });
    if (!res.toolCalls.length) return;
    messages.push({ role: "assistant", content: res.content, toolCalls: res.toolCalls });
    for (const call of res.toolCalls) {
      if (signal.aborted) throw new Error("aborted");
      await step(chatId, describeTool(call.name, call.arguments));
      const out = await runTool(cwd, call.name, call.arguments, env);
      messages.push({ role: "tool", toolName: call.name, content: out });
    }
  }
  await db.chatMessage.create({ data: { chatId, role: "assistant", text: `Stopped early (reached ${MAX_STEPS} steps). Send another message to continue.` } });
}

/** Copies plans/<KEY>-plan.md into the task as a draft plan when the build chat wrote one. */
async function savePlan(chatId: string) {
  const chat = await db.chat.findUniqueOrThrow({ where: { id: chatId } });
  const rel = `plans/${chat.taskKey}-plan.md`;
  const content = await fs.readFile(path.join((await import("./git")).repoDir(chatId), rel), "utf8");
  const task = await db.task.findUniqueOrThrow({ where: { key: chat.taskKey }, include: { plans: true } });
  const existing = task.plans.find((p) => p.path === rel);
  if (existing?.content === content) return;
  if (existing) await db.plan.update({ where: { id: existing.id }, data: { content } });
  else await db.plan.create({ data: { taskId: task.id, path: rel, content } });
  await db.chatMessage.create({ data: { chatId, role: "step", text: `Updated 1 file ${rel}` } });
}
