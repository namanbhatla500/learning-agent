import { z } from "zod";

export const NOTE_FORMAT = "learning-agent-note" as const;
export const NOTE_SCHEMA_VERSION = 1 as const;

export const NoteSchema = z.object({
  format: z.literal(NOTE_FORMAT),
  schemaVersion: z.literal(NOTE_SCHEMA_VERSION),
  id: z.string().min(1),
  title: z.string().min(1),
  topic: z.string().min(1),
  content: z.string(),
  /** Internal Learning Agent IDs keep references unambiguous across providers. */
  conversationIds: z.array(z.string().min(1)),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  tags: z.array(z.string()),
}).strict();

export type Note = z.infer<typeof NoteSchema>;
