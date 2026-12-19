import "server-only";
import fs from "node:fs/promises";
import path from "node:path";

/**
 * Facts the build chat gets before the model says anything, and the checks run on its answers.
 * Small local models skip tool calls and fill gaps from memory, so the runner reads the repo
 * itself, hands the model a map of what exists, and rejects answers that name things that don't.
 */

/** Real `shopify theme` subcommands (Shopify CLI 3.x/4.x). Anything else is made up. */
export const SHOPIFY_THEME_COMMANDS = [
  "check", "console", "delete", "dev", "duplicate", "info", "init", "language-server", "list",
  "metafields", "open", "package", "preview", "profile", "publish", "pull", "push", "rename", "share",
];
/** Subcommands the build chat may run itself: the rest need a store, run forever or change the store. */
export const SHOPIFY_RUNNABLE = ["check", "package"];

const THEME_DIRS = ["templates", "sections", "blocks", "snippets", "layout", "config", "assets", "locales"];
const STOP = new Set(["the", "and", "for", "with", "from", "this", "that", "new", "update", "add", "make", "page", "pages", "three", "two", "one", "swap", "on", "of", "to", "in", "a"]);

async function names(dir: string) {
  return (await fs.readdir(dir).catch(() => [] as string[])).filter((n) => !n.startsWith(".")).sort();
}

/** A short map of the theme: every template, section, block and snippet by name, assets counted. */
export async function repoMap(cwd: string) {
  const lines: string[] = [];
  const top = await names(cwd);
  lines.push(`Top level: ${top.join(", ")}`);
  for (const d of THEME_DIRS) {
    const n = await names(path.join(cwd, d));
    if (!n.length) continue;
    lines.push(d === "assets" || d === "locales" ? `${d}/ (${n.length} files)` : `${d}/: ${n.join(", ")}`);
  }
  const plans = await names(path.join(cwd, "plans"));
  if (plans.length) lines.push(`plans/: ${plans.join(", ")}`);
  return lines.join("\n");
}

// Words people use for page types, mapped to the names Shopify files use.
const ALIASES: Record<string, string> = { pdp: "product", pdps: "product", plp: "collection", plps: "collection", homepage: "index", home: "index", checkout: "cart" };

/**
 * Theme files whose names or settings match words from the task title and description.
 * A match in the file name counts more than one inside the file, so templates/product.json
 * and sections/hero.liquid come before every block that merely mentions "product".
 */
export async function relevantFiles(cwd: string, taskTitle: string, taskDescription: string) {
  const raw = `${taskTitle} ${taskDescription}`.toLowerCase().match(/[a-z]{3,}/g) ?? [];
  const words = [...new Set(raw.map((w) => ALIASES[w] ?? w).filter((w) => w.length >= 4 && !STOP.has(w)).map((w) => w.replace(/s$/, "")))].slice(0, 12);
  const scored: { file: string; score: number; words: string[] }[] = [];
  for (const d of THEME_DIRS.filter((x) => x !== "assets" && x !== "locales")) {
    for (const n of await names(path.join(cwd, d))) {
      const rel = `${d}/${n}`;
      const text = (await fs.readFile(path.join(cwd, rel), "utf8").catch(() => "")).toLowerCase();
      let score = 0;
      const matched: string[] = [];
      for (const w of words) {
        if (n.toLowerCase().includes(w)) { score += 3; matched.push(w); }
        else if (text.includes(`"${w}`) || text.includes(`${w}_`)) { score += 1; matched.push(w); }
      }
      if (score) scored.push({ file: rel, score: score + (d === "templates" ? 1 : 0), words: matched });
    }
  }
  return scored
    .sort((a, b) => b.score - a.score || a.file.localeCompare(b.file))
    .slice(0, 15)
    .map((h) => `- ${h.file} (matches ${h.words.join(", ")})`)
    .join("\n");
}

/** Problems in a reply: made-up CLI commands, theme files that don't exist, and a missing build format. */
export async function checkReply(cwd: string, text: string, opts: { built: boolean; read: Set<string> }) {
  const problems: string[] = [];
  for (const m of text.matchAll(/shopify\s+theme\s+([a-z-]+)/gi)) {
    if (!SHOPIFY_THEME_COMMANDS.includes(m[1].toLowerCase())) problems.push(`\`shopify theme ${m[1]}\` is not a Shopify CLI command. Real ones: ${SHOPIFY_THEME_COMMANDS.join(", ")}.`);
  }
  const seen = new Set<string>();
  for (const m of text.matchAll(/\b((?:templates|sections|blocks|snippets|layout|config|assets|locales|pages)\/[\w.\-/]+\.(?:liquid|json|css|js))\b/g)) {
    const rel = m[1];
    if (seen.has(rel)) continue;
    seen.add(rel);
    const exists = await fs.access(path.join(cwd, rel)).then(() => true, () => false);
    const proposedNew = new RegExp(`(new|create|add)[^\\n]{0,60}${rel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "i").test(text);
    if (exists && !opts.read.has(rel)) problems.push(`You name ${rel} but have not read it. Read it with read_file, or leave it out of the answer if the task doesn't need it.`);
    if (!exists && !proposedNew) problems.push(`${rel} does not exist in this repo. If you mean to create it, say so; otherwise name a real file from the repo map.`);
  }
  if (/\bpages\/[\w.-]+\.liquid/.test(text)) problems.push("Shopify themes have no pages/ folder. Pages are templates/*.json that list sections.");
  // Plans and changes use the build format; questions get a plain answer.
  if (opts.built) for (const h of ["## Plan", "## Check in the preview"]) {
    if (!text.includes(h)) problems.push(`You changed files, so use the build format with the heading "${h}".`);
  }
  return [...new Set(problems)];
}

/** Removes <think> blocks some models leave in their content. */
export const stripThinking = (s: string) => s.replace(/<think>[\s\S]*?<\/think>/g, "").trim();

/** "Can you access the store?", "which repo are you on?": about Build itself, not about the task. */
export const isCapabilityQuestion = (q: string) =>
  /\b(can|could|do|are|will|is)\s+(you|it|vision|build)\b[^.?]{0,60}\b(access|connect|connected|push|publish|reach|open|log\s?in|use|create|upload|deploy|see)\b[^.?]{0,60}\b(store|shopify|draft theme|theme|figma|github|repo|token|preview|images?)\b/i.test(q) ||
  /\b(which|what)\s+(shopify\s+)?(store|repo|repository|account|accounts)\b[^.?]{0,40}\b(connected|using|working|on)\b/i.test(q);
