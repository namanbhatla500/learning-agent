import { z } from "zod";
import { ConversationInputSchema } from "../../conversations/model.js";
import type { ConversationInput } from "../../conversations/model.js";
import type { ConversationSource, ParseResult } from "../types.js";

/** Stable boundary for future API, event stream, or direct caller integration. */
export const CreatorConversationEventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("conversation.snapshot"), conversation: ConversationInputSchema }),
  z.object({ type: z.literal("conversation.message"), conversation: ConversationInputSchema, eventId: z.string().min(1) }),
]);
export type CreatorConversationEvent = z.infer<typeof CreatorConversationEventSchema>;

export class CreatorSourceAdapter implements ConversationSource {
  readonly id = "the-creator" as const;
  parse(input: unknown): ParseResult {
    const events = Array.isArray(input) ? input : [input];
    const conversations: ConversationInput[] = [];
    const diagnostics: ParseResult["diagnostics"] = [];
    for (const [index, event] of events.entries()) {
      const result = CreatorConversationEventSchema.safeParse(event);
      if (!result.success) {
        diagnostics.push({ severity: "error", message: `Rejected Creator event at index ${index}: ${result.error.issues.map((issue) => issue.message).join("; ")}` });
        continue;
      }
      conversations.push(result.data.conversation);
    }
    return { conversations, diagnostics };
  }
}
