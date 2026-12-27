import { fork, spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import ts from "typescript";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import fixture from "./fixtures/chatgpt-export.json";
import { ChatGPTExportParser } from "../src/connectors/chatgpt/export-parser.js";
import { IngestionService } from "../src/ingestion/service.js";
import { FileConversationStore } from "../src/storage/file-conversation-store.js";
import type { Conversation, ConversationInput } from "../src/conversations/model.js";

const directories: string[] = [];
const workerDirectories: string[] = [];
const workers = new Set<ChildProcess>();
let workerPath: string;
async function store() { const dir = await mkdtemp(join(tmpdir(), "learning-agent-")); directories.push(dir); return new FileConversationStore(dir); }

async function prepareWorker(): Promise<string> {
  const root = await mkdtemp(join(process.cwd(), ".conversation-worker-"));
  workerDirectories.push(root);
  const modules = [
    "src/conversations/model.ts",
    "src/connectors/types.ts",
    "src/storage/conversation-store.ts",
    "src/storage/file-conversation-store.ts",
    "src/ingestion/service.ts",
  ];
  for (const modulePath of modules) {
    const sourcePath = join(process.cwd(), modulePath);
    const source = await readFile(sourcePath, "utf8");
    const output = ts.transpileModule(source, {
      fileName: sourcePath,
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
    }).outputText;
    const outputPath = join(root, modulePath.replace(/\.ts$/u, ".js"));
    await mkdir(dirname(outputPath), { recursive: true });
    await writeFile(outputPath, output, "utf8");
  }
  const script = `
(async () => {
  const { FileConversationStore } = await import("./src/storage/file-conversation-store.js");
  const { IngestionService } = await import("./src/ingestion/service.js");
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  const input = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  const store = new FileConversationStore(process.argv[2]);
  if (process.argv[3] === "barrier") {
    const update = store.update.bind(store);
    let firstUpdate = true;
    store.update = async (...args) => {
      if (firstUpdate) {
        firstUpdate = false;
        await new Promise((resolve) => {
          process.once("message", (message) => { if (message === "release") resolve(undefined); });
          process.send("ready");
        });
      }
      return update(...args);
    };
  }
  const source = { id: input.source, parse: () => ({ conversations: [input], diagnostics: [] }) };
  const result = await new IngestionService(store, [source]).ingest(input.source, {});
  process.stdout.write("RESULT:" + JSON.stringify(result.results[0]) + "\\n");
})().catch((error) => { console.error(error); process.exitCode = 1; });
`;
  const path = join(root, "worker.cjs");
  await writeFile(path, script, "utf8");
  return path;
}

type WorkerResult = { status: string; error?: string };
type StartedWorker = { ready: Promise<void>; result: Promise<WorkerResult>; release: () => void };

function startWorker(conversation: ConversationInput, directory: string, barrier = false): StartedWorker {
  const child = fork(workerPath, [directory, ...(barrier ? ["barrier"] : [])], { stdio: ["pipe", "pipe", "pipe", "ipc"] });
  workers.add(child);
  let resolveReady!: () => void;
  let rejectReady!: (error: Error) => void;
  let readySettled = false;
  const ready = new Promise<void>((resolve, reject) => { resolveReady = resolve; rejectReady = reject; });
  void ready.catch(() => undefined);
  if (!barrier) {
    readySettled = true;
    resolveReady();
  }
  let resolveResult!: (result: WorkerResult) => void;
  let rejectResult!: (error: Error) => void;
  let resultSettled = false;
  const result = new Promise<WorkerResult>((resolve, reject) => { resolveResult = resolve; rejectResult = reject; });
  void result.catch(() => undefined);
  let workerResult: WorkerResult | undefined;
  let resultParseError: Error | undefined;
  let stdout = "";
  let stderr = "";
  child.stdout!.setEncoding("utf8").on("data", (chunk: string) => {
    stdout += chunk;
    let newline = stdout.indexOf("\n");
    while (newline !== -1) {
      const line = stdout.slice(0, newline);
      stdout = stdout.slice(newline + 1);
      if (line === "READY" && !readySettled) {
        readySettled = true;
        resolveReady();
      } else if (line.startsWith("RESULT:") && !resultSettled) {
        try { workerResult = JSON.parse(line.slice("RESULT:".length)) as WorkerResult; }
        catch (error) { resultParseError = error instanceof Error ? error : new Error(String(error)); }
      }
      newline = stdout.indexOf("\n");
    }
  });
  child.stderr!.setEncoding("utf8").on("data", (chunk: string) => { stderr += chunk; });
  child.on("message", (message) => {
    if (message === "ready" && !readySettled) {
      readySettled = true;
      resolveReady();
    }
  });
  const rejectForChildError = (error: Error) => {
    if (!readySettled) { readySettled = true; rejectReady(error); }
    if (!resultSettled) { resultSettled = true; rejectResult(error); }
  };
  child.once("error", rejectForChildError);
  child.once("close", (code, signal) => {
    workers.delete(child);
    const error = new Error(`Worker exited with ${code ?? signal}: ${stderr}`);
    if (!readySettled) { readySettled = true; rejectReady(error); }
    if (!resultSettled) {
      resultSettled = true;
      if (code === 0 && workerResult) resolveResult(workerResult);
      else rejectResult(resultParseError ?? error);
    }
  });
  child.stdin!.end(JSON.stringify(conversation));
  return { ready, result, release: () => { child.send?.("release"); } };
}

function runWorker(conversation: ConversationInput, directory: string): Promise<WorkerResult> {
  return startWorker(conversation, directory).result;
}

async function stopWorkers(): Promise<void> {
  const active = [...workers];
  const closed = active.map((child) => once(child, "close").then(() => undefined));
  for (const child of active) {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
  }
  await Promise.all(closed);
}

beforeAll(async () => { workerPath = await prepareWorker(); });
afterEach(async () => {
  await stopWorkers();
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});
afterAll(async () => {
  await stopWorkers();
  await Promise.all(workerDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

describe("ingestion and conversation persistence", () => {
  it("creates a conversation and returns unchanged for an identical import", async () => {
    const persistence = await store();
    const service = new IngestionService(persistence, [new ChatGPTExportParser()]);
    const first = await service.ingest("chatgpt", [fixture[0]]);
    const second = await service.ingest("chatgpt", [fixture[0]]);
    expect(first.results[0]?.status).toBe("created");
    expect(second.results[0]?.status).toBe("unchanged");
    expect((await persistence.list())).toHaveLength(1);
    expect((await persistence.get("chatgpt", "chat-sample-001"))?.title).toBe("A small learning conversation");
  });

  it("uses legacy ChatGPT update_time metadata to safely update older stored records", async () => {
    const persistence = await store();
    const legacy: Conversation = {
      id: "legacy-internal-id", source: "chatgpt", sourceConversationId: "chat-sample-001",
      title: "Legacy snapshot", messages: [], sourceMetadata: { updateTime: 1700000000 },
      originalSourceData: { id: "chat-sample-001", update_time: 1700000000 },
      importedAt: "2023-11-15T00:00:00.000Z", ingestedAt: "2023-11-15T00:00:00.000Z",
    };
    await persistence.save(legacy);
    const service = new IngestionService(persistence, [new ChatGPTExportParser()]);
    expect((await service.ingest("chatgpt", [fixture[0]])).results[0]?.status).toBe("updated");
    const updated = await persistence.get("chatgpt", "chat-sample-001");
    expect(updated?.id).toBe("legacy-internal-id");
    expect(updated?.sourceUpdatedAt).toBe("2023-11-14T22:14:20.000Z");
  });

  it("treats legacy per-message raw content copies as unchanged when the source snapshot matches", async () => {
    const persistence = await store();
    const parser = new ChatGPTExportParser();
    const parsed = parser.parse([fixture[0]]).conversations[0]!;
    const legacy: Conversation = {
      id: "legacy-chat-id", source: "chatgpt", sourceConversationId: parsed.sourceConversationId,
      title: parsed.title,
      messages: parsed.messages.map((message) => ({
        ...message,
        sourceMetadata: { ...message.sourceMetadata, content: { content_type: "text", parts: [message.content] } },
      })),
      sourceMetadata: parsed.sourceMetadata,
      originalSourceData: parsed.originalSourceData,
      importedAt: "2023-11-15T00:00:00.000Z", ingestedAt: "2023-11-15T00:00:00.000Z",
    };
    await persistence.save(legacy);
    const service = new IngestionService(persistence, [parser]);
    expect((await service.ingest("chatgpt", [fixture[0]])).results[0]?.status).toBe("unchanged");
    expect((await persistence.get("chatgpt", "chat-sample-001"))?.id).toBe("legacy-chat-id");
  });

  it("updates newer snapshots while preserving the internal ID and importedAt", async () => {
    const persistence = await store();
    const source = { id: "snapshot-source", parse: (payload: unknown) => ({ conversations: [payload as ConversationInput], diagnostics: [] }) };
    const service = new IngestionService(persistence, [source]);
    const original: ConversationInput = {
      source: "snapshot-source", sourceConversationId: "stable-id", sourceUpdatedAt: "2025-01-01T00:00:00.000Z",
      title: "Version 1", messages: [], sourceMetadata: { version: 1 }, originalSourceData: { version: 1 }, importedAt: "2024-12-01T00:00:00.000Z",
    };
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
      expect((await service.ingest("snapshot-source", original)).results[0]?.status).toBe("created");
      const before = await persistence.get("snapshot-source", "stable-id");
      expect(before).toBeDefined();

      vi.setSystemTime(new Date("2026-01-01T00:01:00.000Z"));
      const newer: ConversationInput = {
        ...original, sourceUpdatedAt: "2025-01-02T00:00:00.000Z", title: "Version 2",
        messages: [{ id: "m2", role: "assistant", content: "Updated" }],
        sourceMetadata: { version: 2 }, originalSourceData: { version: 2 },
      };
      expect((await service.ingest("snapshot-source", newer)).results[0]?.status).toBe("updated");
      const after = await persistence.get("snapshot-source", "stable-id");
      expect(after?.id).toBe(before?.id);
      expect(after?.importedAt).toBe(before?.importedAt);
      expect(after?.ingestedAt).toBe("2026-01-01T00:01:00.000Z");
      expect(after?.sourceUpdatedAt).toBe("2025-01-02T00:00:00.000Z");
      expect(after?.title).toBe("Version 2");
      expect(after?.messages[0]?.content).toBe("Updated");
      expect(after?.sourceMetadata).toEqual({ version: 2 });
      expect(after?.originalSourceData).toEqual({ version: 2 });
      expect(await persistence.getById(before!.id)).toEqual(after);
    } finally {
      vi.useRealTimers();
    }
  });

  it("returns outdated, conflicted, and unchanged without overwriting snapshots", async () => {
    const persistence = await store();
    const source = { id: "freshness-source", parse: (payload: unknown) => ({ conversations: [payload as ConversationInput], diagnostics: [] }) };
    const service = new IngestionService(persistence, [source]);
    const base: ConversationInput = {
      source: "freshness-source", sourceConversationId: "freshness-1", sourceUpdatedAt: "2025-02-01T00:00:00.000Z",
      title: "Current", messages: [], sourceMetadata: {}, originalSourceData: { value: "current" },
    };
    await service.ingest("freshness-source", base);

    expect((await service.ingest("freshness-source", { ...base, sourceUpdatedAt: "2025-01-31T00:00:00.000Z", title: "Older" })).results[0]?.status).toBe("outdated");
    expect((await service.ingest("freshness-source", { ...base, title: "Different at same time", originalSourceData: { value: "different" } })).results[0]?.status).toBe("conflicted");
    expect((await service.ingest("freshness-source", { ...base, sourceUpdatedAt: undefined })).results[0]?.status).toBe("unchanged");
    expect((await service.ingest("freshness-source", { ...base, sourceUpdatedAt: undefined, title: "No timestamp, changed" })).results[0]?.status).toBe("conflicted");
    expect((await persistence.get("freshness-source", "freshness-1"))?.title).toBe("Current");
  });

  it("does not lose a newer concurrent snapshot to a stale update", async () => {
    const persistence = await store();
    const source = { id: "concurrent-source", parse: (payload: unknown) => ({ conversations: [payload as ConversationInput], diagnostics: [] }) };
    const service = new IngestionService(persistence, [source]);
    const version = (number: number): ConversationInput => ({
      source: "concurrent-source", sourceConversationId: "concurrent-1", sourceUpdatedAt: `2025-01-0${number}T00:00:00.000Z`,
      title: `Version ${number}`, messages: [], sourceMetadata: {}, originalSourceData: { number },
    });
    await service.ingest("concurrent-source", version(1));
    await Promise.all([
      service.ingest("concurrent-source", version(2)),
      service.ingest("concurrent-source", version(3)),
    ]);
    const saved = await persistence.get("concurrent-source", "concurrent-1");
    expect(saved?.sourceUpdatedAt).toBe("2025-01-03T00:00:00.000Z");
    expect(saved?.title).toBe("Version 3");
  });

  it("serializes separate Node processes racing newer and older snapshots", async () => {
    const persistence = await store();
    const base: Conversation = {
      id: "process-stable-id", source: "process-source", sourceConversationId: "process-1",
      sourceUpdatedAt: "2025-01-01T00:00:00.000Z", title: "Version 1", messages: [],
      sourceMetadata: {}, originalSourceData: { version: 1 },
      importedAt: "2024-12-01T00:00:00.000Z", ingestedAt: "2025-01-01T00:00:00.000Z",
    };
    await persistence.save(base);
    const older: ConversationInput = { ...base, sourceUpdatedAt: "2025-01-02T00:00:00.000Z", title: "Version 2", originalSourceData: { version: 2 } };
    const newer: ConversationInput = { ...base, sourceUpdatedAt: "2025-01-03T00:00:00.000Z", title: "Version 3", originalSourceData: { version: 3 } };

    const directory = directories[directories.length - 1]!;
    const olderWorker = startWorker(older, directory, true);
    const newerWorker = startWorker(newer, directory, true);
    await Promise.all([olderWorker.ready, newerWorker.ready]);
    olderWorker.release();
    newerWorker.release();
    const results = await Promise.all([olderWorker.result, newerWorker.result]);
    expect(results.some((result) => result.status === "failed")).toBe(false);
    const saved = await persistence.get("process-source", "process-1");
    expect(saved?.id).toBe("process-stable-id");
    expect(saved?.sourceUpdatedAt).toBe("2025-01-03T00:00:00.000Z");
    expect(saved?.title).toBe("Version 3");
    expect(saved?.originalSourceData).toEqual({ version: 3 });
    expect((await readdir(directory)).filter((name) => name.endsWith(".tmp") || name.endsWith(".lock"))).toEqual([]);
  }, 15_000);

  it("fails closed when multiple processes encounter a stale lock", async () => {
    const persistence = await store();
    const directory = directories[directories.length - 1]!;
    const base: Conversation = {
      id: "stale-lock-stable-id", source: "stale-lock-source", sourceConversationId: "stale-lock-1",
      sourceUpdatedAt: "2025-01-01T00:00:00.000Z", title: "Current", messages: [],
      sourceMetadata: {}, originalSourceData: { version: 1 },
      importedAt: "2024-12-01T00:00:00.000Z", ingestedAt: "2025-01-01T00:00:00.000Z",
    };
    await persistence.save(base);
    const lockPath = join(directory, `stale-lock-source-${Buffer.from("stale-lock-1").toString("base64url")}.json.lock`);
    const deadOwner = spawn(process.execPath, ["-e", "process.exit(0)"], { stdio: "ignore" });
    const deadPid = deadOwner.pid;
    await once(deadOwner, "exit");
    expect(deadPid).toBeDefined();
    const lockContents = JSON.stringify({ pid: deadPid, token: "stale-owner" });
    await writeFile(lockPath, lockContents, "utf8");
    const first: ConversationInput = { ...base, sourceUpdatedAt: "2025-01-02T00:00:00.000Z", title: "Candidate 2" };
    const second: ConversationInput = { ...base, sourceUpdatedAt: "2025-01-03T00:00:00.000Z", title: "Candidate 3" };

    const results = await Promise.all([runWorker(first, directory), runWorker(second, directory)]);
    expect(results.every((result) => result.status === "failed" && result.error?.includes("Stale conversation update lock"))).toBe(true);
    expect(await readFile(lockPath, "utf8")).toBe(lockContents);
    const saved = await persistence.get("stale-lock-source", "stale-lock-1");
    expect(saved?.id).toBe("stale-lock-stable-id");
    expect(saved?.sourceUpdatedAt).toBe("2025-01-01T00:00:00.000Z");
    expect(saved?.title).toBe("Current");
  });

  it("does not remove another process's active lock", async () => {
    const persistence = await store();
    const directory = directories[directories.length - 1]!;
    const base: Conversation = {
      id: "active-lock-stable-id", source: "active-lock-source", sourceConversationId: "active-lock-1",
      sourceUpdatedAt: "2025-01-01T00:00:00.000Z", title: "Current", messages: [],
      sourceMetadata: {}, originalSourceData: { version: 1 },
      importedAt: "2024-12-01T00:00:00.000Z", ingestedAt: "2025-01-01T00:00:00.000Z",
    };
    await persistence.save(base);
    const lockPath = join(directory, `active-lock-source-${Buffer.from("active-lock-1").toString("base64url")}.json.lock`);
    const lockContents = JSON.stringify({ pid: process.pid, token: "active-owner" });
    await writeFile(lockPath, lockContents, "utf8");
    const candidate: ConversationInput = { ...base, sourceUpdatedAt: "2025-01-02T00:00:00.000Z", title: "Candidate" };

    const result = await runWorker(candidate, directory);
    expect(result.status).toBe("failed");
    expect(result.error).toContain("Timed out waiting for the conversation update lock");
    expect(await readFile(lockPath, "utf8")).toBe(lockContents);
    const saved = await persistence.get("active-lock-source", "active-lock-1");
    expect(saved?.id).toBe("active-lock-stable-id");
    expect(saved?.sourceUpdatedAt).toBe("2025-01-01T00:00:00.000Z");
    expect(saved?.title).toBe("Current");
  }, 10_000);

  it("validates updates before replacement and leaves the stored record intact on failure", async () => {
    const persistence = await store();
    const source = { id: "validated-update-source", parse: (payload: unknown) => ({ conversations: [payload as ConversationInput], diagnostics: [] }) };
    const service = new IngestionService(persistence, [source]);
    await service.ingest("validated-update-source", {
      source: "validated-update-source", sourceConversationId: "validated-1", sourceUpdatedAt: "2025-01-01T00:00:00.000Z",
      title: "Original", messages: [], sourceMetadata: {}, originalSourceData: {},
    } satisfies ConversationInput);
    const before = await persistence.get("validated-update-source", "validated-1");
    const invalid = { ...before, sourceUpdatedAt: "not-a-timestamp", title: "Invalid" } as Conversation;
    await expect(persistence.update(invalid, before!)).rejects.toThrow();
    expect(await persistence.get("validated-update-source", "validated-1")).toEqual(before);
  });
  it("returns errors for unknown sources and isolates invalid items", async () => {
    const service = new IngestionService(await store(), [new ChatGPTExportParser()]);
    expect((await service.ingest("missing", [])).results[0]?.status).toBe("failed");
    const result = await service.ingest("chatgpt", [fixture[0], { id: "bad", mapping: null }]);
    expect(result.results[0]?.status).toBe("created");
    expect(result.diagnostics.some((item) => item.severity === "error")).toBe(true);
  });

  it("registers a new source without changing the core source model", async () => {
    const input: ConversationInput = {
      source: "research-tool",
      sourceConversationId: "research-1",
      title: "Research notes",
      messages: [],
      sourceMetadata: {},
      originalSourceData: { opaque: true },
    };
    const service = new IngestionService(await store(), [{ id: "research-tool", parse: () => ({ conversations: [input], diagnostics: [] }) }]);
    expect((await service.ingest(" research-tool ", {})).results[0]?.status).toBe("created");
  });

  it("converts connector exceptions into generic failures without exposing details", async () => {
    const service = new IngestionService(await store(), [{ id: "broken-source", parse: () => { throw new Error("secret parser path"); } }]);
    const result = await service.ingest("broken-source", {});
    expect(result.results[0]?.status).toBe("failed");
    expect(result.results[0]?.error).toBe("Source parsing failed.");
    expect(JSON.stringify(result)).not.toContain("secret parser path");
    expect(result.diagnostics[0]?.severity).toBe("error");
  });

  it("continues processing other parsed conversations after an item validation failure", async () => {
    const valid = (sourceConversationId: string): ConversationInput => ({ source: "batch-source", sourceConversationId, title: sourceConversationId, messages: [], sourceMetadata: {}, originalSourceData: {} });
    const service = new IngestionService(await store(), [{
      id: "batch-source",
      parse: () => ({ conversations: [valid("first"), { ...valid("bad"), source: "wrong-source" }, valid("last")], diagnostics: [] }),
    }]);
    const result = await service.ingest("batch-source", {});
    expect(result.results.map((item) => item.status)).toEqual(["created", "failed", "created"]);
  });
});
