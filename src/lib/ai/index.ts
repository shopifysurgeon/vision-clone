import "server-only";
/**
 * The one place the app talks to a language model. Everything else imports from "@/lib/ai".
 * The prototype uses a local Ollama server; to swap providers, replace the import below
 * with another module that exports the same `chat` and `DEFAULT_MODEL`.
 */
export { chat, DEFAULT_MODEL } from "./ollama";
export { AiUnavailableError } from "./types";
export type { AiMessage, AiTool, AiToolCall, AiChatRequest, AiChatResult } from "./types";
