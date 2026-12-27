import type { Conversation, ConversationInput } from "../conversations/model.js";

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
  readonly id: string;
  parse(input: unknown): ParseResult;
  /** Optional adapter for legacy stored records whose timestamp was not normalized. */
  resolveSourceUpdatedAt?(conversation: Conversation): string | undefined;
}
