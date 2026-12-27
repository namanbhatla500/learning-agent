import type { Conversation } from "../conversations/model.js";

export interface ConversationStore {
  get(source: Conversation["source"], sourceConversationId: string): Promise<Conversation | undefined>;
  getById(id: string): Promise<Conversation | undefined>;
  save(conversation: Conversation): Promise<"created" | "exists">;
  /** Replace only if the stored snapshot still matches the one read by the caller. */
  update(conversation: Conversation, expectedCurrent: Conversation): Promise<"updated" | "conflict">;
  list(): Promise<Conversation[]>;
}
