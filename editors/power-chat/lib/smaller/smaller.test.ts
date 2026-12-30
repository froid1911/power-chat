import { existsSync, readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { UploadTray } from "../../components/UploadTray.js";
import { Composer } from "../../components/Composer.js";
import {
  mayBeMedia,
  type PendingUpload,
  type Uploads,
  whatNext,
} from "../uploads.js";
import { createMaker } from "./client.js";
import type { Job, Outcome, Said } from "./types.js";
import { work } from "./worker.js";

const MB = 1024 * 1024;
const fileOf = (name: string, type: string, body: BlobPart = "x") =>
  new File([body], name, { type });
const job = (file: File): Job => ({
  file,
  size: "small",
  limit: 8 * MB,
  blocked: [],
});

describe("the worker", () => {
  const asOf = async (file: File) => (await work(job(file))).as;
  const raw = new Uint8Array([0x49, 0x49, 0x2a, 0, 8, 0, 0, 0]);

  it("asks about pictures and videos that it can't clean", async () => {
    expect(await asOf(fileOf("a.dng", "", raw))).toBe("asks");
    expect(await asOf(fileOf("a.tif", "image/tiff", raw))).toBe("asks");
    expect(await asOf(fileOf("a.avi", "video/x-msvideo", raw))).toBe("asks");
    // A JPEG that is broken, and nothing here can draw it.
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0, 4, 1, 2]);
    expect(await asOf(fileOf("a.jpg", "image/jpeg", jpeg))).toBe("asks");
  });

  it("asks about a film in AVIF, of which drawing would leave one picture", async () => {
    const film = new TextEncoder().encode("\0\0\0\x18ftypavis\0\0\0\0avifmif1");
    // A browser that can draw it.
    vi.stubGlobal("createImageBitmap", () =>
      Promise.resolve({ width: 9, height: 9, close: () => undefined }),
    );
    vi.stubGlobal(
      "OffscreenCanvas",
      class {
        getContext = () => ({ drawImage: () => undefined });
        convertToBlob = () =>
          Promise.resolve(new Blob(["x"], { type: "image/webp" }));
      },
    );
    onTestFinished(() => void vi.unstubAllGlobals());
    expect(await asOf(fileOf("a.avif", "image/avif", film))).toBe("asks");
    expect(await asOf(fileOf("a", "", film))).toBe("asks");
  });

  it("lets everything else go as it is", async () => {
    expect(await asOf(fileOf("a.ts", "video/mp2t", "let a = 1;"))).toBe(
      "other",
    );
    expect(await asOf(fileOf("notes", "", "hello"))).toBe("other");
    expect(
      await asOf(fileOf("a.zip", "", new Uint8Array([80, 75, 3, 4]))),
    ).toBe("other");
  });

  it("takes no text for a video because of one word in it", async () => {
    const text = "The free seats are at the back.";
    expect(await asOf(fileOf("notes", "", text))).toBe("other");
    // An old film without "ftyp" is still one.
    const film = new TextEncoder().encode("\0\0\0\x08wide\0\0\0\0mdat");
    expect(await asOf(fileOf("film", "", film))).toBe("asks");
  });

  it("cleans a picture whose name and type say something else", async () => {
    const gif = new Uint8Array([
      ...new TextEncoder().encode("GIF89a"),
      ...[1, 0, 1, 0, 0, 0, 0],
      ...[0x21, 0xfe, 5, ...new TextEncoder().encode("PLACE"), 0],
      ...[0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 1, 0, 0, 0x3b],
    ]);
    const outcome = await work(job(fileOf("a.bin", "", gif)));
    if (outcome.as !== "ready") throw new Error(outcome.as);
    expect(await outcome.file.text()).not.toContain("PLACE");
    expect(outcome.file.name).toBe("a.bin");
  });
});

describe("the page", () => {
  const READY: Outcome = {
    as: "ready",
    file: fileOf("a.mp4", "video/mp4"),
    sizes: [],
  };
  type Fake = Parameters<typeof createMaker>[1] extends (url: string) => infer W
    ? W
    : never;
  const workers = (
    answer: (job: Job, say: (said: Said) => void, fail: () => void) => void,
  ) => {
    const all: Array<Fake & { gone: boolean }> = [];
    const start = () => {
      const worker: Fake & { gone: boolean } = {
        gone: false,
        onmessage: null,
        onerror: null,
        terminate: () => void (worker.gone = true),
        postMessage: ({ id, job }) =>
          answer(
            job,
            (said) =>
              worker.onmessage?.({
                data: typeof said === "string" ? said : { ...said, id },
              } as MessageEvent<Said>),
            () => worker.onerror?.(new Error("no memory")),
          ),
      };
      all.push(worker);
      queueMicrotask(() =>
        worker.onmessage?.({ data: "ready" } as MessageEvent<Said>),
      );
      return worker;
    };
    return { all, start };
  };
  const load = () => Promise.resolve({ workerUrl: "w", work: vi.fn() });
  const options = (signal = new AbortController().signal) => ({
    signal,
    onProgress: vi.fn(),
  });
  const video = job(fileOf("a.mov", "video/quicktime"));
  const later = () => new Promise((resolve) => setTimeout(resolve, 5));

  it("makes one video at a time, and pictures beside it", async () => {
    const open: Array<{ job: Job; done: () => void }> = [];
    const { all, start } = workers((job, say) =>
      open.push({ job, done: () => say({ id: 0, outcome: READY }) }),
    );
    const make = createMaker(load, start);
    const first = make(video, options());
    const second = make(video, options());
    const picture = make(job(fileOf("a.jpg", "image/jpeg")), options());
    await later();
    expect(open.map((o) => o.job.file.name)).toEqual(["a.mov", "a.jpg"]);
    open[0].done();
    open[1].done();
    await Promise.all([first, picture]);
    await later();
    expect(open).toHaveLength(3);
    open[2].done();
    await second;
    expect(all.every((worker) => worker.gone)).toBe(true);
  });

  it("knows the videos of special cameras, which have no type", async () => {
    const open: string[] = [];
    const { start } = workers((job) => void open.push(job.file.name));
    const make = createMaker(load, start);
    for (const name of ["a.insv", "b.LRV", "c.3gp", "d.jpg"])
      void make(job(fileOf(name, "")), options());
    await later();
    expect(open).toEqual(["a.insv", "d.jpg"]);
  });

  it("stops at once when someone cancels, and says how far it is", async () => {
    const stop = new AbortController();
    const { all, start } = workers((_, say) =>
      say({ id: 0, progress: { part: 0.4 } }),
    );
    const own = options(stop.signal);
    const made = createMaker(load, start)(video, own);
    await later();
    expect(own.onProgress).toHaveBeenCalledWith({ part: 0.4 });
    stop.abort();
    await expect(made).rejects.toThrow();
    expect(all).toHaveLength(1);
    expect(all[0].gone).toBe(true);
  });

  it("only takes the place out after a worker gave up, and asks after two", async () => {
    const notes: Array<string | undefined> = [];
    const once = workers((job, say, fail) => {
      notes.push(job.note);
      if (job.note) say({ id: 0, outcome: READY });
      else fail();
    });
    expect(await createMaker(load, once.start)(video, options())).toBe(READY);
    expect(notes).toEqual([undefined, "Couldn't be made smaller"]);
    const never = workers((_, _say, fail) => fail());
    expect(await createMaker(load, never.start)(video, options())).toEqual({
      as: "asks",
    });
  });

  it("does itself what a worker may not load, and can stop that too", async () => {
    const { start } = workers((_, say) =>
      say({ id: 0, outcome: { as: "page" } }),
    );
    const work = vi.fn(() => Promise.resolve(READY));
    const own = options();
    const make = createMaker(
      () => Promise.resolve({ workerUrl: "w", work }),
      start,
    );
    expect(await make(video, own)).toBe(READY);
    expect(work).toHaveBeenCalledExactlyOnceWith(video, own);
  });

  it("remembers what samples of a video said, for its other sizes", async () => {
    const seen: Array<Job["measured"]> = [];
    const measured = { isStill: true, natural: { "854x480@15": 5 }, least: {} };
    const { start } = workers((job, say) => {
      seen.push(job.measured);
      say({ id: 0, outcome: { ...READY, measured } as Outcome });
    });
    const make = createMaker(load, start);
    await make(video, options());
    await make({ ...video, size: "hd" }, options());
    await make(job(fileOf("b.mov", "video/quicktime")), options());
    expect(seen).toEqual([undefined, measured, undefined]);
  });

  it("says that a video waits for the one before it", async () => {
    const { start } = workers(
      (_, say) => void setTimeout(() => say({ id: 0, outcome: READY })),
    );
    const make = createMaker(load, start);
    const [one, two, three] = [options(), options(), options()];
    await Promise.all([make(video, one), make(video, two)]);
    await later();
    await make(video, three);
    const waits = { part: 0, doing: "waits" };
    expect(one.onProgress).not.toHaveBeenCalledWith(waits);
    expect(two.onProgress).toHaveBeenCalledWith(waits);
    expect(three.onProgress).not.toHaveBeenCalledWith(waits);
  });

  it("says no longer that it waits once it is its turn, unless it was stopped", async () => {
    const open: Array<() => void> = [];
    const { start } = workers((_, say) =>
      open.push(() => say({ id: 0, outcome: READY })),
    );
    const make = createMaker(load, start);
    const picture = job(fileOf("a.jpg", "image/jpeg"));
    const stop = new AbortController();
    const [two, three] = [options(), options(stop.signal)];
    const first = make(picture, options());
    const second = make(picture, two);
    const third = make(picture, three);
    third.catch(() => undefined);
    await later();
    const waits = { part: 0, doing: "waits" };
    expect(two.onProgress.mock.calls).toEqual([[waits]]);
    stop.abort();
    open[0]();
    await first;
    await later();
    expect(two.onProgress.mock.calls).toEqual([[waits], [{ part: 0 }]]);
    open[1]();
    await second;
    await expect(third).rejects.toThrow();
    // Its file may be in the tray again by then, in another size.
    expect(three.onProgress.mock.calls).toEqual([[waits]]);
  });

  it("asks when this part of the app can't be loaded", async () => {
    const make = createMaker(
      () => Promise.reject(new Error("offline")),
      vi.fn(),
    );
    expect(await make(video, options())).toEqual({ as: "asks" });
  });
});

describe("before it is sent", () => {
  const mov = fileOf("a.mov", "video/quicktime", new Uint8Array(1000));

  it("uploads nothing that has its place until someone says so", () => {
    expect(whatNext(mov, { as: "asks" }, 5000)).toMatchObject({
      file: null,
      change: { status: "asks" },
    });
  });

  it("uploads the new file, and shows both sizes", () => {
    const file = fileOf("a.mp4", "video/mp4", new Uint8Array(100));
    const next = whatNext(
      mov,
      { as: "ready", file, sizes: ["small", "original"] },
      500,
    );
    expect(next.file).toBe(file);
    expect(next.change).toMatchObject({ name: "a.mp4", size: 100, was: 1000 });
  });

  it("uploads nothing that is too large, whatever the outcome", () => {
    expect(
      whatNext(mov, { as: "ready", file: mov, sizes: [] }, 500).file,
    ).toBeNull();
    expect(whatNext(mov, { as: "other" }, 500).file).toBeNull();
    expect(whatNext(mov, { as: "asks" }, 500).change.status).toBe("error");
  });

  it("shows the picked file again when another size of it can't be made", () => {
    const picked = { name: "a.mov", size: 1000, type: "video/quicktime" };
    const no = { as: "no" as const, why: "Too large.", sizes: [] };
    expect(whatNext(mov, { as: "asks" }, 5000).change).toMatchObject(picked);
    expect(whatNext(mov, no, 5000).change).toMatchObject(picked);
    expect(whatNext(mov, { as: "other" }, 5000).change).toMatchObject(picked);
    // Without a type, what was found out about it stands.
    const bare = fileOf("a.mov", "", new Uint8Array(1000));
    expect(whatNext(bare, no, 5000).change).not.toHaveProperty("type");
  });

  it("looks into pictures, videos and files without a type", () => {
    expect(
      ["image/jpeg", "video/mp4", "", "image/heic"].every((type) =>
        mayBeMedia({ type }),
      ),
    ).toBe(true);
    expect(
      ["image/svg+xml", "text/plain", "application/pdf"].some((type) =>
        mayBeMedia({ type }),
      ),
    ).toBe(false);
  });

  const item: PendingUpload = {
    key: "a",
    name: "clip.mp4",
    size: 6.8 * MB,
    type: "video/mp4",
    previewUrl: null,
    status: "done",
    progress: 1,
    chosen: "small",
  };
  const tray = (change: Partial<PendingUpload>) =>
    renderToStaticMarkup(
      createElement(UploadTray, {
        items: [{ ...item, ...change }],
        onRemove: vi.fn(),
        onChoose: vi.fn(),
        onSendAsIs: vi.fn(),
      }),
    );

  it("shows what happens, both sizes, and a choice", () => {
    expect(tray({ status: "making", progress: 0.4 })).toContain(
      "Making it smaller, 40%",
    );
    const done = tray({
      was: 42 * MB,
      sizes: ["small", "hd", "original"],
      originalTooLarge: true,
    });
    expect(done).toContain("42 MB → 6.8 MB");
    expect(done).toContain('aria-label="Size of clip.mp4"');
    expect(done).toMatch(
      /<option value="original" disabled="">Original, too large/,
    );
    expect(tray({ status: "asks" })).toContain("Send it anyway");
  });

  it("says how long it takes, and what comes before", () => {
    const making = (change: Partial<PendingUpload>) =>
      tray({ status: "making", progress: 0.31, ...change });
    expect(making({ left: 118 })).toContain(
      "Making it smaller, 31%, about 2 minutes left",
    );
    expect(making({ left: 33 })).toContain("about 40 seconds left");
    expect(making({ left: 58 })).toContain("about 1 minute left");
    expect(making({ left: 3 })).toContain("a few seconds left");
    expect(making({ doing: "looks" })).toContain("Trying how small it gets");
    // Nobody has to wait for one size to choose another.
    expect(making({ sizes: ["smallest", "small", "hd"] })).toContain(
      "Smallest, 480p",
    );
    expect(making({ doing: "waits" })).toContain("Waits for the other video");
    const picture = making({ doing: "waits", type: "image/jpeg" });
    expect(picture).toContain("Waits for its turn");
    expect(picture).not.toContain("video");
  });

  it("says what was lowered, and how large the other sizes get", () => {
    const html = tray({
      was: 40 * MB,
      size: 7.8 * MB,
      lowered: "15 pictures a second",
      sizes: ["smallest", "small", "hd", "original"],
      about: { smallest: 5 * MB, small: 7.8 * MB, hd: null },
    });
    expect(html).toContain("40 MB → 7.8 MB, 15 pictures a second");
    expect(html).toContain("Smallest, 480p, about 5.0 MB");
    expect(html).toContain("Small, 720p<");
    expect(html).toMatch(/value="hd" disabled="">HD, 1080p, too large/);
  });

  it("shows what helps when it can't be sent", () => {
    const next = whatNext(
      mov,
      { as: "no", why: "Too large.", help: "Ask for more.", sizes: ["small"] },
      5000,
    );
    expect(next.file).toBeNull();
    const html = tray(next.change);
    expect(html).toContain("Too large.");
    expect(html).toContain("Ask for more.");
    const all = { small: null, hd: null };
    const about = { ...next.change, originalTooLarge: true, about: all };
    expect(
      tray({ ...about, sizes: ["small", "hd", "original"] }),
    ).not.toContain("<select");
    expect(
      tray({ ...about, sizes: ["small", "original"], about: {} }),
    ).toContain("<select");
  });

  it("takes no message before it is known what goes up with it", () => {
    const sendIsOff = (change: Partial<Uploads>) => {
      const uploads = {
        items: [item],
        enabled: true,
        ready: true,
        making: false,
        uploading: false,
        asking: false,
        ...change,
      } as Uploads;
      const html = renderToStaticMarkup(
        createElement(Composer, {
          channelName: "#general",
          disabledReason: null,
          replyTo: null,
          onCancelReply: vi.fn(),
          onSend: vi.fn(),
          onTyping: vi.fn(),
          typingNames: [],
          uploads,
          chat: "c",
        }),
      );
      return /<button[^>]*aria-label="Send message"[^>]*disabled=""/.test(html);
    };
    expect(sendIsOff({})).toBe(false);
    expect(sendIsOff({ making: true })).toBe(true);
    expect(sendIsOff({ asking: true })).toBe(true);
    // Sent then, it goes out once they are up (Composer.test.tsx).
    expect(sendIsOff({ uploading: true })).toBe(false);
  });
});

/** What a module loads: at once, or also what it may load later. */
function reached(
  start: string,
  later: boolean,
): { files: Set<string>; packages: Set<string> } {
  const files = new Set<string>();
  const packages = new Set<string>();
  const visit = (file: string) => {
    if (files.has(file)) return;
    files.add(file);
    const code = readFileSync(file, "utf-8");
    const names = [
      ...code.matchAll(
        /^(?:import|export)\s(?!type\b)[^;]*?from\s*"([^"]+)"/gm,
      ),
      ...(later ? code.matchAll(/(?<!`)\bimport\("([^"]+)"\)/g) : []),
    ].map(([, name]) => name);
    for (const name of names) {
      if (!name.startsWith(".")) {
        packages.add(name);
        continue;
      }
      const base = new URL(name.replace(/\.js$/, ""), `file://${file}`)
        .pathname;
      const path = [`${base}.ts`, `${base}.tsx`].find((each) =>
        existsSync(each),
      );
      if (path) visit(path);
    }
  };
  visit(new URL(start, import.meta.url).pathname);
  return { files, packages };
}

describe("what loads when", () => {
  const isOurs = (file: string) => /\/smaller\/(?!types)/.test(file);

  it("loads none of this with the chat, only once a file is picked", () => {
    const now = reached("../../editor.tsx", false);
    expect(now.files.size).toBeGreaterThan(100);
    expect([...now.files].filter(isOurs)).toEqual([]);
    expect(
      [...now.packages].filter((name) => name.includes("mediabunny")),
    ).toEqual([]);
    expect([...reached("../../editor.tsx", true).files].some(isOurs)).toBe(
      true,
    );
  });

  it("shares no module between what the worker loads at once and later", () => {
    // It would be a part of its own, which Firefox doesn't load in a worker.
    const own = reached("./worker.ts", false).files;
    const video = reached("./video.ts", true).files;
    expect(video.size).toBeGreaterThan(2);
    expect([...video].filter((file) => own.has(file))).toEqual([]);
  });

  it("loads the library only for a video, and shares nothing with the chat", () => {
    expect([...reached("./worker.ts", false).packages]).toEqual([]);
    const all = reached("./worker.ts", true);
    expect([...all.packages].sort()).toEqual([
      "@mediabunny/aac-encoder",
      "mediabunny",
    ]);
    expect([...all.files].every((file) => file.includes("/smaller/"))).toBe(
      true,
    );
    // What two parts of it shared would be a part that the page loads too.
    expect(
      [...reached("./client.ts", false).files].filter(isOurs),
    ).toHaveLength(1);
  });
});
