import { describe, expect, it } from "vitest";
import { MessageBucketV1 } from "../../index.js";

describe("Message Bucket v1", () => {
  it("creates an empty, unopened bucket", () => {
    const document = MessageBucketV1.utils.createDocument();
    expect(document.header.documentType).toBe("powerchat/message-bucket");
    expect(document.state.global).toStrictEqual({
      serverId: null,
      channelId: null,
      sequence: null,
      capacity: 0,
      sealed: false,
      openedAt: null,
      sealedAt: null,
      messages: [],
    });
  });
});
