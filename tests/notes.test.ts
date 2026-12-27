import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { NoteSchema } from "../src/notes/model.js";
import { MarkdownNoteRepository } from "../src/notes/repository.js";

let directory: string | undefined;
afterEach(async () => { if (directory) await rm(directory, { recursive: true, force: true }); directory = undefined; });

describe("notes foundation", () => {
  it("validates and stores notes as Markdown", async () => {
    const now = "2025-01-01T00:00:00.000Z";
    const note = { id: "note-1", title: "Spaced repetition", topic: "Learning", content: "Review over time.", conversationIds: ["learning-agent-conversation-1"], createdAt: now, updatedAt: now, tags: ["memory"] };
    expect(NoteSchema.parse(note).title).toBe("Spaced repetition");
    expect(() => NoteSchema.parse({ ...note, id: "" })).toThrow();
    directory = await mkdtemp(join(tmpdir(), "learning-notes-"));
    const repository = new MarkdownNoteRepository(directory);
    await repository.save(note);
    expect(await repository.get("note-1")).toEqual(note);
    expect(await repository.list()).toEqual([note]);
  });

  it("lists valid notes while ignoring README and unrelated or invalid Markdown", async () => {
    directory = await mkdtemp(join(tmpdir(), "learning-notes-"));
    const repository = new MarkdownNoteRepository(directory);
    const now = "2025-01-01T00:00:00.000Z";
    const note = { id: "valid-note", title: "A valid note", topic: "Testing", content: "Body.", conversationIds: ["internal-conversation-id"], createdAt: now, updatedAt: now, tags: [] };
    await writeFile(join(directory, "README.md"), "# Notes\nDocumentation lives here too.\n");
    await writeFile(join(directory, "unrelated.md"), "Some unrelated Markdown without note metadata.\n");
    await writeFile(join(directory, "invalid-note.md"), "---\n{\"id\":\"invalid\"}\n---\n\nIncomplete note data.\n");
    await repository.save(note);
    expect(await repository.list()).toEqual([note]);
  });

  it("lists an empty or not-yet-created directory as empty", async () => {
    directory = await mkdtemp(join(tmpdir(), "learning-notes-"));
    const emptyDirectory = join(directory, "empty");
    await mkdir(emptyDirectory);
    const repository = new MarkdownNoteRepository(emptyDirectory);
    expect(await repository.list()).toEqual([]);
  });
});
