import { expect, it, onTestFinished, vi } from "vitest";
import {
  setServerAttachments,
  type ServerAttachments,
} from "../../../processors/message-index/server-attachments.js";
import type { ReadMessage } from "../bots/message.js";
import { BotHost } from "./bot-host.js";

it("hands a bot no file that is stored with more bytes than it reads", async () => {
  const file = {
    ...{ id: "f", ref: "attachment://v1:a", sizeBytes: 1 },
    ...{ fileName: "a.pdf", mimeType: "application/pdf" },
  };
  const cancel = vi.fn();
  const download = () =>
    Promise.resolve({
      header: { sizeBytes: 3 },
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode("pdf"));
          controller.close();
        },
        cancel,
      }),
    });
  setServerAttachments({ download } as unknown as ServerAttachments);
  onTestFinished(() => setServerAttachments(undefined));
  const message = { id: "m", bucketId: "b", attachments: [file] };
  const host = new BotHost({
    apps: {},
    finding: { findMessage: () => Promise.resolve(message) },
  } as never);
  const read = (most: number) =>
    host.bots["deps"].bytesOf(message as unknown as ReadMessage, file, most);
  expect(new TextDecoder().decode(await read(3))).toBe("pdf");
  await expect(read(2)).rejects.toThrow("too large");
});
