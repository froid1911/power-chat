import { it, expect, vi } from "vitest";
import { forgetStills, stillFor } from "./stills.js";
import { fileUrl } from "./files.js";
import { ChatApi } from "./api.js";

vi.mock("@powerhousedao/reactor-browser", () => ({
  ambientRenownTokenProvider: async () => "token",
}));

it("uses the signed file route and cancels an older server's whole response", async () => {
  const api = new ChatApi("https://chat.test/graphql", "viewer");
  const cancel = vi.fn();
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(new Response(new ReadableStream({ cancel })))
    .mockResolvedValueOnce(
      new Response("abc", {
        status: 206,
        headers: { "Content-Range": "bytes 1-3/10", "Content-Length": "3" },
      }),
    );
  vi.stubGlobal("fetch", fetch);
  try {
    const part = () =>
      api.fetchFile("/files", "m", "f", undefined, {
        start: 1,
        end: 4,
        size: 10,
      });
    await expect(part()).rejects.toThrow();
    expect(cancel).toHaveBeenCalled();
    expect(await (await part()).text()).toBe("abc");
    expect(fetch).toHaveBeenCalledWith(
      "https://chat.test/files/m/f?viewer=viewer",
      expect.objectContaining({
        headers: { range: "bytes=1-3", authorization: "Bearer token" },
      }),
    );
  } finally {
    vi.unstubAllGlobals();
  }
});

it("limits decoding to two and drops jobs that left the screen", async () => {
  const wait = new AbortController();
  const signal = new AbortController().signal;
  const frame = { url: "picture", seconds: 2 };
  let finish!: () => void;
  const gate = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const make = vi.fn(async () => {
    await gate;
    return frame;
  });
  const jobs = ["a", "b", "c"].map((k) => stillFor(k, signal, make));
  const left = stillFor("gone", wait.signal, make);
  expect(make).toHaveBeenCalledTimes(2);
  wait.abort();
  await expect(left).rejects.toThrow();
  finish();
  await Promise.all(jobs);
  await stillFor("a", signal, make);
  expect(make).toHaveBeenCalledTimes(3);
  forgetStills();
  await stillFor("a", signal, make);
  expect(make).toHaveBeenCalledTimes(4);
});

it("drops a still along with older files when the page fills up", async () => {
  const signal = new AbortController().signal;
  const make = vi.fn(async () => ({ seconds: 10, url: "small" }));
  await stillFor("first", signal, make);
  for (let i = 0; i < 120; i++)
    await fileUrl("file" + i, async () => new Blob(["x"]));
  await stillFor("first", signal, make);
  expect(make).toHaveBeenCalledTimes(2);
});

it("tries later after a black frame and keeps the original duration", async () => {
  const getCanvas = vi.fn(async (timestamp: number) => ({ canvas: timestamp }));
  const context = {
    drawImage: vi.fn(),
    getImageData: () => ({ data: new Uint8Array(4) }),
  };
  vi.stubGlobal("document", {
    createElement: () => ({
      getContext: () => context,
      toDataURL: () => "jpeg",
    }),
  });
  vi.doMock("mediabunny", () => ({
    ALL_FORMATS: [],
    CustomSource: class {},
    Input: class {
      getPrimaryVideoTrack = () => ({
        canDecode: () => true,
        getDisplayWidth: () => 320,
        getDisplayHeight: () => 180,
        getFirstTimestamp: () => 0,
      });
      getDurationFromMetadata = () => 42;
      dispose() {}
    },
    CanvasSink: class {
      getCanvas = getCanvas;
    },
  }));
  try {
    const { videoFrame } = await import("./video-frame.js");
    expect(
      await videoFrame(1000, vi.fn(), new AbortController().signal),
    ).toEqual({ url: "jpeg", seconds: 42 });
    expect(getCanvas.mock.calls).toEqual([[0], [3]]);
    expect(context.drawImage).toHaveBeenLastCalledWith(3, 0, 0);
  } finally {
    vi.doUnmock("mediabunny");
    vi.unstubAllGlobals();
  }
});
