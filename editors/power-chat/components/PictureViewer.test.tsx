/** What the viewer loads, and what its buttons do with it. */
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Attachment, ChatMessage } from "../lib/api.js";
import { draw, nameOf } from "../lib/test-draw.js";

const has = vi.hoisted(() => ({
  touch: false,
  loaded: {} as { url?: string; error?: string },
  asked: [] as boolean[],
  download: vi.fn<(message: object, file: Attachment) => Promise<Blob>>(),
  save: vi.fn<(blob: Blob, name: string) => void>(),
  film: {} as { url?: string; retry?: () => Promise<boolean> },
}));
vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("../lib/test-draw.js")).hooks,
}));
vi.mock("../lib/active.js", async (real) => ({
  ...(await real<object>()),
  isHandheld: () => has.touch,
}));
vi.mock("../lib/chat.js", () => ({ useChat: () => ({ api: {} }) }));
vi.mock("../lib/profiles.js", async (real) => ({
  ...(await real<object>()),
  useNames: () => (_id: string, name: string) => name,
}));
vi.mock("../lib/files.js", async (real) => ({
  ...(await real<object>()),
  saveBlob: has.save,
}));
vi.mock("../lib/picture-stage.js", () => ({
  ...{ GAP: 0, STEP: 1, coverScreen: () => () => undefined },
  runStage: () => ({
    ...{ arrive: () => undefined, settle: () => undefined },
    end: () => undefined,
  }),
}));
vi.mock("../lib/file-bytes.js", async (real) => ({
  ...(await real<object>()),
  useBytes: () => has.download,
}));
vi.mock("./MessageFiles.js", async (real) => ({
  useDownload: (await real<{ useDownload: unknown }>()).useDownload,
  useFile: (_message: unknown, _file: unknown, load: boolean) => {
    has.asked.push(load);
    return load ? has.loaded : {};
  },
  useVideo: () => has.film,
  RiskyDownload: () => null,
}));
vi.stubGlobal("window", {
  ...{ innerWidth: 1280, innerHeight: 800 },
  addEventListener: () => undefined,
});
const element = { focus: () => undefined, offsetHeight: 0 };
vi.stubGlobal("document", { body: {}, activeElement: element });
vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    disconnect() {}
  },
);
vi.stubGlobal("fetch", async () => new Response("bytes"));

const { PictureViewer } = await import("./PictureViewer.js");

const open = (fileName: string, mimeType: string, others: string[] = []) => {
  const pictures = [fileName, ...others].map((fileName) => {
    const file: Attachment = {
      ...{ id: fileName, ref: fileName, fileName, mimeType },
      ...{ sizeBytes: 2_000, width: 800, height: 600 },
    };
    const message = {
      ...{ id: "m", authorId: "a", authorName: "Ann", content: "" },
      ...{ createdAt: "2026-12-26T10:00:00.000Z", attachments: [file] },
    } as unknown as ChatMessage;
    return { message, file };
  });
  const view = draw(
    PictureViewer,
    {
      ...{ pictures, at: 0, from: element, is24h: true },
      ...{ who: {}, onMove: vi.fn(), onClose: vi.fn(), onReply: null },
    },
    () => element,
  );
  /** The button, once what was asked for has come. */
  const button = async (label = "Download") => {
    await new Promise((done) => setTimeout(done, 0));
    await new Promise((done) => setTimeout(done, 0));
    const { type, props } = view.find(
      (each) => nameOf(each) === "PictureTools",
    )!;
    const tools = (type as (props: object) => ReactNode)(props);
    return draw(() => tools, {}).find((each) => each.props.label === label)!
      .props as { disabled: boolean; onClick: () => void };
  };
  return {
    ...{ button, find: view.find },
    goTo: (at: number) => void view.change({ at }),
    /** What it says for a moment, over the picture. */
    note: () =>
      view.find(({ props }) => String(props.className).includes("bg-black/80"))
        ?.props.children,
  };
};

beforeEach(() => {
  Object.assign(has, { touch: false, loaded: {}, asked: [], film: {} });
  has.download.mockReset().mockResolvedValue(new Blob(["bytes"]));
  has.save.mockReset();
  vi.stubGlobal("navigator", {});
});

describe("a video over the whole screen", () => {
  it("isn't loaded a second time on a computer until someone downloads it", async () => {
    const { button } = open("a.mp4", "video/mp4");
    const { disabled, onClick } = await button();
    expect(has.asked).not.toContain(true);
    expect(disabled).toBeFalsy();
    onClick();
    expect(has.download).toHaveBeenCalledOnce();
  });

  it("is there ahead on a phone, which shares only right after a tap", async () => {
    has.touch = true;
    const { button } = open("a.mp4", "video/mp4");
    expect(has.asked).toContain(true);
    expect((await button()).disabled).toBe(true);
    has.loaded = { url: "blob:film" };
    await button();
    const { disabled, onClick } = await button();
    expect(disabled).toBeFalsy();
    onClick();
    expect(has.save).toHaveBeenCalledOnce();
    expect(has.download).not.toHaveBeenCalled();
  });

  it("can be downloaded where loading it ahead didn't work", async () => {
    has.touch = true;
    has.loaded = { error: "The file couldn't be loaded." };
    const { button } = open("a.mp4", "video/mp4");
    const { disabled, onClick } = await button();
    expect(disabled).toBeFalsy();
    onClick();
    expect(has.download).toHaveBeenCalledOnce();
  });
});

describe("a download that is still on its way when one goes on", () => {
  it("leaves the button of the next video free", async () => {
    let come = (_: Blob) => {};
    has.download.mockReturnValueOnce(new Promise((done) => (come = done)));
    const { button, goTo } = open("a.mp4", "video/mp4", ["b.mp4"]);
    (await button()).onClick();
    expect((await button()).disabled).toBe(true);
    goTo(1);
    const next = await button();
    expect(next.disabled).toBeFalsy();
    next.onClick();
    await button();
    expect(has.save.mock.calls.map(([, name]) => name)).toEqual(["b.mp4"]);
    goTo(0);
    expect((await button()).disabled).toBe(true);
    come(new Blob(["bytes"]));
    expect((await button()).disabled).toBeFalsy();
    expect(has.save).toHaveBeenLastCalledWith(expect.anything(), "a.mp4");
  });

  it("says which one failed", async () => {
    let fail = (_: Error) => {};
    has.download.mockReturnValueOnce(new Promise((_, no) => (fail = no)));
    const { button, goTo, note } = open("a.mp4", "video/mp4", ["b.mp4"]);
    (await button()).onClick();
    goTo(1);
    fail(new Error("It is gone."));
    await button();
    expect(note()).toBe("a.mp4: It is gone.");
  });

  it("says why alone where it still shows", async () => {
    has.download.mockRejectedValue(new Error("It is gone."));
    const { button, note } = open("a.mp4", "video/mp4", ["b.mp4"]);
    (await button()).onClick();
    await button();
    expect(note()).toBe("It is gone.");
  });
});

it("saves a picture that is there without loading it again", async () => {
  has.loaded = { url: "blob:picture" };
  const { button } = open("a.png", "image/png");
  await button();
  (await button()).onClick();
  expect(has.save).toHaveBeenCalledOnce();
  expect(has.download).not.toHaveBeenCalled();
});

describe("a video whose address has run out", () => {
  const play = (paused: boolean, readyState: number) => {
    const { find } = open("a.mp4", "video/mp4");
    const slide = find((each) => nameOf(each) === "Slide")!;
    const video = {
      ...{ pause: vi.fn(), muted: false, currentTime: 90 },
      ...{ paused, readyState, autoplay: true },
    };
    has.film = { url: "https://films/1", retry: async () => true };
    const view = draw(slide.type, slide.props, () => video);
    const fail = () => {
      const { onError } = view.find(({ type }) => type === "video")!.props;
      (onError as (e: object) => void)({ currentTarget: video });
      has.film = { ...has.film, url: "https://films/2" };
      view.now();
    };
    return { ...{ video, fail }, end: view.end };
  };

  it("plays on with a new one, and stops when it is closed", () => {
    const { video, fail, end } = play(false, 2);
    fail();
    expect(video.pause).not.toHaveBeenCalled();
    expect(video.autoplay).toBe(true);
    end();
    expect(video.pause).toHaveBeenCalledOnce();
  });

  it("stays paused where someone had paused it", () => {
    const { video, fail } = play(true, 2);
    fail();
    expect(video.autoplay).toBe(false);
  });

  it("begins with a new one where it hadn't begun", () => {
    const { video, fail } = play(true, 0);
    fail();
    expect(video.pause).not.toHaveBeenCalled();
    expect(video.autoplay).toBe(true);
  });
});

describe("copying a picture", () => {
  const drawn = vi.fn<(picture: object) => void>();
  const write = vi.fn(async ([item]: { png: Promise<Blob> }[]) => {
    await item.png;
  });
  beforeEach(() => {
    drawn.mockReset();
    vi.stubGlobal("navigator", { clipboard: { write } });
    const ClipboardItem = class {
      png: Promise<Blob>;
      constructor(of: Record<string, Promise<Blob>>) {
        this.png = of["image/png"];
      }
    };
    vi.stubGlobal("ClipboardItem", ClipboardItem);
    Object.assign(window, { ClipboardItem });
    Object.assign(document, {
      createElement: () => ({
        getContext: () => ({ drawImage: drawn }),
        toBlob: (done: (png: Blob) => void) => done(new Blob(["png"])),
      }),
    });
    // As in browsers, which take no drawing here.
    vi.stubGlobal("createImageBitmap", async (file: File) => {
      if (file.name.endsWith(".svg")) throw new Error("It can't be decoded");
      return { width: 8, height: 6 };
    });
    vi.stubGlobal(
      "Image",
      class {
        src = "";
        width = 8;
        height = 6;
        async decode() {}
      },
    );
    has.loaded = { url: "blob:picture" };
  });

  it.each([
    ["a.png", "image/png"],
    ["a.svg", "image/svg+xml"],
    // The server hands out what it doesn't know as plain bytes.
    ["a.svg", "application/octet-stream"],
  ])("works for %s as %s", async (name, type) => {
    const { button, note } = open(name, type);
    await button();
    (await button("Copy picture")).onClick();
    await button();
    expect(note()).toBe("Picture copied");
    expect(drawn).toHaveBeenCalledOnce();
    if (name.endsWith(".svg"))
      expect(drawn.mock.calls[0][0]).toMatchObject({
        src: "data:image/svg+xml;charset=utf-8,bytes",
      });
  });
});
