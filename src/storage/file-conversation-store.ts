import { randomUUID } from "node:crypto";
import { link, mkdir, readFile, readdir, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { ConversationSchema, type Conversation } from "../conversations/model.js";
import type { ConversationStore } from "./conversation-store.js";

function key(source: Conversation["source"], sourceId: string): string {
  return `${source}-${Buffer.from(sourceId).toString("base64url")}`;
}

export class FileConversationStore implements ConversationStore {
  constructor(private readonly directory: string) {}

  async get(source: Conversation["source"], sourceConversationId: string): Promise<Conversation | undefined> {
    try {
      const contents = await readFile(join(this.directory, `${key(source, sourceConversationId)}.json`), "utf8");
      return ConversationSchema.parse(JSON.parse(contents));
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") return undefined;
      throw error;
    }
  }

  async save(conversation: Conversation): Promise<"created" | "exists"> {
    await mkdir(this.directory, { recursive: true });
    const destination = join(this.directory, `${key(conversation.source, conversation.sourceConversationId)}.json`);
    const temporary = join(this.directory, `.${randomUUID()}.tmp`);
    await writeFile(temporary, `${JSON.stringify(conversation, null, 2)}\n`, { flag: "wx" });
    try {
      // Hard-link installation is atomic and fails if another writer already
      // installed the source identity, unlike rename which replaces on POSIX.
      await link(temporary, destination);
      await unlink(temporary);
      return "created";
    } catch (error) {
      await unlink(temporary).catch(() => undefined);
      const existing = await this.get(conversation.source, conversation.sourceConversationId);
      if (existing) return "exists";
      throw error;
    }
  }

  async list(): Promise<Conversation[]> {
    let files: string[];
    try { files = await readdir(this.directory); }
    catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") return [];
      throw error;
    }
    const results: Conversation[] = [];
    for (const file of files.filter((name) => name.endsWith(".json")).sort()) {
      const raw: unknown = JSON.parse(await readFile(join(this.directory, file), "utf8"));
      results.push(ConversationSchema.parse(raw));
    }
    return results;
  }
}
