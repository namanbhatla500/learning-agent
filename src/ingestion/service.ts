import { randomUUID } from "node:crypto";
import { ConversationInputSchema, ConversationSchema, type Conversation } from "../conversations/model.js";
import type { ConversationSource, SourceDiagnostic } from "../connectors/types.js";
import type { ConversationStore } from "../storage/conversation-store.js";

export interface ItemIngestionResult { sourceConversationId?: string; status: "created" | "duplicate" | "failed"; error?: string }
export interface IngestionResult { results: ItemIngestionResult[]; diagnostics: SourceDiagnostic[] }

export class IngestionService {
  private readonly sources = new Map<string, ConversationSource>();
  constructor(private readonly store: ConversationStore, sources: ConversationSource[] = []) {
    for (const source of sources) this.registerSource(source);
  }

  registerSource(source: ConversationSource): void {
    if (this.sources.has(source.id)) throw new Error(`Source already registered: ${source.id}`);
    this.sources.set(source.id, source);
  }

  async ingest(sourceId: string, payload: unknown): Promise<IngestionResult> {
    const source = this.sources.get(sourceId);
    if (!source) return { results: [{ status: "failed", error: `Unknown source: ${sourceId}` }], diagnostics: [] };
    const parsed = source.parse(payload);
    const results: ItemIngestionResult[] = [];
    for (const input of parsed.conversations) {
      try {
        const validated = ConversationInputSchema.parse(input);
        if (validated.source !== source.id) throw new Error(`Connector ${source.id} returned source ${validated.source}.`);
        const now = new Date().toISOString();
        const conversation = ConversationSchema.parse({
          ...validated,
          id: randomUUID(),
          importedAt: validated.importedAt ?? now,
          ingestedAt: now,
        }) as Conversation;
        const status = await this.store.save(conversation);
        results.push({ sourceConversationId: conversation.sourceConversationId, status: status === "created" ? "created" : "duplicate" });
      } catch (error) {
        results.push({ sourceConversationId: input.sourceConversationId, status: "failed", error: error instanceof Error ? error.message : String(error) });
      }
    }
    return { results, diagnostics: parsed.diagnostics };
  }
}
