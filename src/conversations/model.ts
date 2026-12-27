import { z } from "zod";

export const ConversationSourceIdSchema = z.string().trim().min(1);
export type ConversationSourceId = z.infer<typeof ConversationSourceIdSchema>;

export const MessageRoleSchema = z.enum(["system", "developer", "user", "assistant", "tool", "unknown"]);
export type MessageRole = z.infer<typeof MessageRoleSchema>;

export const ConversationMessageSchema = z.object({
  id: z.string().min(1),
  role: MessageRoleSchema,
  content: z.string(),
  timestamp: z.string().datetime().optional(),
  /** Provider-specific fields, including content parts and tool call details. */
  sourceMetadata: z.record(z.unknown()).default({}),
});
export type ConversationMessage = z.infer<typeof ConversationMessageSchema>;

export const ConversationSchema = z.object({
  id: z.string().min(1),
  source: ConversationSourceIdSchema,
  sourceConversationId: z.string().min(1),
  /** Provider-owned modification time, normalized to ISO 8601 when available. */
  sourceUpdatedAt: z.string().datetime().optional(),
  title: z.string(),
  messages: z.array(ConversationMessageSchema),
  sourceMetadata: z.record(z.unknown()).default({}),
  /** Complete source record, retained so normalization never destroys source data. */
  originalSourceData: z.unknown(),
  importedAt: z.string().datetime(),
  ingestedAt: z.string().datetime(),
});
export type Conversation = z.infer<typeof ConversationSchema>;

export const ConversationInputSchema = z.object({
  source: ConversationSourceIdSchema,
  sourceConversationId: z.string().min(1),
  sourceUpdatedAt: z.string().datetime().optional(),
  title: z.string(),
  messages: z.array(ConversationMessageSchema),
  sourceMetadata: z.record(z.unknown()).default({}),
  originalSourceData: z.unknown(),
  importedAt: z.string().datetime().optional(),
});
export type ConversationInput = z.input<typeof ConversationInputSchema>;

export function identifySource(value: unknown): ConversationSourceId {
  return ConversationSourceIdSchema.parse(value);
}
