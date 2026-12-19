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
  // Which sections each page template and section group actually uses (so "where is X" can be answered from facts).
  const usage: string[] = [];
  for (const f of [...(await names(path.join(cwd, "templates"))).values()].filter((n) => n.endsWith(".json")).map((n) => `templates/${n}`)
    .concat([...(await names(path.join(cwd, "sections"))).values()].filter((n) => n.endsWith(".json")).map((n) => `sections/${n}`))) {
    try {
      const raw = (await fs.readFile(path.join(cwd, f), "utf8")).replace(/^\/\*[\s\S]*?\*\//, "");
      const j = JSON.parse(raw) as { sections?: Record<string, { type: string; disabled?: boolean }>; order?: string[] };
      const types = (j.order ?? Object.keys(j.sections ?? {})).map((id) => j.sections?.[id]).filter(Boolean).map((s) => s!.type + (s!.disabled ? " (disabled)" : ""));
      if (types.length) usage.push(`${f}: ${types.join(", ")}`);
    } catch {}
  }
  if (usage.length) lines.push(`Sections used by each template and section group, in order:\n${usage.map((u) => `  ${u}`).join("\n")}`);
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
  // A filename match counts (3); a lone mention of a common word inside a file doesn't make a file relevant.
  return scored
    .filter((h) => h.score >= 3 || h.words.length >= 3)
    .sort((a, b) => b.score - a.score || a.file.localeCompare(b.file))
    .slice(0, 8)
    .map((h) => `- ${h.file} (matches ${h.words.join(", ")})`)
    .join("\n");
}

/** Problems in a reply: made-up CLI commands, theme files that don't exist, and a missing build format. */
export async function checkReply(cwd: string, text: string, opts: { built: boolean; read: Set<string>; skipRead?: boolean }) {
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
    if (exists && !opts.skipRead && !opts.read.has(rel)) problems.push(`You name ${rel} but have not read it. Read it with read_file, or leave it out of the answer if the task doesn't need it.`);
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

/**
 * Some models write a tool call as text in their reply instead of using the tool-call channel,
 * e.g. {"name": "search", "arguments": {...}} (sometimes with "parameters", a stray brace or a code fence).
 * Pulls those out so they run as tools instead of showing up as the answer.
 */
export function textToolCalls(content: string, known: string[]): { name: string; arguments: Record<string, unknown> }[] {
  const text = content.replace(/```(?:json)?/g, "").trim();
  if (!/^[\[{]/.test(text)) return [];
  const calls: { name: string; arguments: Record<string, unknown> }[] = [];
  const nameRe = /"name"\s*:\s*"([a-z_]+)"/g;
  for (const m of text.matchAll(nameRe)) {
    if (!known.includes(m[1])) continue;
    // Take the object after "arguments" / "parameters", tolerating a missing colon like the stray one seen in the wild.
    const rest = text.slice(m.index! + m[0].length);
    const k = rest.search(/(?:arguments|parameters)/);
    const argsText = k >= 0 ? rest.slice(k) : "{}";
    const start = argsText.indexOf("{");
    let depth = 0, end = -1;
    for (let i = Math.max(0, start); i < argsText.length && start >= 0; i++) {
      if (argsText[i] === "{") depth++;
      else if (argsText[i] === "}" && --depth === 0) { end = i; break; }
    }
    try { calls.push({ name: m[1], arguments: start >= 0 && end > 0 ? JSON.parse(argsText.slice(start, end + 1)) : {} }); }
    catch { calls.push({ name: m[1], arguments: {} }); }
  }
  return calls;
}

/** A reply that is only JSON or tool-call debris is not an answer. */
export const looksLikeToolDebris = (s: string) => /^\s*[\[{]/.test(s.replace(/```(?:json)?/g, "")) && /"(name|arguments|parameters)"\s*:?/.test(s);

/** Where things live in the theme editor, for "where is X" answers. */
export const EDITOR_PATHS = `Where to find things in the theme editor (Online Store > Themes > Customize):
- Pick the page at the top: Home page, Products > Default product, Collections, etc. Each page type is one templates/*.json file.
- Sections of that page are listed in the left sidebar in order; "Add section" lists every section with a preset in {% schema %}. A section only shows there if its schema has "presets" (or it is already in the template JSON).
- A section's settings and blocks open when you click it. Header, announcement bar and footer are section groups (sections/header-group.json, footer-group.json), shown at the top and bottom of every page.`;

/** "Where is X?", "why can't I see X?": a question about the current state, answered in prose, not a plan. */
export const isLocateQuestion = (q: string) =>
  /\b(where|which (file|section|template|page))\b[^.?]{0,60}\b(is|are|was|did|can)\b|\b(can'?t|cannot|don'?t|do not|unable to)\s+(see|find|locate|get)\b|\bnot (showing|visible|appearing|there)\b|\bwhy (is|isn'?t|can'?t|doesn'?t)\b/i.test(q);
