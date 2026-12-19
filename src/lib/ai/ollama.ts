import "server-only";
import type { AiChatRequest, AiChatResult } from "./types";
import { AiUnavailableError } from "./types";

// Local Ollama server. Nothing leaves the machine and there is no per-token cost.
const BASE_URL = (process.env.OLLAMA_BASE_URL ?? "http://localhost:11434").replace(/\/+$/, "");
export const DEFAULT_MODEL = process.env.OLLAMA_MODEL ?? "qwen3:14b";
const NUM_CTX = Number(process.env.OLLAMA_NUM_CTX ?? 16384);

type OllamaMessage = {
  role: string;
  content: string;
  tool_calls?: { function: { name: string; arguments: Record<string, unknown> | string } }[];
  tool_name?: string;
};

export async function chat(req: AiChatRequest): Promise<AiChatResult> {
  const model = req.model ?? DEFAULT_MODEL;
  const body = {
    model,
    stream: false,
    messages: req.messages.map((m): OllamaMessage => ({
      role: m.role,
      content: m.content,
      ...(m.toolCalls?.length ? { tool_calls: m.toolCalls.map((c) => ({ function: { name: c.name, arguments: c.arguments } })) } : {}),
      ...(m.toolName ? { tool_name: m.toolName } : {}),
    })),
    ...(req.format ? { format: req.format } : {}),
    ...(req.think !== undefined ? { think: req.think } : {}),
    ...(req.tools?.length ? { tools: req.tools.map((t) => ({ type: "function", function: t })) } : {}),
    options: { num_ctx: req.numCtx ?? NUM_CTX, ...(req.temperature !== undefined ? { temperature: req.temperature } : {}) },
  };

  let res: Response;
  try {
    res = await fetch(`${BASE_URL}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: req.signal,
    });
  } catch (e) {
    if (req.signal?.aborted) throw e;
    throw new AiUnavailableError(`Can't reach Ollama at ${BASE_URL}. Start it with \`ollama serve\` (or open the Ollama app), then try again.`);
  }
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    if (res.status === 404 && /model/i.test(text)) {
      throw new AiUnavailableError(`Ollama doesn't have the model "${model}". Run \`ollama pull ${model}\`, or set OLLAMA_MODEL in .env to a model you have.`);
    }
    if (res.status === 400 && /does not support thinking/i.test(text) && req.think !== undefined) {
      return chat({ ...req, think: undefined }); // e.g. llama3.2: ask again without the reasoning switch
    }
    if (res.status === 400 && /does not support tools/i.test(text)) {
      throw new AiUnavailableError(`The model "${model}" can't use tools. Pick a model with tool support for the build chat (for example qwen3:14b) via VISION_BUILD_MODEL.`);
    }
    throw new Error(`Ollama returned ${res.status}: ${text.slice(0, 300)}`);
  }
  const data = (await res.json()) as { message?: OllamaMessage };
  const msg = data.message ?? { role: "assistant", content: "" };
  return {
    content: msg.content ?? "",
    toolCalls: (msg.tool_calls ?? []).map((c) => ({
      name: c.function.name,
      arguments: typeof c.function.arguments === "string" ? safeJson(c.function.arguments) : c.function.arguments ?? {},
    })),
  };
}

function safeJson(s: string): Record<string, unknown> {
  try { return JSON.parse(s); } catch { return {}; }
}
