import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import fixture from "./fixtures/chatgpt-export.json";
import { ChatGPTExportParser } from "../src/connectors/chatgpt/export-parser.js";
import { IngestionService } from "../src/ingestion/service.js";
import { FileConversationStore } from "../src/storage/file-conversation-store.js";

const directories: string[] = [];
async function store() { const dir = await mkdtemp(join(tmpdir(), "learning-agent-")); directories.push(dir); return new FileConversationStore(dir); }
afterEach(async () => { await Promise.all(directories.splice(0).map((dir) => rm(dir, { recursive: true, force: true }))); });

describe("ingestion and conversation persistence", () => {
  it("persists and retrieves conversations while detecting duplicate source identity", async () => {
    const persistence = await store();
    const service = new IngestionService(persistence, [new ChatGPTExportParser()]);
    const first = await service.ingest("chatgpt", [fixture[0]]);
    const second = await service.ingest("chatgpt", [fixture[0]]);
    expect(first.results[0]?.status).toBe("created");
    expect(second.results[0]?.status).toBe("duplicate");
    expect((await persistence.list())).toHaveLength(1);
    expect((await persistence.get("chatgpt", "chat-sample-001"))?.title).toBe("A small learning conversation");
  });
  it("returns errors for unknown sources and isolates invalid items", async () => {
    const service = new IngestionService(await store(), [new ChatGPTExportParser()]);
    expect((await service.ingest("missing", [])).results[0]?.status).toBe("failed");
    const result = await service.ingest("chatgpt", [fixture[0], { id: "bad", mapping: null }]);
    expect(result.results[0]?.status).toBe("created");
    expect(result.diagnostics.some((item) => item.severity === "error")).toBe(true);
  });
});
