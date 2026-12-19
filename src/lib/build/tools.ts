import "server-only";
import fs from "node:fs/promises";
import path from "node:path";
import { exec } from "node:child_process";
import type { AiTool } from "../ai";
import { figmaFrame } from "./figma";
import { ensureReference } from "./git";
import { createDraftThemeOp, openPrOp, pushDraftThemeOp } from "./ops";
import { SHOPIFY_RUNNABLE, SHOPIFY_THEME_COMMANDS } from "./grounding";

// Commands the build chat may never run, whatever it is asked.
const BLOCKED = [
  /\bgit\s+push\b/, // pushing happens only through the "Push and open PR" button
  /\bshopify\s+theme\s+publish\b/,
  /\bshopify\s+theme\s+push\b[^\n]*--(live|allow-live)\b/,
  /\brm\s+-rf\s+(\/|~)/,
];
const MAX_OUT = 12000;
const IGNORE = new Set([".git", "node_modules"]);

const obj = (props: Record<string, unknown>, required: string[]) => ({ type: "object", properties: props, required });
const str = (description: string) => ({ type: "string", description });

export const TOOLS: AiTool[] = [
  { name: "list_files", description: "List files under a folder of the repo (recursive, up to 300 entries).", parameters: obj({ path: str("Folder relative to the repo root, '.' for the root") }, ["path"]) },
  { name: "read_file", description: "Read a text file from the repo.", parameters: obj({ path: str("File path relative to the repo root") }, ["path"]) },
  { name: "write_file", description: "Create or overwrite a file with the full content given.", parameters: obj({ path: str("File path relative to the repo root"), content: str("The complete file content") }, ["path", "content"]) },
  { name: "edit_file", description: "Replace one exact piece of text in a file. old_text must appear exactly once.", parameters: obj({ path: str("File path relative to the repo root"), old_text: str("Exact text to replace"), new_text: str("Replacement text") }, ["path", "old_text", "new_text"]) },
  { name: "search", description: "Search the repo for a regular expression (grep). Returns matching lines with file names.", parameters: obj({ pattern: str("Regular expression"), path: str("Optional folder to search in") }, ["pattern"]) },
  { name: "horizon_search", description: "Search Shopify's stock Horizon theme (read-only reference) for a regular expression. Use it to see how Horizon writes a section, block, schema setting, snippet or CSS before you write your own.", parameters: obj({ pattern: str("Regular expression"), path: str("Optional folder in Horizon, e.g. sections or blocks") }, ["pattern"]) },
  { name: "horizon_read", description: "Read one file of Shopify's stock Horizon theme (read-only reference), e.g. sections/hero.liquid or blocks/_product-card.liquid.", parameters: obj({ path: str("File path relative to the Horizon root") }, ["path"]) },
  { name: "figma_frame", description: "Read a Figma frame from a Figma link (with node-id) and get its layout, spacing, colours, fonts and text as CSS-like facts. Use it for any Figma link in the task or the chat.", parameters: obj({ url: str("The Figma link, including ?node-id=") }, ["url"]) },
  { name: "create_draft_theme", description: "Create a new unpublished draft theme on the connected Shopify store by duplicating the live theme (the live theme is only read). Call it only when the user asked for a draft theme, a preview theme or to test on the store. It refuses if the live theme is a different theme from the repo's (then tell the user and offer source \"repo\"). With source \"repo\" it makes a standalone draft of the repo's theme instead of copying the live one.", parameters: obj({ source: str("'live' (default) or 'repo'") }, []) },
  { name: "push_draft_theme", description: "Upload the repo's current theme files to this chat's draft theme on the store, never the live theme. Call it only when the user asked to push, update or preview their changes on the store. Needs create_draft_theme first.", parameters: obj({}, []) },
  { name: "open_pull_request", description: "Commit the changes, push branch task/<KEY> to GitHub and open a pull request linked to the task. Call it only when the user asked to open, raise or create a PR.", parameters: obj({}, []) },
  { name: "run_command", description: "Run a shell command in the repo root, e.g. `shopify theme check` or `git diff`. Only `shopify theme check` and `shopify theme package` are allowed from Shopify CLI. No pushing or publishing.", parameters: obj({ command: str("The shell command") }, ["command"]) },
];

/** Resolves a model-supplied path and refuses anything outside the checkout. */
function inside(cwd: string, p: unknown) {
  const full = path.resolve(cwd, String(p ?? "."));
  if (full !== cwd && !full.startsWith(cwd + path.sep)) throw new Error(`${p} is outside the repo`);
  return full;
}
const clip = (s: string) => (s.length > MAX_OUT ? s.slice(0, MAX_OUT) + `\n… (${s.length - MAX_OUT} more characters cut)` : s);

// Tokens the app holds are not passed to the model's shell, except the ones a build is given on purpose.
const HIDDEN_ENV = ["GITHUB_TOKEN", "FIGMA_TOKEN", "VISION_SECRET_KEY", "DATABASE_URL"];
function shellEnv(extra: Record<string, string>) {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const k of HIDDEN_ENV) delete env[k];
  return { ...env, ...extra };
}

function sh(command: string, cwd: string, extraEnv: Record<string, string> = {}) {
  return new Promise<string>((resolve) => {
    exec(command, { cwd, env: shellEnv(extraEnv), timeout: 120_000, maxBuffer: 4 * 1024 * 1024, shell: "/bin/bash" }, (err, stdout, stderr) => {
      const out = [stdout, stderr].filter(Boolean).join("\n").trim();
      resolve(err && !out ? `Error: ${err.message}` : (err ? `Exit code ${err.code ?? "?"}\n` : "") + (out || "(no output)"));
    });
  });
}

async function walk(dir: string, root: string, out: string[]) {
  for (const e of await fs.readdir(dir, { withFileTypes: true })) {
    if (out.length >= 300 || IGNORE.has(e.name)) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) await walk(full, root, out);
    else out.push(path.relative(root, full));
  }
}

export type ToolContext = { chatId: string; ask: string };
// Words the user's latest message must contain before an outside action runs: a guard against a model acting on its own idea.
const INTENT: Record<string, RegExp> = {
  create_draft_theme: /\b(draft|preview|unpublished|duplicate|copy|test)\b[^.\n]{0,40}\btheme\b|\btheme\b[^.\n]{0,40}\b(draft|preview|store|shopify)\b|\bon the store\b/i,
  push_draft_theme: /\b(push|upload|deploy|update|sync|send|preview|put)\b/i,
  open_pull_request: /\b(pr|pull request|raise|open|create|push|submit)\b/i,
};

/** Runs one tool call and returns text for the model. Errors are returned, not thrown, so the model can recover. */
export async function runTool(cwd: string, name: string, args: Record<string, unknown>, env: Record<string, string> = {}, ctx?: ToolContext): Promise<string> {
  try {
    if (INTENT[name] && ctx && !INTENT[name].test(ctx.ask)) return `Refused: the user's message doesn't ask for this. Do ${name} only when they ask for it, and tell them what you can do instead.`;
    switch (name) {
      case "horizon_read": {
        const root = await ensureReference();
        return clip(await fs.readFile(inside(root, args.path), "utf8"));
      }
      case "horizon_search": {
        const root = await ensureReference();
        const dir = inside(root, args.path ?? ".");
        const pattern = String(args.pattern ?? "").replace(/'/g, `'\\''`);
        return clip(await sh(`grep -rnE --exclude-dir=.git -- '${pattern}' '${path.relative(root, dir) || "."}' | head -120`, root));
      }
      case "create_draft_theme": return clip(await createDraftThemeOp(ctx!.chatId, String(args.source ?? "live")));
      case "push_draft_theme": return clip(await pushDraftThemeOp(ctx!.chatId));
      case "open_pull_request": return clip(await openPrOp(ctx!.chatId));
      case "list_files": {
        const out: string[] = [];
        await walk(inside(cwd, args.path), cwd, out);
        return out.join("\n") || "(empty)";
      }
      case "read_file": {
        const full = inside(cwd, args.path);
        if (/\.(png|jpe?g|gif|webp|avif)$/i.test(full)) return "This is an image and you cannot view images. Ask the user to describe it.";
        return clip(await fs.readFile(full, "utf8"));
      }
      case "write_file": {
        const full = inside(cwd, args.path);
        await fs.mkdir(path.dirname(full), { recursive: true });
        await fs.writeFile(full, String(args.content ?? ""));
        return `Wrote ${args.path}`;
      }
      case "edit_file": {
        const full = inside(cwd, args.path);
        const text = await fs.readFile(full, "utf8");
        const oldText = String(args.old_text ?? "");
        const count = oldText ? text.split(oldText).length - 1 : 0;
        if (count !== 1) return `old_text was found ${count} times in ${args.path}; it must match exactly once. Read the file and try again.`;
        await fs.writeFile(full, text.replace(oldText, () => String(args.new_text ?? "")));
        return `Edited ${args.path}`;
      }
      case "search": {
        const dir = inside(cwd, args.path ?? ".");
        const pattern = String(args.pattern ?? "").replace(/'/g, `'\\''`);
        return clip(await sh(`grep -rnE --exclude-dir=.git --exclude-dir=node_modules -- '${pattern}' '${path.relative(cwd, dir) || "."}' | head -200`, cwd));
      }
      case "figma_frame":
        return clip(await figmaFrame(String(args.url ?? ""), env.FIGMA_TOKEN));
      case "run_command": {
        const command = String(args.command ?? "");
        if (BLOCKED.some((re) => re.test(command))) return "Refused: Vision Build may not push, publish or delete outside the repo. The user does that.";
        const theme = command.match(/\bshopify\s+theme\s+([a-z-]+)/);
        if (theme && !SHOPIFY_THEME_COMMANDS.includes(theme[1])) return `Refused: \`shopify theme ${theme[1]}\` does not exist. Real subcommands: ${SHOPIFY_THEME_COMMANDS.join(", ")}. To look at files, use read_file, list_files or search.`;
        if (theme && !SHOPIFY_RUNNABLE.includes(theme[1])) return `Refused: \`shopify theme ${theme[1]}\` needs a store login, runs until stopped, or changes the store. You may run only ${SHOPIFY_RUNNABLE.map((c) => `shopify theme ${c}`).join(" and ")}. Mention other commands in your answer for the user to run.`;
        return clip(await sh(command, cwd, env));
      }
      default:
        return `Unknown tool ${name}. Use one of: ${TOOLS.map((t) => t.name).join(", ")}.`;
    }
  } catch (e) {
    return `Error: ${e instanceof Error ? e.message : String(e)}`;
  }
}
