import { describe, expect, it } from "vitest";
import { CreatorSourceAdapter } from "../src/connectors/the-creator/contract.js";

describe("The Creator source contract", () => {
  it("accepts a validated snapshot event and rejects malformed events", () => {
    const conversation = { source: "the-creator", sourceConversationId: "creator-1", title: "Sample", messages: [], sourceMetadata: {}, originalSourceData: {}, importedAt: "2025-01-01T00:00:00.000Z" };
    const result = new CreatorSourceAdapter().parse({ type: "conversation.snapshot", conversation });
    expect(result.conversations).toHaveLength(1);
    expect(new CreatorSourceAdapter().parse({ type: "unknown" }).diagnostics[0]?.severity).toBe("error");
  });
});
