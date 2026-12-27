import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { link, mkdir, open, readFile, readdir, rename, unlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { ConversationSchema, type Conversation } from "../conversations/model.js";
import type { ConversationStore } from "./conversation-store.js";

const updateLocks = new Map<string, Promise<void>>();

async function withUpdateLock<T>(key: string, operation: () => Promise<T>): Promise<T> {
  const previous = updateLocks.get(key) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolveLock) => { release = resolveLock; });
  const queued = previous.then(() => current);
  updateLocks.set(key, queued);
  await previous;
  try {
    return await operation();
  } finally {
    release();
    if (updateLocks.get(key) === queued) updateLocks.delete(key);
  }
}

async function updateLockStatus(path: string): Promise<"missing" | "active" | "stale" | "unknown"> {
  let contents: string;
  try {
    contents = await readFile(path, "utf8");
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") return "missing";
    throw error;
  }

  let ownerPid: number;
  try {
    const owner: unknown = JSON.parse(contents);
    if (!owner || typeof owner !== "object" || !("pid" in owner) || typeof owner.pid !== "number" || !Number.isInteger(owner.pid) || owner.pid < 1) return "unknown";
    ownerPid = owner.pid;
  } catch {
    return "unknown";
  }

  try {
    process.kill(ownerPid, 0);
    return "active";
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ESRCH") return "stale";
    // Permission errors do not prove that the owner process is gone.
    return "active";
  }
}

async function withFileUpdateLock<T>(path: string, operation: () => Promise<T>): Promise<T> {
  const deadline = Date.now() + 5_000;
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  let token: string | undefined;
  while (!handle) {
    try {
      handle = await open(path, "wx");
      token = randomUUID();
      await handle.writeFile(JSON.stringify({ pid: process.pid, token }), "utf8");
    } catch (error) {
      if (handle) {
        await handle.close().catch(() => undefined);
        throw new Error("Failed to write conversation update lock ownership data; the lock was left in place for manual recovery.", { cause: error });
      }
      if (!error || typeof error !== "object" || !("code" in error) || error.code !== "EEXIST") throw error;
      const status = await updateLockStatus(path);
      if (status === "missing") continue;
      if (status === "stale") {
        throw new Error("Stale conversation update lock found. Automatic reclamation is disabled; verify no writer is active and remove the lock manually.");
      }
      if (status === "unknown") {
        if (Date.now() >= deadline) {
          throw new Error("Conversation update lock ownership cannot be verified. Verify no writer is active and remove the lock manually.");
        }
        // The lock owner may have created the exclusive file but not finished
        // writing its PID/token yet. Never remove or replace an unknown lock.
        await delay(25);
        continue;
      }
      if (Date.now() >= deadline) throw new Error("Timed out waiting for the conversation update lock.");
      await delay(25);
    }
  }

  try {
    return await operation();
  } finally {
    await handle.close();
    try {
      const owner: unknown = JSON.parse(await readFile(path, "utf8"));
      if (owner && typeof owner === "object" && "token" in owner && owner.token === token) await unlink(path);
    } catch {
      // The lock may already have been removed during recovery.
    }
  }
}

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

  async getById(id: string): Promise<Conversation | undefined> {
    return (await this.list()).find((conversation) => conversation.id === id);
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

  async update(conversation: Conversation, expectedCurrent: Conversation): Promise<"updated" | "conflict"> {
    const validated = ConversationSchema.parse(conversation);
    const expected = ConversationSchema.parse(expectedCurrent);
    if (validated.id !== expected.id || validated.source !== expected.source || validated.sourceConversationId !== expected.sourceConversationId) {
      throw new Error("Conversation updates must preserve the stored identity.");
    }
    if (validated.importedAt !== expected.importedAt) {
      throw new Error("Conversation updates must preserve the original import timestamp.");
    }

    const destination = join(this.directory, `${key(validated.source, validated.sourceConversationId)}.json`);
    const lockKey = `${resolve(this.directory)}:${key(validated.source, validated.sourceConversationId)}`;
    return withUpdateLock(lockKey, () => withFileUpdateLock(`${destination}.lock`, async () => {
      const current = await this.get(validated.source, validated.sourceConversationId);
      if (!current || !isDeepStrictEqual(current, expected)) return "conflict";

      const temporary = join(this.directory, `.${randomUUID()}.tmp`);
      try {
        await writeFile(temporary, `${JSON.stringify(validated, null, 2)}\n`, { flag: "wx" });
        // Same-directory rename atomically replaces the old complete JSON file.
        await rename(temporary, destination);
        return "updated";
      } finally {
        await unlink(temporary).catch(() => undefined);
      }
    }));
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
