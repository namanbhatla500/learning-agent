import { z } from "zod";

export const NoteSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  topic: z.string().min(1),
  content: z.string(),
  /** Internal Learning Agent IDs keep references unambiguous across providers. */
  conversationIds: z.array(z.string().min(1)),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  tags: z.array(z.string()),
});
export type Note = z.infer<typeof NoteSchema>;
