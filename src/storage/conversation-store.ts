import type { Conversation } from "../conversations/model.js";

export interface ConversationStore {
  get(source: Conversation["source"], sourceConversationId: string): Promise<Conversation | undefined>;
  save(conversation: Conversation): Promise<"created" | "exists">;
  list(): Promise<Conversation[]>;
}
