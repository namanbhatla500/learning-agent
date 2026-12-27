import type { ConversationInput } from "../conversations/model.js";

export interface SourceDiagnostic {
  severity: "warning" | "error";
  sourceConversationId?: string;
  message: string;
}

export interface ParseResult {
  conversations: ConversationInput[];
  diagnostics: SourceDiagnostic[];
}

/** Connectors own source parsing; ingestion only sees provider-neutral records. */
export interface ConversationSource {
  readonly id: "chatgpt" | "the-creator";
  parse(input: unknown): ParseResult;
}
