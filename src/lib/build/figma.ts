import "server-only";

/** Parses a Figma link into a file key and node id ("12-34" in the URL is "12:34" in the API). */
export function parseFigmaUrl(url: string) {
  const m = url.match(/figma\.com\/(?:design|file|proto|board)\/([A-Za-z0-9]+)/);
  if (!m) return null;
  const node = new URL(url).searchParams.get("node-id");
  return { key: m[1], node: node ? node.replace("-", ":") : null };
}

type Paint = { type: string; visible?: boolean; color?: { r: number; g: number; b: number }; opacity?: number; gradientStops?: { color: { r: number; g: number; b: number } }[] };
type FNode = {
  id: string; name: string; type: string; visible?: boolean; characters?: string;
  absoluteBoundingBox?: { width: number; height: number };
  layoutMode?: string; itemSpacing?: number; paddingLeft?: number; paddingRight?: number; paddingTop?: number; paddingBottom?: number;
  primaryAxisAlignItems?: string; counterAxisAlignItems?: string;
  cornerRadius?: number; fills?: Paint[]; strokes?: Paint[]; strokeWeight?: number; opacity?: number;
  effects?: { type: string; visible?: boolean; radius?: number; offset?: { x: number; y: number }; color?: { r: number; g: number; b: number; a: number } }[];
  style?: { fontFamily?: string; fontSize?: number; fontWeight?: number; lineHeightPx?: number; letterSpacing?: number; textAlignHorizontal?: string; textCase?: string };
  children?: FNode[];
};

const hex = (c: { r: number; g: number; b: number }) => "#" + [c.r, c.g, c.b].map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("");
const fill = (ps?: Paint[]) => (ps ?? []).filter((p) => p.visible !== false).map((p) =>
  p.type === "SOLID" && p.color ? hex(p.color) + (p.opacity !== undefined && p.opacity < 1 ? ` @${Math.round(p.opacity * 100)}%` : "")
  : p.type.startsWith("GRADIENT") ? `${p.type.toLowerCase()}(${(p.gradientStops ?? []).map((s) => hex(s.color)).join(", ")})`
  : p.type === "IMAGE" ? "image" : p.type.toLowerCase()).join(", ");
const n = (v?: number) => (v === undefined ? "" : String(Math.round(v * 10) / 10));

/** One design node as a line of CSS-like facts, then its children, indented. Capped so it fits a small model's context. */
function describe(node: FNode, depth: number, maxDepth: number, out: string[], budget: { left: number }) {
  if (node.visible === false || budget.left <= 0) return;
  budget.left--;
  const bits: string[] = [];
  const b = node.absoluteBoundingBox;
  if (b) bits.push(`${n(b.width)}×${n(b.height)}`);
  if (node.layoutMode && node.layoutMode !== "NONE") {
    bits.push(`flex ${node.layoutMode === "HORIZONTAL" ? "row" : "column"}`);
    if (node.itemSpacing) bits.push(`gap ${n(node.itemSpacing)}`);
    const pad = [node.paddingTop, node.paddingRight, node.paddingBottom, node.paddingLeft];
    if (pad.some(Boolean)) bits.push(`padding ${pad.map((v) => n(v ?? 0)).join(" ")}`);
    if (node.primaryAxisAlignItems && node.primaryAxisAlignItems !== "MIN") bits.push(`justify ${node.primaryAxisAlignItems.toLowerCase()}`);
    if (node.counterAxisAlignItems && node.counterAxisAlignItems !== "MIN") bits.push(`align ${node.counterAxisAlignItems.toLowerCase()}`);
  }
  const bg = fill(node.fills);
  if (node.type === "TEXT") {
    const s = node.style ?? {};
    bits.push(`"${(node.characters ?? "").replace(/\s+/g, " ").slice(0, 120)}"`);
    bits.push(`font ${s.fontFamily ?? "?"} ${n(s.fontSize)}px/${n(s.lineHeightPx)}px weight ${s.fontWeight ?? "?"}`);
    if (s.letterSpacing) bits.push(`letter-spacing ${n(s.letterSpacing)}px`);
    if (s.textAlignHorizontal && s.textAlignHorizontal !== "LEFT") bits.push(`text-align ${s.textAlignHorizontal.toLowerCase()}`);
    if (s.textCase && s.textCase !== "ORIGINAL") bits.push(`text-transform ${s.textCase.toLowerCase()}`);
    if (bg) bits.push(`color ${bg}`);
  } else if (bg) bits.push(`background ${bg}`);
  if (node.cornerRadius) bits.push(`radius ${n(node.cornerRadius)}`);
  const stroke = fill(node.strokes);
  if (stroke) bits.push(`border ${n(node.strokeWeight)}px ${stroke}`);
  for (const e of node.effects ?? []) if (e.visible !== false && e.type.includes("SHADOW") && e.color) bits.push(`shadow ${n(e.offset?.x)} ${n(e.offset?.y)} ${n(e.radius)} ${hex(e.color)}`);
  if (node.opacity !== undefined && node.opacity < 1) bits.push(`opacity ${n(node.opacity)}`);
  out.push(`${"  ".repeat(depth)}- ${node.type} "${node.name}" ${bits.join(", ")}`);
  if (depth < maxDepth) for (const c of node.children ?? []) describe(c, depth + 1, maxDepth, out, budget);
  else if (node.children?.length) out.push(`${"  ".repeat(depth + 1)}(… ${node.children.length} children not shown; ask for a deeper node link)`);
}

/** Reads a Figma frame and returns its layout, colours and type as CSS-like text. */
export async function figmaFrame(url: string, token: string | undefined, depth = 5) {
  if (!token) return "Figma isn't connected for this user, so I can't read the link. Ask the user to connect Figma in Settings, or to paste the design details.";
  const ref = parseFigmaUrl(url);
  if (!ref) return `That isn't a Figma design link: ${url}`;
  if (!ref.node) return "This Figma link has no node-id, so it points at the whole file. Ask for a link to one frame (right click the frame in Figma, Copy link).";
  const headers = { Authorization: `Bearer ${token}` };
  const res = await fetch(`https://api.figma.com/v1/files/${ref.key}/nodes?ids=${encodeURIComponent(ref.node)}&geometry=omit`, { headers });
  if (res.status === 403 || res.status === 401) return `Figma refused access (${res.status}). The connected Figma account may not have this file, or its sign-in expired.`;
  if (!res.ok) return `Figma returned ${res.status}: ${(await res.text()).slice(0, 200)}`;
  const data = (await res.json()) as { name?: string; nodes: Record<string, { document: FNode } | null> };
  const root = data.nodes[ref.node]?.document;
  if (!root) return `Figma has no node ${ref.node} in that file.`;
  const out: string[] = [`Figma file "${data.name ?? ref.key}", node ${ref.node}. Sizes are px in design space.`];
  describe(root, 0, depth, out, { left: 120 });
  // The frame's rendered image URL, so the user (who can see images) can compare.
  const img = await fetch(`https://api.figma.com/v1/images/${ref.key}?ids=${encodeURIComponent(ref.node)}&format=png&scale=1`, { headers }).then((r) => r.json()).catch(() => null) as { images?: Record<string, string> } | null;
  const imgUrl = img?.images?.[ref.node];
  return out.join("\n") + (imgUrl ? `\nRendered image (expires in about 30 days): ${imgUrl}` : "");
}
