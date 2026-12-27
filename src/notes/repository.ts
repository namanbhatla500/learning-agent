import { randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { NOTE_FORMAT, NoteSchema, type Note } from "./model.js";

const NoteHeaderSchema = NoteSchema.omit({ content: true });

export interface NoteRepository {
  get(id: string): Promise<Note | undefined>;
  save(note: Note): Promise<void>;
  list(): Promise<Note[]>;
}

export type NoteDiagnostic = {
  file: string;
  kind: "invalid-note" | "unsupported-version" | "read-error";
  message: string;
  noteId?: string;
  schemaVersion?: number;
};

export interface NoteListingResult {
  notes: Note[];
  diagnostics: NoteDiagnostic[];
}

export class UnsupportedNoteSchemaVersionError extends Error {
  constructor(readonly version: number) {
    super(`Learning Agent note schema version ${version} is not supported.`);
    this.name = "UnsupportedNoteSchemaVersionError";
  }
}

export class InvalidRecognizedNoteError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidRecognizedNoteError";
  }
}

export class NoteListingError extends Error {
  constructor(readonly diagnostics: NoteDiagnostic[]) {
    super(`Note listing found ${diagnostics.length} recognized file error(s); use listDetailed() to inspect them.`);
    this.name = "NoteListingError";
  }
}

type ParsedDocument = { metadata: Record<string, unknown>; rawBody: string };

function parseDocument(markdown: string): ParsedDocument | undefined {
  const match = /^---\n([\s\S]*?)\n---\n\n([\s\S]*)$/u.exec(markdown);
  if (!match?.[1] || match[2] === undefined) return undefined;
  const metadata: unknown = JSON.parse(match[1]);
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return undefined;
  return { metadata: metadata as Record<string, unknown>, rawBody: match[2] };
}

function noteContent(rawBody: string): string {
  return rawBody.endsWith("\n") ? rawBody.slice(0, -1) : rawBody;
}

function encode(note: Note): string {
  const validated = validateNote(note);
  const { content, ...metadata } = validated;
  return `---\n${JSON.stringify(metadata)}\n---\n\n${content}\n`;
}

function claimsLearningAgentFormat(markdown: string): boolean {
  const frontMatter = /^---\n([\s\S]*?)(?:\n---\n|$)/u.exec(markdown)?.[1] ?? "";
  return frontMatter.includes(NOTE_FORMAT) || /["']?format["']?\s*:/u.test(frontMatter);
}

function validateNote(value: unknown): Note {
  if (value && typeof value === "object" && "format" in value && value.format === NOTE_FORMAT && "schemaVersion" in value && typeof value.schemaVersion === "number" && value.schemaVersion > 1) {
    throw new UnsupportedNoteSchemaVersionError(value.schemaVersion);
  }
  return NoteSchema.parse(value);
}

function decodeDocument(document: ParsedDocument): Note {
  const header = NoteHeaderSchema.parse(document.metadata);
  return NoteSchema.parse({ ...header, content: noteContent(document.rawBody) });
}

function safeErrorMessage(error: unknown): string {
  if (error instanceof z.ZodError) {
    return error.issues.map((issue) => {
      if (issue.code === "unrecognized_keys") return `unexpected field(s): ${issue.keys.join(", ")}`;
      const path = issue.path.length > 0 ? `${issue.path.join(".")}: ` : "";
      return `${path}${issue.message}`;
    }).join("; ");
  }
  return error instanceof Error ? error.message : "Unknown file error.";
}

/** Markdown files with a compact JSON metadata header; no database required. */
export class MarkdownNoteRepository implements NoteRepository {
  constructor(private readonly directory: string) {}

  async get(id: string): Promise<Note | undefined> {
    try {
      return this.decode(await readFile(join(this.directory, `${encodeURIComponent(id)}.md`), "utf8"));
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") return undefined;
      throw error;
    }
  }

  async save(note: Note): Promise<void> {
    const validated = validateNote(note);
    const path = join(this.directory, `${encodeURIComponent(validated.id)}.md`);
    await this.writeAtomically(path, encode(validated));
  }

  async list(): Promise<Note[]> {
    const detailed = await this.listDetailed();
    if (detailed.diagnostics.length > 0) throw new NoteListingError(detailed.diagnostics);
    return detailed.notes;
  }

  async listDetailed(): Promise<NoteListingResult> {
    let files: string[];
    try {
      files = await readdir(this.directory);
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") return { notes: [], diagnostics: [] };
      throw error;
    }

    const result: NoteListingResult = { notes: [], diagnostics: [] };
    for (const file of files.filter((name) => name.endsWith(".md")).sort()) {
      let markdown: string;
      try {
        markdown = await readFile(join(this.directory, file), "utf8");
      } catch (error) {
        result.diagnostics.push({ file, kind: "read-error", message: safeErrorMessage(error) });
        continue;
      }

      let document: ParsedDocument | undefined;
      try {
        document = parseDocument(markdown);
      } catch (error) {
        if (claimsLearningAgentFormat(markdown)) {
          result.diagnostics.push({ file, kind: "invalid-note", message: `Recognized note metadata is invalid: ${safeErrorMessage(error)}` });
        }
        continue;
      }
      if (!document) {
        if (claimsLearningAgentFormat(markdown)) result.diagnostics.push({ file, kind: "invalid-note", message: "Recognized note has malformed Markdown metadata." });
        continue;
      }

      const metadata = document.metadata;
      if (metadata.format !== NOTE_FORMAT) {
        if (Object.hasOwn(metadata, "format") || Object.hasOwn(metadata, "schemaVersion")) {
          result.diagnostics.push({ file, kind: "invalid-note", message: "Note format marker is missing or invalid.", ...(typeof metadata.id === "string" ? { noteId: metadata.id } : {}) });
        }
        continue;
      }
      if (typeof metadata.schemaVersion === "number" && Number.isInteger(metadata.schemaVersion) && metadata.schemaVersion > 1) {
        result.diagnostics.push({ file, kind: "unsupported-version", message: `Note schema version ${metadata.schemaVersion} is newer than supported version 1.`, schemaVersion: metadata.schemaVersion, ...(typeof metadata.id === "string" ? { noteId: metadata.id } : {}) });
        continue;
      }

      try {
        result.notes.push(decodeDocument(document));
      } catch (error) {
        result.diagnostics.push({ file, kind: "invalid-note", message: `Learning Agent note metadata is invalid: ${safeErrorMessage(error)}`, ...(typeof metadata.id === "string" ? { noteId: metadata.id } : {}) });
      }
    }
    return result;
  }

  private decode(markdown: string): Note {
    let document: ParsedDocument | undefined;
    try {
      document = parseDocument(markdown);
    } catch (error) {
      if (claimsLearningAgentFormat(markdown)) throw new InvalidRecognizedNoteError(`Recognized note metadata is invalid: ${safeErrorMessage(error)}`);
      throw error;
    }
    if (!document) throw new InvalidRecognizedNoteError("Invalid note Markdown format.");
    if (document.metadata.format === NOTE_FORMAT && typeof document.metadata.schemaVersion === "number" && Number.isInteger(document.metadata.schemaVersion) && document.metadata.schemaVersion > 1) {
      throw new UnsupportedNoteSchemaVersionError(document.metadata.schemaVersion);
    }
    return decodeDocument(document);
  }

  private async writeAtomically(path: string, markdown: string): Promise<void> {
    await mkdir(this.directory, { recursive: true });
    const temporary = `${path}.${randomUUID()}.tmp`;
    try {
      await writeFile(temporary, markdown, { flag: "wx" });
      const written = await readFile(temporary, "utf8");
      const document = parseDocument(written);
      if (!document) throw new Error("Serialized note did not contain valid Markdown metadata.");
      decodeDocument(document);
      await rename(temporary, path);
    } finally {
      await unlink(temporary).catch(() => undefined);
    }
  }
}
