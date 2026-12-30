import { expect, it, onTestFinished, vi } from "vitest";
import {
  setServerAttachments,
  type ServerAttachments,
} from "../../../processors/message-index/server-attachments.js";
import { Files, type FilesDeps } from "./files.js";

vi.mock("../scan.js", () => ({ clamavConfig: () => null }));

/** A film of ten bytes, and what its sender says about it. */
function fixture(said: object = {}, stored = 10) {
  const file = {
    id: "f",
    fileName: "clip.mp4",
    sizeBytes: 10,
    mimeType: "video/mp4",
    ref: "attachment://v1:a",
    ...said,
  };
  const cancel = vi.fn();
  const download = vi.fn(async () => ({
    header: { sizeBytes: stored },
    body: new ReadableStream({
      start(controller) {
        for (const chunk of ["012", "3456", "789"])
          controller.enqueue(new TextEncoder().encode(chunk));
      },
      cancel,
    }),
  }));
  setServerAttachments({ download } as unknown as ServerAttachments);
  onTestFinished(() => setServerAttachments(undefined));
  const files = new Files({
    finding: {
      findMessage: async () => ({ bucketId: "b", attachments: [file] }),
    },
    access: { readerOf: (address: string) => async () => address === "me" },
  } as unknown as FilesDeps);
  return {
    get: (range?: string, who = "me") =>
      files.serveFile("m", "f", who, "", range),
    cancel,
    download,
  };
}

it("checks access before revealing even the size", async () => {
  const { get, download } = fixture();
  expect((await get("bytes=30-", "other")).status).toBe(404);
  expect(download).not.toHaveBeenCalled();
});
it("serves only the requested bytes, cancelling the attachment stream", async () => {
  const { get, cancel } = fixture();
  for (const [range, expected] of [
    ["bytes=2-4", "234"],
    ["bytes=7-", "789"],
    ["bytes=-2", "89"],
    ["bytes=8-50", "89"],
    ["bytes=-20", "0123456789"],
  ]) {
    const response = await get(range);
    expect(response.status).toBe(206);
    expect(response.headers.get("accept-ranges")).toBe("bytes");
    expect(response.headers.get("content-length")).toBe(
      String(expected.length),
    );
    expect(response.headers.get("content-range")).toBe(
      `bytes ${expected[0]}-${expected.at(-1)}/10`,
    );
    expect(await response.text()).toBe(expected);
  }
  expect(cancel).toHaveBeenCalledTimes(5);
  for (const range of [undefined, "pages=1-2"]) {
    const full = await get(range);
    expect(full.status).toBe(200);
    expect(full.headers.get("content-range")).toBeNull();
    await full.body?.cancel();
  }
});
it("rejects empty, impossible and multiple byte ranges", async () => {
  const { get, cancel } = fixture();
  const ranges = [
    "bytes=-",
    "bytes=-0",
    "bytes=10-",
    "bytes=2-1",
    "bytes=0-1,4-5",
    "bytes=X-",
  ];
  for (const range of ranges) {
    const response = await get(range);
    expect(response.status).toBe(416);
    expect(response.headers.get("content-range")).toBe("bytes */10");
  }
  expect(cancel).toHaveBeenCalledTimes(ranges.length);
});
it("goes by the size that is stored, whatever the message says", async () => {
  for (const sizeBytes of [1, 1000]) {
    const { get } = fixture({ sizeBytes });
    const full = await get();
    expect(full.headers.get("content-length")).toBe("10");
    await full.body?.cancel();
    const part = await get("bytes=7-");
    expect(part.headers.get("content-range")).toBe("bytes 7-9/10");
    expect(await part.text()).toBe("789");
  }
});
it("holds back a file over the limit that was said to be smaller", async () => {
  const large = 9 * 1024 * 1024;
  const { get, cancel } = fixture({ sizeBytes: 1 }, large);
  expect((await get()).status).toBe(404);
  expect((await get("bytes=0-1")).status).toBe(404);
  expect(cancel).toHaveBeenCalledTimes(2);
  // Sent under a higher limit, it still opens.
  const before = fixture({ sizeBytes: large }, large);
  expect((await before.get()).status).toBe(200);
});
