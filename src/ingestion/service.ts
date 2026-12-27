import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { ConversationInputSchema, ConversationSchema, identifySource, type Conversation } from "../conversations/model.js";
import type { ConversationSource, SourceDiagnostic } from "../connectors/types.js";
import type { ConversationStore } from "../storage/conversation-store.js";

export type IngestionOutcome = "created" | "updated" | "unchanged" | "outdated" | "conflicted" | "failed";
export interface ItemIngestionResult { sourceConversationId?: string; status: IngestionOutcome; error?: string }
export interface IngestionResult { results: ItemIngestionResult[]; diagnostics: SourceDiagnostic[] }

function sameSnapshotContent(left: Conversation, right: Conversation): boolean {
  const messagesForComparison = (conversation: Conversation) => conversation.messages.map((message) => {
    if (conversation.source !== "chatgpt" || !("content" in message.sourceMetadata)) return message;
    // Older ChatGPT imports copied the complete raw content object into each
    // message's sourceMetadata; the full conversation record already contains it.
    const { content: _legacyRawContent, ...sourceMetadata } = message.sourceMetadata;
    return { ...message, sourceMetadata };
  });
  return isDeepStrictEqual(
    {
      source: left.source,
      sourceConversationId: left.sourceConversationId,
      title: left.title,
      messages: messagesForComparison(left),
      sourceMetadata: left.sourceMetadata,
      originalSourceData: left.originalSourceData,
    },
    {
      source: right.source,
      sourceConversationId: right.sourceConversationId,
      title: right.title,
      messages: messagesForComparison(right),
      sourceMetadata: right.sourceMetadata,
      originalSourceData: right.originalSourceData,
    },
  );
}

function sourceTime(conversation: Conversation, source: ConversationSource): number | undefined {
  const value = conversation.sourceUpdatedAt ?? source.resolveSourceUpdatedAt?.(conversation);
  if (value === undefined) return undefined;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function compareFreshness(existing: Conversation, incoming: Conversation, source: ConversationSource): "newer" | "unchanged" | "outdated" | "conflicted" {
  const existingTime = sourceTime(existing, source);
  const incomingTime = sourceTime(incoming, source);
  const contentMatches = sameSnapshotContent(existing, incoming);

  if (existingTime !== undefined && incomingTime !== undefined) {
    if (incomingTime < existingTime) return "outdated";
    if (incomingTime > existingTime) return "newer";
  }
  return contentMatches ? "unchanged" : "conflicted";
}

export class IngestionService {
  private readonly sources = new Map<string, ConversationSource>();
  constructor(private readonly store: ConversationStore, sources: ConversationSource[] = []) {
    for (const source of sources) this.registerSource(source);
  }

  registerSource(source: ConversationSource): void {
    const sourceId = identifySource(source.id);
    if (this.sources.has(sourceId)) throw new Error(`Source already registered: ${sourceId}`);
    this.sources.set(sourceId, source);
  }

  async ingest(sourceId: string, payload: unknown): Promise<IngestionResult> {
    let normalizedSourceId: string;
    try {
      normalizedSourceId = identifySource(sourceId);
    } catch {
      return { results: [{ status: "failed", error: "Invalid source identifier." }], diagnostics: [] };
    }
    const source = this.sources.get(normalizedSourceId);
    if (!source) return { results: [{ status: "failed", error: `Unknown source: ${normalizedSourceId}` }], diagnostics: [] };
    let parsed: ReturnType<ConversationSource["parse"]>;
    try {
      parsed = source.parse(payload);
    } catch {
      return {
        results: [{ status: "failed", error: "Source parsing failed." }],
        diagnostics: [{ severity: "error", message: "The registered source could not parse the supplied payload." }],
      };
    }
    const results: ItemIngestionResult[] = [];
    for (const input of parsed.conversations) {
      try {
        const validated = ConversationInputSchema.parse(input);
        if (validated.source !== identifySource(source.id)) throw new Error("Connector returned a conversation for a different source.");
        let result: ItemIngestionResult | undefined;
        for (let attempt = 0; attempt < 8 && !result; attempt += 1) {
          const existing = await this.store.get(validated.source, validated.sourceConversationId);
          const now = new Date().toISOString();
          if (!existing) {
            const conversation = ConversationSchema.parse({
              ...validated,
              id: randomUUID(),
              importedAt: validated.importedAt ?? now,
              ingestedAt: now,
            }) as Conversation;
            const status = await this.store.save(conversation);
            if (status === "created") result = { sourceConversationId: conversation.sourceConversationId, status: "created" };
            continue;
          }

          const freshness = compareFreshness(existing, {
            ...validated,
            id: existing.id,
            importedAt: existing.importedAt,
            ingestedAt: existing.ingestedAt,
          } as Conversation, source);
          if (freshness !== "newer") {
            result = { sourceConversationId: existing.sourceConversationId, status: freshness };
            continue;
          }

          const updated = ConversationSchema.parse({
            ...validated,
            id: existing.id,
            source: existing.source,
            sourceConversationId: existing.sourceConversationId,
            importedAt: existing.importedAt,
            ingestedAt: now,
          }) as Conversation;
          const status = await this.store.update(updated, existing);
          if (status === "updated") result = { sourceConversationId: existing.sourceConversationId, status: "updated" };
        }
        results.push(result ?? {
          sourceConversationId: validated.sourceConversationId,
          status: "conflicted",
          error: "Concurrent changes prevented a stable conversation update.",
        });
      } catch (error) {
        results.push({ sourceConversationId: input.sourceConversationId, status: "failed", error: error instanceof Error ? error.message : String(error) });
      }
    }
    return { results, diagnostics: parsed.diagnostics };
  }
}
