import { describe, expect, it } from "vitest";
import { ConversationSchema, identifySource } from "../src/conversations/model.js";
import { ChatGPTExportParser } from "../src/connectors/chatgpt/export-parser.js";
import fixture from "./fixtures/chatgpt-export.json";

describe("conversation model", () => {
  it("validates provider-neutral records and source identity", () => {
    expect(identifySource("chatgpt")).toBe("chatgpt");
    expect(identifySource("other-provider")).toBe("other-provider");
    expect(() => identifySource("  ")).toThrow();
    expect(() => ConversationSchema.parse({})).toThrow();
  });
  it("normalizes the active branch and retains source data", () => {
    const result = new ChatGPTExportParser().parse(fixture);
    const conversation = result.conversations[0]!;
    expect(conversation.messages.map((message) => message.id)).toEqual(["msg-user", "msg-final"]);
    expect(conversation.messages[1]?.content).toContain("increasing intervals");
    expect(conversation.originalSourceData).toEqual(fixture[0]);
    expect(conversation.messages[0]?.sourceMetadata).not.toHaveProperty("content");
    expect((conversation.originalSourceData as typeof fixture[0]).mapping["user-1"]?.message?.content?.parts).toEqual(["Explain spaced repetition."]);
    expect(conversation.messages[0]?.timestamp).toBe("2023-11-14T22:13:21.000Z");
    expect(conversation.sourceUpdatedAt).toBe("2023-11-14T22:14:20.000Z");
    expect(result.diagnostics.some((item) => item.message.includes("unsupported"))).toBe(true);
  });
  it("reports malformed conversations rather than silently dropping them", () => {
    const result = new ChatGPTExportParser().parse([{ title: "missing id" }]);
    expect(result.conversations).toHaveLength(0);
    expect(result.diagnostics[0]?.severity).toBe("error");
  });

  it("reports when branch selection falls back because current_node is missing or invalid", () => {
    const noCurrentNode = new ChatGPTExportParser().parse([{ ...fixture[0], current_node: undefined }]);
    const invalidCurrentNode = new ChatGPTExportParser().parse([{ ...fixture[0], current_node: "missing-node" }]);
    expect(noCurrentNode.diagnostics.some((item) => item.message.includes("current_node is missing"))).toBe(true);
    expect(invalidCurrentNode.diagnostics.some((item) => item.message.includes("does not exist in mapping"))).toBe(true);
    expect(invalidCurrentNode.conversations[0]?.messages).toHaveLength(3);
  });
});
