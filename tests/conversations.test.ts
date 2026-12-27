import { describe, expect, it } from "vitest";
import { ConversationSchema, identifySource } from "../src/conversations/model.js";
import { ChatGPTExportParser } from "../src/connectors/chatgpt/export-parser.js";
import fixture from "./fixtures/chatgpt-export.json";

describe("conversation model", () => {
  it("validates provider-neutral records and source identity", () => {
    expect(identifySource("chatgpt")).toBe("chatgpt");
    expect(() => identifySource("other")).toThrow();
    expect(() => ConversationSchema.parse({})).toThrow();
  });
  it("normalizes the active branch and retains source data", () => {
    const result = new ChatGPTExportParser().parse(fixture);
    const conversation = result.conversations[0]!;
    expect(conversation.messages.map((message) => message.id)).toEqual(["msg-user", "msg-final"]);
    expect(conversation.messages[1]?.content).toContain("increasing intervals");
    expect(conversation.originalSourceData).toEqual(fixture[0]);
    expect(conversation.messages[0]?.timestamp).toBe("2023-11-14T22:13:21.000Z");
    expect(result.diagnostics.some((item) => item.message.includes("unsupported"))).toBe(true);
  });
  it("reports malformed conversations rather than silently dropping them", () => {
    const result = new ChatGPTExportParser().parse([{ title: "missing id" }]);
    expect(result.conversations).toHaveLength(0);
    expect(result.diagnostics[0]?.severity).toBe("error");
  });
});
