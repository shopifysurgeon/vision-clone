import "server-only";
import fs from "node:fs/promises";
import path from "node:path";
import { db } from "../db";
import { chat as aiChat, AiUnavailableError, DEFAULT_MODEL, type AiMessage } from "../ai";
import { TOOLS, runTool } from "./tools";
import { taskContext } from "../taskContext";
import { ensureCheckout, git } from "./git";
import { SHOPIFY_GUIDE } from "./shopifyGuide";
import { figmaFrame } from "./figma";
import { BUILD_LIMITS, connectionsSummary } from "../integrations/summary";
import { EDITOR_PATHS, checkReply, isCapabilityQuestion, isLocateQuestion, looksLikeToolDebris, textToolCalls, relevantFiles, repoMap, stripThinking } from "./grounding";
import { getToken } from "../integrations/store";
import { currentUser } from "../session";

const MODEL = process.env.VISION_BUILD_MODEL ?? DEFAULT_MODEL;
const NUM_CTX = Number(process.env.VISION_BUILD_NUM_CTX ?? 32768);
// Reasoning before each step makes small models far more careful, at the cost of speed. VISION_BUILD_THINK=false turns it off.
const THINK = process.env.VISION_BUILD_THINK !== "false";
// How many times the runner sends an answer back to the model to fix made-up commands or files.
const MAX_FIXES = 2;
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
    case "create_draft_theme": return "Creating a draft theme on the store";
    case "push_draft_theme": return "Pushing the code to the draft theme";
    case "open_pull_request": return "Pushing the branch and opening a pull request";
    case "horizon_read": return `Read Horizon ${p}`;
    case "horizon_search": return `Searched Horizon for ${String(input.pattern ?? "")}`;
    case "figma_frame": return `Read Figma frame ${String(input.url ?? "").slice(0, 80)}`;
    case "list_files": return `Listed ${p || "."}`;
    default: return name;
  }
}

export function systemPrompt(o: { taskText: string; key: string; standards: string; hasFigma: boolean; map: string; relevant: string; connections: string; design: string }) {
  return `You are Vision Build, a careful Shopify theme developer working on one task for an agency.
You work in a git checkout of the client's theme, on branch task/${o.key}. The current directory is the repo root.

Your role: you do everything Vision Chat does (read the task, explain it, answer questions, suggest what to post on the task) and you also do the development work: read the theme, plan, edit files and run checks, ready for the user to push.
Match your reply to what the user asked:
- A question or a request to explain ("what is this task?", "do you know what to do here?"): answer in plain sentences, like a colleague. Ground it in the task and in the theme files you read. Say what you would do, what is missing, and ask the user to say "go" or answer your questions. Do not edit files for a question.
- A request to plan: write the plan to plans/${o.key}-plan.md with write_file, then use the build format below.
- A request to build or change something: edit the files, run \`shopify theme check\` if you changed Liquid or JSON, then use the build format below.

How to work:
1. The task and the theme standards are below. Do not ask for them.
2. Before you talk about the theme, look at it with the tools: read the template, section and block files the task touches (start with "Files that may matter" below). Never describe a file you have not read.
3. Plan only files the task needs, and only files you have read. A centered hero banner touches a hero section and its template, not layout/theme.liquid or unrelated snippets. Do not ask a question the task text already answers; ask only about what it leaves open (which products, where the photos are, design details).
4. Decide like a senior developer. The task, the Figma frame and the theme answer most design questions (position, size, spacing, colours, text, behaviour): use them. For anything still open, pick the Horizon-conventional default, do it, and list it under "## Assumptions" so the user can correct it. Never ask about layout, placement, styling or "should this be the same on every page" when the design or task shows it.
5. Ask only when you are truly blocked: a required asset, a product list or a decision that changes the work and cannot be inferred. Then give at most two questions under "## Blocking questions", each with a recommended answer, and still plan everything you can.

${SHOPIFY_GUIDE}

Facts about this setup:
- A theme has only these folders: templates, sections, blocks, snippets, layout, config, assets, locales. There is no pages/ folder and no product.liquid file.
- A page type is a JSON template in templates/, e.g. templates/product.json, that lists sections and their blocks. An alternate template for some products is templates/product.<name>.json, assigned to those products in the Shopify admin.
- Horizon's product page is the product-information section with the _product-media-gallery block. Product photos are the product's media in the Shopify admin (Products > product > Media); theme code renders them but does not store them. Images picked in the theme editor are image_picker settings saved in template JSON.
- The only tools you have are: ${TOOLS.map((t) => t.name).join(", ")}. Shopify CLI commands that exist: shopify theme check, dev, pull, push, list, info, share, package, open, profile, console. You may run only \`shopify theme check\` and \`shopify theme package\` yourself. Never invent a command or a tool.
- You can act on the outside world with three tools, but only when the user's message asks for it: create_draft_theme (copy the live theme into a new unpublished theme on the store), push_draft_theme (upload your changes to that draft) and open_pull_request (push the branch and open the PR). After using one, answer in one or two sentences with the preview or PR link from its result. Do not write a plan or ask questions then. Never touch the live theme, never push to main, and do not post to the task.
- Figma: ${o.hasFigma ? "the user's Figma is connected and its frames are read for you above. Build from those measurements, colours and fonts, mapped onto the theme's own settings and CSS variables where they exist. For a link not shown above, call figma_frame." : "Figma is not connected for this user, so design details are missing. Say so once and build from the task text."}
- You cannot see images. If the user attaches screenshots, ask them to describe what matters.

Build format, for plans and changes (Markdown, these headings, in this order, nothing before the first heading):
## Plan
Numbered steps that name real files from the repo, or what you did.
## Check in the preview
Bullets: what to look at, on which template.
## Assumptions
The defaults you chose where the task left something open, one line each. Leave the heading out if there are none.
## Blocking questions
Only if truly blocked: at most two, each with your recommended answer. Leave the heading out otherwise.
## Draft reply
Optional in any reply: under this heading, two or three sentences the user could post on the task as an update. Only say what is true: if no files changed, write it as a plan ("Plan: ..."), never "I've updated". Leave the heading out otherwise.
Do not write a "Changed files" section: Vision adds it from git.

${o.connections}

${BUILD_LIMITS}

${EDITOR_PATHS}
For "where is X" or "how do I see X" questions: search the repo for it (search, list_files, templates/*.json), and Horizon with horizon_search if the repo has nothing. Answer in plain sentences with the real file, the page and section to open in the theme editor, and whether it exists yet. Do not write a plan or edit files, and never open files unrelated to X.
When the user asks what you can access or do (the store, a draft theme, pushing, Figma), answer that question first, in two or three plain sentences, from the two lists above: what is connected, whether you can do it yourself, and what the user would do instead. Do not answer with a plan for the task, and do not edit files for such a question.

Design details from Figma (read for you from the links in the task and the chat):
${o.design || "(no Figma link found)"}

The task, from the project tool:
${o.taskText}

docs/theme-standards.md:
${o.standards || "(missing)"}

Repo map (every file that exists in these folders):
${o.map}

Files that may matter for this task (a hint only: names or settings match words in the task; do not open or edit a file unless the task needs it):
${o.relevant || "(no matches)"}`;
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
      await step(chatId, "Read docs/theme-standards.md");
      const links = [...new Set(`${ctx.text}\n${prompt}`.match(/https:\/\/(?:www\.)?figma\.com\/(?:design|file)\/[^\s)>"']+/g) ?? [])].slice(0, 2);
      const design = (await Promise.all(links.map(async (l) => { await step(chatId, `Read Figma frame ${l.slice(0, 70)}`); return `${l}\n${await figmaFrame(l, figmaToken ?? undefined)}`; }))).join("\n\n");
      const map = await repoMap(cwd);
      const relevant = await relevantFiles(cwd, ctx.task.title, ctx.task.description ?? "");
      await step(chatId, "Mapped the theme's templates, sections, blocks and snippets");
      const earlier = await db.chatMessage.findMany({ where: { chatId, role: { in: ["user", "assistant"] } }, orderBy: { createdAt: "asc" } });
      const history: AiMessage[] = earlier.slice(0, -1).map((m) => ({ role: m.role as "user" | "assistant", content: m.text }));
      const messages: AiMessage[] = [
        { role: "system", content: systemPrompt({ taskText: ctx.text, key: chat.taskKey, standards, hasFigma: !!figmaToken, map, relevant, design, connections: await connectionsSummary(ctx.task.workspaceId, me.id) }) },
        ...history,
        { role: "user", content: prompt },
      ];
      await agentLoop(chatId, cwd, chat.taskKey, messages, abort.signal, figmaToken ? { FIGMA_TOKEN: figmaToken } : {});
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

/**
 * Asks the model, runs the tools it calls, and repeats until it gives a final answer.
 * The final answer is checked first: an answer given before any file was read, or one that
 * names made-up commands or files, goes back to the model with the problems listed.
 */
export async function agentLoop(chatId: string, cwd: string, key: string, messages: AiMessage[], signal: AbortSignal, env: Record<string, string>) {
  const lastAsk = [...messages].reverse().find((m) => m.role === "user")?.content ?? "";
  const aboutSelf = isCapabilityQuestion(lastAsk);
  if (aboutSelf) {
    // A question about Build's own access is answered from the connection facts: no tools, no plan.
    messages.push({ role: "user", content: "This question is about what you can access or do, not about the task's code. Answer it directly in two or three plain sentences from the connections and limits lists in the system message. Say what is connected, whether you can do it yourself, and what the user would do instead. Do not write a plan." });
    const res = await aiChat({ model: MODEL, messages, temperature: 0.2, numCtx: NUM_CTX, think: false, signal });
    await db.chatMessage.create({ data: { chatId, role: "assistant", text: stripThinking(res.content) || "I couldn't answer that." } });
    return;
  }
  if (isLocateQuestion(lastAsk)) {
    // A question about the current state: look it up, then answer in prose. No plan, no edits.
    messages.push({ role: "user", content: "This is a question about where something is or why it is not visible, not a request to build. Check the facts in the repo map (which sections each template uses) and read the files you need, then answer in plain sentences: the exact file, the page and section to open in the theme editor, and whether it is present or missing. Do not write a plan, do not ask me what the repo already shows, and do not edit files." });
  }
  const readOnly = isLocateQuestion(lastAsk);
  const tools = readOnly ? TOOLS.filter((t) => ["list_files", "read_file", "search", "horizon_search", "horizon_read"].includes(t.name)) : TOOLS;
  const acted: string[] = []; // outside actions taken this turn, with their results
  const read = new Set<string>(); // files looked at or written this turn
  let toolsUsed = 0; // reads of the theme; running a check alone doesn't count as looking
  let fixes = 0;
  const before = await changedFiles(cwd);
  for (let i = 0; i < MAX_STEPS; i++) {
    const res = await aiChat({ model: MODEL, messages, tools, temperature: 0.2, numCtx: NUM_CTX, think: THINK, signal });
    const content = stripThinking(res.content);
    if (!res.toolCalls.length) {
      // A tool call written out as text still counts as a tool call.
      const asText = textToolCalls(content, tools.map((t) => t.name));
      if (asText.length) res.toolCalls = asText;
      else if (looksLikeToolDebris(content)) {
        if (fixes++ < MAX_FIXES) {
          messages.push({ role: "assistant", content });
          messages.push({ role: "user", content: "That was a raw tool call written as text, not an answer. Use the tool properly, or give your answer in plain Markdown." });
          continue;
        }
        await db.chatMessage.create({ data: { chatId, role: "assistant", text: "I got stuck on a malformed tool call. Send your message again, or ask it another way." } });
        return;
      }
    }
    if (res.toolCalls.length) {
      if (content) await step(chatId, content.split("\n")[0].slice(0, 200));
      messages.push({ role: "assistant", content, toolCalls: res.toolCalls });
      for (const call of res.toolCalls) {
        if (signal.aborted) throw new Error("aborted");
        await step(chatId, describeTool(call.name, call.arguments));
        const out = await runTool(cwd, call.name, call.arguments, env, { chatId, ask: lastAsk });
        messages.push({ role: "tool", toolName: call.name, content: out });
        if (["create_draft_theme", "push_draft_theme", "open_pull_request"].includes(call.name)) acted.push(`${call.name}: ${out}`);
        if (["read_file", "search", "list_files"].includes(call.name)) toolsUsed++;
        if (["read_file", "write_file", "edit_file"].includes(call.name)) read.add(String(call.arguments.path ?? "").replace(/^\.?\//, ""));
      }
      continue;
    }

    if (acted.length) {
      // After an outside action the answer is a short report with the links, not a plan.
      const links = acted.map((a) => a.split(": ").slice(1).join(": ")).join("\n\n");
      const ok = content && /https?:\/\//.test(content);
      await db.chatMessage.create({ data: { chatId, role: "assistant", text: (ok ? content : `${content ? content + "\n\n" : ""}${links}`) } });
      return;
    }
    const changed = await changedFiles(cwd);
    const problems = toolsUsed === 0
      ? ["You answered without looking at the theme. Use read_file, list_files or search on the files the task touches first, then answer."]
      : await checkReply(cwd, content, { built: changed !== before, read, skipRead: readOnly });
    const ask = messages.find((m, idx) => m.role === "user" && !messages.slice(idx + 1).some((n) => n.role === "user" && !n.content.startsWith("Fix these problems")))?.content ?? "";
    if (/\b(write|save|create|make|draft)\b[^.\n]{0,40}\bplan\b/i.test(ask) && !changed.includes("plans/")) {
      problems.push(`The user asked you to write the plan. Save it with write_file to plans/${key}-plan.md (the full plan, as Markdown), then answer.`);
    }
    if (problems.length && fixes < MAX_FIXES) {
      fixes++;
      await step(chatId, `Checked the answer: ${problems[0].slice(0, 110)}${problems.length > 1 ? ` (+${problems.length - 1} more)` : ""}`);
      messages.push({ role: "assistant", content });
      messages.push({ role: "user", content: `Fix these problems and answer again${readOnly ? " in plain sentences, with no plan and no headings" : " in the required format"}:\n${problems.map((p) => `- ${p}`).join("\n")}` });
      continue;
    }
    await db.chatMessage.create({ data: { chatId, role: "assistant", text: (content || "(no answer)") + changed } });
    return;
  }
  await db.chatMessage.create({ data: { chatId, role: "assistant", text: `Stopped early (reached ${MAX_STEPS} steps). Send another message to continue.` } });
}

/** The "Changed files" section, from git rather than from the model. */
async function changedFiles(cwd: string) {
  const status = await git(cwd, "status", "--porcelain").catch(() => "");
  const files = status.split("\n").filter(Boolean).map((l) => `- \`${l.slice(3)}\`${l.startsWith("??") ? " (new)" : ""}`);
  return files.length ? `\n\n## Changed files\n${files.join("\n")}` : "";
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
