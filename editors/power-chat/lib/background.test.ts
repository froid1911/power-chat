import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { VideoProcessorOptions } from "livekit-client";
import { APP_VERSION } from "./app-version.js";
import {
  backgroundEntry,
  backgroundsWork,
  createBackground,
  addPicture,
  listPictures,
  whyNotAdded,
} from "./background.js";
import { asset } from "./background-video.js";

const mock = vi.hoisted(() => ({
  segment: vi.fn(),
  close: vi.fn(),
  blur: vi.fn(),
  render: vi.fn(),
  destroy: vi.fn(),
  mask: vi.fn(),
  load: vi.fn(),
  picture: vi.fn(),
  lost: vi.fn(() => false),
}));
vi.mock("./background-model.js", () => ({
  model: new URL(
    "https://registry.vetra.io/-/cdn/@froid1911/power-chat/browser/model.tflite",
  ),
}));
vi.mock("@mediapipe/tasks-vision", () => ({
  ImageSegmenter: {
    createFromOptions: async () => ({
      segmentForVideo: mock.segment,
      close: mock.close,
    }),
  },
}));
vi.mock("./background-gl.js", () => ({
  createView: () => ({
    load: mock.load,
    mask: mock.mask,
    draw: mock.render,
    blur: mock.blur,
    picture: mock.picture,
    lost: mock.lost,
    destroy: mock.destroy,
  }),
}));

let source: ReadableStreamDefaultController;
let written: unknown[];
let now: number;
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
const opts = {
  track: {
    enabled: true,
    getSettings: () => ({ width: 640, height: 360 }),
    addEventListener: () => undefined,
  },
} as unknown as VideoProcessorOptions;
/** A camera whose browser says how many pictures it gave. */
const counting = (given: () => number) => ({
  ...opts,
  track: {
    ...opts.track,
    get stats() {
      return { deliveredFrames: given() };
    },
  },
});
function push(width = 640, height = 360, taken = now) {
  const frame = {
    displayWidth: width,
    displayHeight: height,
    timestamp: taken * 1000,
    close: vi.fn(),
  };
  source.enqueue(frame);
  return frame;
}
/** The first picture is never sent. */
async function warmUp() {
  push();
  await flush();
}
beforeEach(() => {
  written = [];
  now = 0;
  vi.stubGlobal("performance", { now: () => now });
  vi.stubGlobal("document", { createElement: () => ({}) });
  vi.stubGlobal("createImageBitmap", vi.fn());
  vi.stubGlobal(
    "OffscreenCanvas",
    class {
      constructor(
        public width: number,
        public height: number,
      ) {}
      getContext() {
        return { getExtension: () => null, isContextLost: () => false };
      }
    },
  );
  vi.stubGlobal(
    "VideoFrame",
    class {
      late: number;
      close = vi.fn();
      constructor(
        public canvas: unknown,
        public init: { timestamp?: number; displayWidth?: number },
      ) {
        this.late = now - (init.timestamp ?? now * 1000) / 1000;
      }
    },
  );
  vi.stubGlobal(
    "MediaStreamTrackProcessor",
    class {
      readable = new ReadableStream({
        start(controller) {
          source = controller;
        },
      });
    },
  );
  vi.stubGlobal(
    "MediaStreamTrackGenerator",
    class {
      writable = new WritableStream({
        write(frame) {
          written.push(frame);
        },
      });
      stop = vi.fn();
    },
  );
  mock.lost.mockReturnValue(false);
  mock.segment.mockImplementation((_frame, _time, callback) =>
    callback({
      confidenceMasks: [
        { getAsWebGLTexture: () => ({}), width: 256, height: 256 },
      ],
      close: vi.fn(),
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("keeps an open page on its own package, including lazy chunks and wasm", () => {
  const base = "https://registry.vetra.io/-/cdn/@froid1911/power-chat";
  const pinned = base + "@" + APP_VERSION;
  expect(backgroundEntry(base + "/browser/editor-abc.js")).toBe(
    pinned + "/browser/editors/power-chat/index.js",
  );
  expect(asset(new URL(base + "/browser/a.wasm"))).toBe(
    pinned + "/browser/a.wasm",
  );
  expect(asset(new URL(pinned + "/browser/a.js"))).toBe(
    pinned + "/browser/a.js",
  );
  expect(backgroundEntry("http://localhost/lib/background.ts")).toBeNull();
});
it("requires camera-driven frames even in a hidden tab", () => {
  expect(backgroundsWork()).toBe(true);
  vi.stubGlobal("MediaStreamTrackProcessor", undefined);
  expect(backgroundsWork()).toBe(false);
});
it("sends only rendered frames, switches in place and starts fresh on restart", async () => {
  const broken = vi.fn(),
    processor = createBackground("blur-light", broken);
  await processor.init(opts);
  const output = processor.processedTrack!;
  await warmUp();
  const frame = push();
  await flush();
  expect(written).toHaveLength(1);
  expect(written[0]).not.toBe(frame);
  expect(frame.close).toHaveBeenCalledOnce();
  expect(mock.load).toHaveBeenCalledBefore(mock.segment);
  expect(mock.mask).toHaveBeenCalledBefore(mock.render);
  expect(mock.mask).toHaveBeenLastCalledWith({}, 256, 256);
  await processor.use("blur-strong");
  expect(processor.processedTrack).toBe(output);
  expect(mock.blur.mock.calls).toEqual([["light"], ["strong"]]);
  await processor.restart({ ...opts, track: { ...opts.track } });
  expect(output.stop).toHaveBeenCalledOnce();
  expect(mock.blur).toHaveBeenLastCalledWith("strong");
  await warmUp();
  push(360, 640);
  await flush();
  expect(written[1]).toMatchObject({ canvas: { width: 360, height: 640 } });
  await processor.destroy();
  expect(mock.close).toHaveBeenCalledTimes(2);
  expect(mock.destroy).toHaveBeenCalledTimes(2);
  expect(processor.works()).toBe(false);
  expect(broken).not.toHaveBeenCalled();
});
it("doesn't send the picture that waited for the graphics card to start", async () => {
  const processor = createBackground("blur-light", vi.fn());
  await processor.init(opts);
  mock.segment.mockImplementationOnce((_frame, _time, callback) => {
    now += 400;
    callback({
      confidenceMasks: [
        { getAsWebGLTexture: () => ({}), width: 256, height: 256 },
      ],
      close: vi.fn(),
    });
  });
  const first = push();
  await flush();
  push();
  await flush();
  expect(first.close).toHaveBeenCalledOnce();
  expect(written).toMatchObject([{ late: 0 }]);
  await processor.destroy();
});
it("closes a frame without a mask and reports failure once", async () => {
  mock.segment.mockImplementationOnce(() => {});
  const broken = vi.fn(),
    processor = createBackground("blur-strong", broken);
  await processor.init(opts);
  const frame = push();
  await flush();
  expect(broken).toHaveBeenCalledOnce();
  expect(frame.close).toHaveBeenCalledOnce();
  expect(written).toEqual([]);
  expect(processor.works()).toBe(false);
  await processor.destroy();
});
it("turns the camera off once when the graphics card drops the picture", async () => {
  const broken = vi.fn(),
    processor = createBackground("blur-light", broken);
  await processor.init(opts);
  await warmUp();
  mock.lost.mockReturnValue(true);
  const frame = push();
  await flush();
  expect(broken).toHaveBeenCalledOnce();
  expect(frame.close).toHaveBeenCalledOnce();
  expect(written).toEqual([]);
  expect(mock.render).toHaveBeenCalledOnce();
  expect(processor.works()).toBe(false);
  await processor.destroy();
});
it("leaves a camera on that gives few pictures itself, as in a dim room", async () => {
  const broken = vi.fn(),
    processor = createBackground("blur-light", broken);
  await processor.init(opts);
  for (now = 0; now < 16_000; now += 100) {
    push();
    await flush();
  }
  expect(broken).not.toHaveBeenCalled();
  expect(mock.segment).toHaveBeenCalledTimes(160);
  expect(written.at(-1)).toMatchObject({ canvas: { width: 640, height: 360 } });
  await processor.destroy();
});
it("leaves a slow camera on whose pictures come unevenly", async () => {
  const broken = vi.fn(),
    processor = createBackground("blur-light", broken);
  let given = 0;
  await processor.init(counting(() => given));
  // Every third one is there at once, the others 30 ms later.
  for (let taken = 0; taken < 30_000; taken += 100) {
    now = taken + (given++ % 3 ? 30 : 0);
    push(640, 360, taken);
    await flush();
  }
  expect(broken).not.toHaveBeenCalled();
  expect(mock.segment).toHaveBeenCalledTimes(300);
  expect(written.at(-1)).toMatchObject({ canvas: { width: 640, height: 360 } });
  await processor.destroy();
});
it("doesn't take a pause of the camera for a slow device", async () => {
  const broken = vi.fn(),
    processor = createBackground("blur-light", broken);
  let given = 0;
  const track = Object.assign(new EventTarget(), {
    ...{ enabled: true, muted: false, getSettings: opts.track.getSettings },
    stats: {
      get deliveredFrames() {
        return given;
      },
    },
  });
  await processor.init({ ...opts, track } as unknown as VideoProcessorOptions);
  // It takes 20 of the 30 a second, most of them a little late.
  for (let pause = 0; pause < 4; pause++) {
    for (let i = 0; i < 60; i++) {
      given += 1.5;
      push(640, 360, now - (i % 3 ? 20 : 0));
      await flush();
      now += 50;
    }
    track.dispatchEvent(new Event("mute"));
    now += 10_000;
  }
  expect(broken).not.toHaveBeenCalled();
  expect(mock.segment).toHaveBeenCalledTimes(240);
  await processor.destroy();
});
it.each([
  ["with", counting(() => Math.floor((now * 30) / 1000))],
  ["without", opts],
])(
  "spares a device that the background and the rest of the page keep busy, %s a count of the camera's pictures",
  async (_, options) => {
    const quick = mock.segment.getMockImplementation()!;
    mock.segment.mockImplementation((...args) => {
      now += 50;
      quick(...args);
    });
    const broken = vi.fn(),
      processor = createBackground("blur-light", broken);
    await processor.init(options);
    // The camera gives 30 a second. The page needs 30 ms more after each one, and
    // then gets the newest.
    while (now < 16_000) {
      push(640, 360, Math.floor((now * 30) / 1000) * (1000 / 30));
      await flush();
      now += 30;
    }
    // Fewer masks are enough here.
    expect(mock.segment.mock.calls.length).toBeLessThan(written.length * 0.75);
    expect(broken).not.toHaveBeenCalled();
    expect(written.at(-1)).toMatchObject({
      canvas: { width: 640, height: 360 },
    });
    await processor.destroy();
  },
);
it("tries fewer masks, then a smaller picture, before it gives up", async () => {
  const quick = mock.segment.getMockImplementation()!;
  mock.segment.mockImplementation((...args) => {
    now += 200;
    quick(...args);
  });
  const broken = vi.fn(),
    processor = createBackground("blur-light", broken);
  await processor.init(opts);
  for (const time of [0, 4000, 4300, 4500]) {
    now = time;
    const frame = push();
    await flush();
    expect(frame.close).toHaveBeenCalledOnce();
  }
  expect(mock.segment).toHaveBeenCalledTimes(3);
  expect(broken).not.toHaveBeenCalled();
  // Then half the size, and only then not at all.
  now = 8000;
  push();
  await flush();
  expect(broken).not.toHaveBeenCalled();
  now = 8300;
  push();
  await flush();
  expect(written.at(-1)).toMatchObject({ canvas: { width: 320, height: 180 } });
  // The segmenter sizes the canvas after its picture: it gets the half one too.
  expect(mock.segment.mock.lastCall?.[0]).toMatchObject({
    init: { displayWidth: 320, displayHeight: 180 },
    close: expect.any(Function),
  });
  expect(mock.segment.mock.lastCall?.[0].close).toHaveBeenCalledOnce();
  now = 12_300;
  push();
  await flush();
  expect(broken).toHaveBeenCalledOnce();
  await processor.destroy();
});
it("offers eight small built-ins without storage and rejects unreadable uploads", async () => {
  const scenes = await listPictures();
  expect(scenes).toHaveLength(8);
  expect(
    scenes.every((p) => !p.own && p.thumb.startsWith("data:image/svg+xml,")),
  ).toBe(true);
  expect(scenes.reduce((n, p) => n + p.thumb.length, 0)).toBeLessThan(300000);
  await expect(
    addPicture(new Blob([], { type: "image/svg+xml" })),
  ).rejects.toThrow("PNG");
  vi.stubGlobal("createImageBitmap", vi.fn().mockRejectedValue(new Error()));
  await expect(addPicture(new Blob([], { type: "image/png" }))).rejects.toThrow(
    "Couldn't read",
  );
});
it("scales portrait pictures and refuses a thirteenth in the same write transaction", async () => {
  const add = vi.fn(),
    drawImage = vi.fn();
  let count = 11;
  vi.stubGlobal("indexedDB", {
    open() {
      const request = {
        result: {
          close() {},
          transaction(_store: string, mode: string) {
            expect(mode).toBe("readwrite");
            const tx = {
              oncomplete: vi.fn(),
              objectStore: () => ({
                add,
                count: () => {
                  const result = { result: count++, onsuccess: vi.fn() };
                  queueMicrotask(() => {
                    result.onsuccess();
                    tx.oncomplete();
                  });
                  return result;
                },
              }),
            };
            return tx;
          },
        },
        onsuccess: vi.fn(),
      };
      queueMicrotask(() => request.onsuccess());
      return request;
    },
  });
  vi.stubGlobal("document", {
    createElement: () => ({
      getContext: () => ({ drawImage, fillRect: vi.fn() }),
      toDataURL: () => "data:image/jpeg,thumb",
      toBlob: (done: (b: Blob) => void) => done(new Blob()),
    }),
  });
  const bitmap = { width: 2000, height: 4000, close: vi.fn() };
  vi.stubGlobal("createImageBitmap", async () => bitmap);
  const file = new Blob([], { type: "image/avif" });
  expect((await addPicture(file)).thumb).toBe("data:image/jpeg,thumb");
  expect(drawImage).toHaveBeenCalledWith(bitmap, 0, 0, 960, 1920);
  const refused = await addPicture(file).catch(whyNotAdded);
  expect(refused).toBe(
    "Remove a picture first. You can keep up to 12 backgrounds.",
  );
  // What a browser says of itself is nothing for people.
  for (const error of [
    new DOMException("Quota.", "QuotaExceededError"),
    new TypeError("Failed to fetch dynamically imported module"),
    null,
  ])
    expect(whyNotAdded(error)).toBe("Couldn't add this picture.");
  expect(add).toHaveBeenCalledOnce();
  expect(bitmap.close).toHaveBeenCalledTimes(2);
});

it("holds plain frames as soon as a background is requested, even if it can't load", async () => {
  const processor = createBackground("none", vi.fn());
  await processor.init(opts);
  const plain = push();
  await flush();
  expect(written).toEqual([plain]);
  const change = processor.use("picture:missing");
  const pending = push();
  await expect(change).rejects.toThrow();
  const after = push();
  await flush();
  expect(pending.close).toHaveBeenCalledOnce();
  expect(after.close).toHaveBeenCalledOnce();
  expect(written).toEqual([plain]);
  await processor.use("none");
  const resumed = push();
  await flush();
  expect(written).toEqual([plain, resumed]);
  await processor.destroy();
});

it("doesn't signal a runtime failure for a missing picture at startup", async () => {
  const broken = vi.fn();
  const processor = createBackground("picture:missing", broken);
  await expect(processor.init(opts)).rejects.toThrow();
  expect(processor.works()).toBe(false);
  expect(processor.processedTrack).toBeUndefined();
  expect(mock.close).toHaveBeenCalledOnce();
  expect(broken).not.toHaveBeenCalled();
});
