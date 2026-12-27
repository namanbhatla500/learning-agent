import { z } from "zod";
import type { Conversation, ConversationInput } from "../../conversations/model.js";
import type { ConversationSource, ParseResult } from "../types.js";

const ChatNodeSchema = z.object({
  id: z.string().optional(),
  parent: z.string().nullable().optional(),
  children: z.array(z.string()).optional(),
  message: z.object({
    id: z.string().optional(),
    author: z.object({ role: z.string().optional(), name: z.string().optional() }).optional(),
    create_time: z.number().nullable().optional(),
    content: z.object({ content_type: z.string().optional(), parts: z.array(z.unknown()).optional() }).passthrough().optional(),
    metadata: z.record(z.unknown()).optional(),
  }).passthrough().nullable().optional(),
}).passthrough();

const ChatConversationSchema = z.object({
  id: z.string().optional(),
  conversation_id: z.string().optional(),
  title: z.string().optional(),
  create_time: z.number().nullable().optional(),
  update_time: z.number().nullable().optional(),
  current_node: z.string().optional(),
  mapping: z.record(ChatNodeSchema).optional(),
}).passthrough();

function timestamp(seconds: number | null | undefined): string | undefined {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return undefined;
  const date = new Date(seconds * 1000);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

function extractText(content: unknown): { text: string; unsupported: boolean } {
  if (!content || typeof content !== "object") return { text: "", unsupported: true };
  const candidate = content as { content_type?: unknown; parts?: unknown };
  if (!Array.isArray(candidate.parts)) return { text: "", unsupported: true };
  const texts: string[] = [];
  let unsupported = candidate.content_type !== "text" && candidate.content_type !== undefined;
  for (const part of candidate.parts) {
    if (typeof part === "string") texts.push(part);
    else if (part && typeof part === "object" && "text" in part && typeof (part as { text: unknown }).text === "string") texts.push((part as { text: string }).text);
    else unsupported = true;
  }
  return { text: texts.join("\n"), unsupported };
}

type MessageNodeSelection =
  | { messageIds: string[]; activeBranchSelected: true }
  | { messageIds: string[]; activeBranchSelected: false; reason: "missing_current_node" | "invalid_current_node" };

function chooseMessageNodes(mapping: Record<string, z.infer<typeof ChatNodeSchema>>, currentNode?: string): MessageNodeSelection {
  // Prefer the active branch, walking parents back to root. If it is absent or
  // malformed, traverse the graph in stable insertion order and retain all nodes.
  if (currentNode && mapping[currentNode]) {
    const path: string[] = [];
    const seen = new Set<string>();
    let nodeId: string | undefined = currentNode;
    while (nodeId && mapping[nodeId] && !seen.has(nodeId)) {
      seen.add(nodeId);
      if (mapping[nodeId]?.message) path.push(nodeId);
      nodeId = mapping[nodeId]?.parent ?? undefined;
    }
    return { messageIds: path.reverse(), activeBranchSelected: true };
  }
  return {
    messageIds: Object.keys(mapping).filter((id) => Boolean(mapping[id]?.message)),
    activeBranchSelected: false,
    reason: currentNode ? "invalid_current_node" : "missing_current_node",
  };
}

export class ChatGPTExportParser implements ConversationSource {
  readonly id = "chatgpt" as const;

  resolveSourceUpdatedAt(conversation: Conversation): string | undefined {
    if (conversation.sourceUpdatedAt) return conversation.sourceUpdatedAt;
    if (conversation.source !== this.id) return undefined;
    const metadataTime = conversation.sourceMetadata.updateTime;
    if (typeof metadataTime === "number") return timestamp(metadataTime);
    const original = conversation.originalSourceData;
    if (original && typeof original === "object" && "update_time" in original && typeof original.update_time === "number") {
      return timestamp(original.update_time);
    }
    return undefined;
  }

  parse(input: unknown): ParseResult {
    const diagnostics: ParseResult["diagnostics"] = [];
    const records = Array.isArray(input) ? input :
      input && typeof input === "object" && Array.isArray((input as { conversations?: unknown }).conversations)
        ? (input as { conversations: unknown[] }).conversations : null;
    if (!records) return { conversations: [], diagnostics: [{ severity: "error", message: "Expected a conversations array (or an object containing one)." }] };

    const conversations: ConversationInput[] = [];
    records.forEach((raw, index) => {
      const parsed = ChatConversationSchema.safeParse(raw);
      if (!parsed.success) {
        diagnostics.push({ severity: "error", message: `Skipped conversation at index ${index}: ${parsed.error.issues.map((issue) => issue.message).join("; ")}` });
        return;
      }
      const record = parsed.data;
      const sourceId = record.id ?? record.conversation_id;
      if (!sourceId) {
        diagnostics.push({ severity: "error", message: `Skipped conversation at index ${index}: missing source conversation ID.` });
        return;
      }
      const mapping = record.mapping ?? {};
      const sourceUpdatedAt = timestamp(record.update_time);
      const selection = chooseMessageNodes(mapping, record.current_node);
      const messageIds = selection.messageIds;
      if (!selection.activeBranchSelected && messageIds.length > 0) {
        const detail = selection.reason === "missing_current_node"
          ? "current_node is missing"
          : `current_node \"${record.current_node}\" does not exist in mapping`;
        diagnostics.push({
          severity: "warning",
          sourceConversationId: sourceId,
          message: `Could not determine the active branch because ${detail}; selected all message nodes in mapping order.`,
        });
      }
      if (messageIds.length === 0) diagnostics.push({ severity: "warning", sourceConversationId: sourceId, message: "No message nodes could be selected; mapping may be absent or empty." });
      const messages: ConversationInput["messages"] = [];
      for (const nodeId of messageIds) {
        const node = mapping[nodeId];
        const message = node?.message;
        if (!message) continue;
        const roleName = message.author?.role ?? "unknown";
        const role = ["system", "developer", "user", "assistant", "tool"].includes(roleName) ? roleName as ConversationInput["messages"][number]["role"] : "unknown";
        const extracted = extractText(message.content);
        if (extracted.unsupported) diagnostics.push({ severity: "warning", sourceConversationId: sourceId, message: `Message ${message.id ?? nodeId} contains unsupported or non-text content; raw source content was retained.` });
        messages.push({
          id: message.id ?? nodeId,
          role,
          content: extracted.text,
          ...(timestamp(message.create_time) ? { timestamp: timestamp(message.create_time) } : {}),
          sourceMetadata: { nodeId, parentNodeId: node?.parent ?? null, authorName: message.author?.name ?? null, metadata: message.metadata ?? {} },
        });
      }
      conversations.push({
        source: "chatgpt",
        sourceConversationId: sourceId,
        ...(sourceUpdatedAt ? { sourceUpdatedAt } : {}),
        title: record.title ?? "Untitled conversation",
        messages,
        sourceMetadata: { createTime: record.create_time ?? null, updateTime: record.update_time ?? null, currentNode: record.current_node ?? null, mappingNodeCount: Object.keys(mapping).length },
        originalSourceData: raw,
      });
    });
    return { conversations, diagnostics };
  }
}
