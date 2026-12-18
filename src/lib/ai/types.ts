export type AiToolCall = { name: string; arguments: Record<string, unknown> };

export type AiMessage = {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  /** Tool calls the assistant made in this message. */
  toolCalls?: AiToolCall[];
  /** For role "tool": which tool this result answers. */
  toolName?: string;
};

export type AiTool = {
  name: string;
  description: string;
  /** JSON Schema for the tool's arguments. */
  parameters: Record<string, unknown>;
};

export type AiChatRequest = {
  messages: AiMessage[];
  model?: string;
  /** JSON Schema the reply must follow (structured output). */
  format?: Record<string, unknown>;
  tools?: AiTool[];
  temperature?: number;
  /** Context window in tokens for this request. */
  numCtx?: number;
  signal?: AbortSignal;
};

export type AiChatResult = { content: string; toolCalls: AiToolCall[] };

/** The AI backend isn't running, or lacks the model. The message is safe to show to the user. */
export class AiUnavailableError extends Error {}
