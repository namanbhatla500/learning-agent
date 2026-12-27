import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { NOTE_FORMAT, NOTE_SCHEMA_VERSION, NoteSchema } from "../src/notes/model.js";
import { MarkdownNoteRepository, NoteListingError, UnsupportedNoteSchemaVersionError } from "../src/notes/repository.js";

let directory: string | undefined;
afterEach(async () => { if (directory) await rm(directory, { recursive: true, force: true }); directory = undefined; });

const now = "2025-01-01T00:00:00.000Z";
function note(id = "note-1", content = "Review over time.") {
  return { format: NOTE_FORMAT, schemaVersion: NOTE_SCHEMA_VERSION, id, title: "Spaced repetition", topic: "Learning", content, conversationIds: ["internal-conversation-1"], createdAt: now, updatedAt: now, tags: ["memory"] };
}
function markdown(metadata: Record<string, unknown>, body = "A note body.\n") {
  return `---\n${JSON.stringify(metadata)}\n---\n\n${body}`;
}

describe("versioned notes", () => {
  it("validates valid version 1 notes and rejects missing, invalid, and unexpected metadata", () => {
    expect(NoteSchema.parse(note())).toEqual(note());

    const unexpected = NoteSchema.safeParse({ ...note(), sourceConversationIds: ["provider-id"] });
    expect(unexpected.success).toBe(false);
    if (!unexpected.success) {
      expect(unexpected.error.issues).toEqual(expect.arrayContaining([
        expect.objectContaining({ code: "unrecognized_keys", keys: ["sourceConversationIds"] }),
      ]));
    }

    expect(() => NoteSchema.parse({ ...note(), title: undefined })).toThrow();
    expect(() => NoteSchema.parse({ ...note(), format: "other" })).toThrow();
    expect(() => NoteSchema.parse({ ...note(), schemaVersion: 2 })).toThrow();
  });

  it("saves and retrieves current notes with their version marker intact", async () => {
    directory = await mkdtemp(join(tmpdir(), "learning-notes-"));
    const repository = new MarkdownNoteRepository(directory);
    await repository.save(note());
    const contents = await readFile(join(directory, "note-1.md"), "utf8");
    expect(contents).toContain('"format":"learning-agent-note"');
    expect(contents).toContain('"schemaVersion":1');
    expect(await repository.get("note-1")).toEqual(note());
    expect(await repository.list()).toEqual([note()]);
  });

  it("rejects unexpected metadata on save without replacing the valid note", async () => {
    directory = await mkdtemp(join(tmpdir(), "learning-notes-"));
    const repository = new MarkdownNoteRepository(directory);
    await repository.save(note());
    const original = await readFile(join(directory, "note-1.md"), "utf8");
    await expect(repository.save({ ...note(), sourceConversationIds: ["provider-id"] } as never)).rejects.toThrow(/sourceConversationIds/u);
    expect(await readFile(join(directory, "note-1.md"), "utf8")).toBe(original);
  });

  it("ignores README and unrelated Markdown while listing valid notes", async () => {
    directory = await mkdtemp(join(tmpdir(), "learning-notes-"));
    const repository = new MarkdownNoteRepository(directory);
    await writeFile(join(directory, "README.md"), "# Notes\nDocumentation lives here.\n");
    await writeFile(join(directory, "unrelated.md"), "Ordinary Markdown.\n");
    await writeFile(join(directory, "other-frontmatter.md"), "---\ntitle: Documentation\n---\n\nNot a Learning Agent note.\n");
    await repository.save(note());
    expect(await repository.list()).toEqual([note()]);
  });

  it("reports corrupted recognized notes and unsupported versions with useful diagnostics", async () => {
    directory = await mkdtemp(join(tmpdir(), "learning-notes-"));
    const repository = new MarkdownNoteRepository(directory);
    await writeFile(join(directory, "unexpected.md"), markdown({ ...note("unexpected"), sourceConversationIds: ["provider-id"] }));
    await writeFile(join(directory, "header-content.md"), markdown({ ...note("header-content") }));
    await writeFile(join(directory, "missing-field.md"), markdown({ format: NOTE_FORMAT, schemaVersion: 1, id: "missing" }));
    await writeFile(join(directory, "bad-format.md"), markdown({ ...note("bad-format"), format: "other-note" }));
    await writeFile(join(directory, "bad-version.md"), markdown({ ...note("bad-version"), schemaVersion: 0 }));
    await writeFile(join(directory, "future.md"), markdown({ ...note("future"), schemaVersion: 2 }));
    await writeFile(join(directory, "malformed.md"), '---\n{"format":"learning-agent-note","schemaVersion":1,}\n---\n\nBroken JSON.\n');

    const result = await repository.listDetailed();
    expect(result.notes).toEqual([]);
    expect(result.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ file: "unexpected.md", kind: "invalid-note", message: expect.stringContaining("sourceConversationIds") }),
      expect.objectContaining({ file: "header-content.md", kind: "invalid-note", message: expect.stringContaining("content") }),
      expect.objectContaining({ file: "missing-field.md", kind: "invalid-note", message: expect.stringContaining("title") }),
      expect.objectContaining({ file: "bad-format.md", kind: "invalid-note", message: expect.stringContaining("format") }),
      expect.objectContaining({ file: "bad-version.md", kind: "invalid-note", message: expect.stringContaining("schemaVersion") }),
      expect.objectContaining({ file: "future.md", kind: "unsupported-version", schemaVersion: 2 }),
      expect.objectContaining({ file: "malformed.md", kind: "invalid-note" }),
    ]));
    await expect(repository.list()).rejects.toBeInstanceOf(NoteListingError);
  });

  it("throws a typed error when retrieving an unsupported future version", async () => {
    directory = await mkdtemp(join(tmpdir(), "learning-notes-"));
    const repository = new MarkdownNoteRepository(directory);
    await writeFile(join(directory, "future.md"), markdown({ ...note("future"), schemaVersion: 3 }));
    await expect(repository.get("future")).rejects.toBeInstanceOf(UnsupportedNoteSchemaVersionError);
  });

  it("reports file read errors rather than treating them as unrelated Markdown", async () => {
    directory = await mkdtemp(join(tmpdir(), "learning-notes-"));
    const repository = new MarkdownNoteRepository(directory);
    await mkdir(join(directory, "unreadable.md"));
    const detailed = await repository.listDetailed();
    expect(detailed.diagnostics).toEqual([expect.objectContaining({ file: "unreadable.md", kind: "read-error" })]);
    await expect(repository.list()).rejects.toMatchObject({ name: "NoteListingError" });
  });

  it("lists an empty or not-yet-created directory as empty", async () => {
    directory = await mkdtemp(join(tmpdir(), "learning-notes-"));
    expect(await new MarkdownNoteRepository(join(directory, "not-created")).list()).toEqual([]);
    const empty = join(directory, "empty");
    await mkdir(empty);
    expect(await new MarkdownNoteRepository(empty).list()).toEqual([]);
  });
});
