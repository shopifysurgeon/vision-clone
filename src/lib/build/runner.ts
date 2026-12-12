import "server-only";
import fs from "node:fs/promises";
import path from "node:path";
import { query, type SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { db } from "../db";
import { taskContext } from "../taskContext";
import { ensureCheckout } from "./git";

const MODEL = process.env.VISION_BUILD_MODEL ?? "claude-opus-5-5";
const running = new Map<string, AbortController>();

// Commands the build chat may never run, whatever it is asked.
const BLOCKED = [
  /\bgit\s+push\b/, // pushing happens only through the "Push and open PR" button
  /\bshopify\s+theme\s+publish\b/,
  /\bshopify\s+theme\s+push\b[^\n]*--(live|allow-live)\b/,
  /\brm\s+-rf\s+(\/|~)/,
];

const step = (chatId: string, text: string) => db.chatMessage.create({ data: { chatId, role: "step", text } });

function describeTool(name: string, input: Record<string, unknown>, cwd: string) {
  const rel = (p: unknown) => (typeof p === "string" ? path.relative(cwd, p) || p : "");
  switch (name) {
    case "Read": return `Read ${rel(input.file_path)}`;
    case "Write": return `Wrote ${rel(input.file_path)}`;
    case "Edit": case "MultiEdit": return `Edited ${rel(input.file_path)}`;
    case "Bash": return `Ran ${String(input.command ?? "").slice(0, 200)}`;
    case "Grep": return `Searched for ${String(input.pattern ?? "")}`;
    case "Glob": return `Listed ${String(input.pattern ?? "")}`;
    case "WebFetch": return `Fetched ${String(input.url ?? "")}`;
    default: return name;
  }
}

function systemAppend(taskText: string, key: string, standards: string) {
  return `You are Vision Build, working on one task for an agency that builds Shopify themes.
You work in a checkout of the client's theme repo, on branch task/${key}. The current directory is the repo root.

Rules:
- Read docs/theme-standards.md first and follow it. Reuse existing blocks, sections and snippets before writing new ones.
- When asked for a plan, write it to plans/${key}-plan.md as a short step-by-step Markdown plan grounded in the actual files, then summarise it.
- When you need a decision, stop and ask. Give the options as a numbered list so the user can answer with a number.
- Never push, publish, or touch the live theme. The user pushes the branch and opens the PR with a button.
- Do not post anything to the task. If useful, end with a short draft reply the user could post, under the heading "Draft reply".
- A Figma link is a design reference. ${process.env.FIGMA_TOKEN ? "FIGMA_TOKEN is set in the environment: you may call the Figma REST API with curl to read the frame." : "You cannot open Figma here, so ask for a screenshot if the design matters."}
- Screenshots the user attaches are saved under ../uploads; read them with the Read tool.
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
      await step(chatId, chat.sessionId ? "Resuming in the repo checkout" : `Cloning ${repo} on branch ${branch}`);
      const cwd = await ensureCheckout(chatId, repo, branch);
      const standards = await fs.readFile(path.join(cwd, "docs/theme-standards.md"), "utf8").catch(() => "");
      const stream = query({
        prompt,
        options: {
          cwd,
          model: MODEL,
          resume: chat.sessionId ?? undefined,
          abortController: abort,
          settingSources: ["project"],
          systemPrompt: { type: "preset", preset: "claude_code", append: systemAppend(ctx.text, chat.taskKey, standards) },
          allowedTools: ["Read", "Grep", "Glob", "Edit", "Write", "Bash", "WebFetch"],
          canUseTool: async (name, input) => {
            if (name === "Bash" && BLOCKED.some((re) => re.test(String(input.command ?? "")))) {
              return { behavior: "deny", message: "Vision Build may not push, publish or delete outside the repo. The user does that." };
            }
            return { behavior: "allow" };
          },
        },
      });
      for await (const m of stream as AsyncIterable<SDKMessage>) await record(chatId, cwd, m);
    } catch (e) {
      const aborted = abort.signal.aborted;
      await db.chatMessage.create({ data: { chatId, role: "assistant", text: aborted ? "Stopped." : `The build failed: ${e instanceof Error ? e.message : String(e)}` } });
      if (!aborted) console.error("Vision Build error", e);
    } finally {
      running.delete(chatId);
      await db.chat.update({ where: { id: chatId }, data: { status: "idle" } });
      await savePlan(chatId).catch(() => {});
    }
  })();
}

async function record(chatId: string, cwd: string, m: SDKMessage) {
  if (m.type === "system" && "session_id" in m && m.session_id) {
    await db.chat.update({ where: { id: chatId }, data: { sessionId: m.session_id } });
  }
  if (m.type === "assistant" && !m.parent_tool_use_id) {
    for (const b of m.message.content) {
      if (b.type === "tool_use") await step(chatId, describeTool(b.name, b.input as Record<string, unknown>, cwd));
      else if (b.type === "text" && b.text.trim()) await db.chatMessage.create({ data: { chatId, role: "assistant", text: b.text } });
    }
  }
  if (m.type === "result") {
    await db.chat.update({ where: { id: chatId }, data: { sessionId: m.session_id, costUsd: { increment: m.total_cost_usd ?? 0 } } });
    if (m.subtype !== "success") await db.chatMessage.create({ data: { chatId, role: "assistant", text: `Stopped early (${m.subtype.replaceAll("_", " ")}).` } });
  }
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
