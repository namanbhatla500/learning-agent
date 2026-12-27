import { mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { NoteSchema, type Note } from "./model.js";

export interface NoteRepository { get(id: string): Promise<Note | undefined>; save(note: Note): Promise<void>; list(): Promise<Note[]> }

/** Markdown files with a compact JSON metadata header; no database required. */
export class MarkdownNoteRepository implements NoteRepository {
  constructor(private readonly directory: string) {}
  async get(id: string): Promise<Note | undefined> {
    try { return this.decode(await readFile(join(this.directory, `${encodeURIComponent(id)}.md`), "utf8")); }
    catch (error) { if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") return undefined; throw error; }
  }
  async save(note: Note): Promise<void> {
    const validated = NoteSchema.parse(note);
    await mkdir(this.directory, { recursive: true });
    const path = join(this.directory, `${encodeURIComponent(validated.id)}.md`);
    const temporary = `${path}.${randomUUID()}.tmp`;
    const { content, ...metadata } = validated;
    await writeFile(temporary, `---\n${JSON.stringify(metadata)}\n---\n\n${content}\n`, { flag: "wx" });
    await rename(temporary, path);
  }
  async list(): Promise<Note[]> {
    let files: string[];
    try { files = await readdir(this.directory); }
    catch (error) { if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") return []; throw error; }
    const notes: Note[] = [];
    for (const file of files.filter((name) => name.endsWith(".md")).sort()) {
      const markdown = await readFile(join(this.directory, file), "utf8");
      try {
        notes.push(this.decode(markdown));
      } catch {
        // This directory may also contain documentation or unrelated Markdown.
        // A list operation includes only files that validate as notes.
      }
    }
    return notes;
  }
  private decode(markdown: string): Note {
    const match = /^---\n(.*?)\n---\n\n([\s\S]*)$/u.exec(markdown);
    if (!match?.[1] || match[2] === undefined) throw new Error("Invalid note Markdown format.");
    return NoteSchema.parse({ ...JSON.parse(match[1]), content: match[2].replace(/\n$/u, "") });
  }
}
