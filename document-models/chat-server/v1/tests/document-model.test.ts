import { describe, expect, it } from "vitest";
import { ChatServerV1 } from "../../index.js";

describe("Chat Server v1", () => {
  it("creates a document with the @everyone role and nothing else", () => {
    const document = ChatServerV1.utils.createDocument();
    expect(document.header.documentType).toBe("powerchat/chat-server");
    expect(document.state.global.name).toBe("");
    expect(document.state.global.channels).toStrictEqual([]);
    expect(document.state.global.members).toStrictEqual([]);
    expect(document.state.global.roles.map((role) => role.id)).toStrictEqual([
      "everyone",
    ]);
  });
});
