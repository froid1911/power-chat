/** Pictures and videos in a message, while they load and when they can't. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Attachment, ChatMessage } from "../lib/api.js";
import { draw, nameOf } from "../lib/test-draw.js";
import { ENDLESS, FRAME, gifUrl } from "../lib/test-gif.js";

const api = vi.hoisted(() => ({
  fetchFile: vi.fn<(path: string, message: string) => Promise<Blob>>(),
  fileUrl: (_path: string, message: string, id: string) => `${message}/${id}`,
}));
const videoFrame = vi.hoisted(() => vi.fn());
vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("../lib/test-draw.js")).hooks,
}));
vi.mock("../lib/chat.js", () => ({
  useChat: () => ({ api, features: { filesPath: "/files" } }),
}));
vi.mock("../lib/video-frame.js", () => ({ videoFrame }));
vi.stubGlobal("window", { addEventListener: () => undefined });
/** What is watched, and whether it is near. As in a browser, one that is gone isn't. */
const watched = new Set<{ el: object; tell: (near: boolean) => void }>();
vi.stubGlobal(
  "IntersectionObserver",
  class {
    own = { el: {}, tell: (_near: boolean) => {} };
    constructor(tell: (entries: { isIntersecting: boolean }[]) => void) {
      this.own.tell = (isIntersecting) => tell([{ isIntersecting }]);
    }
    observe(el: object) {
      this.own.el = el;
      watched.add(this.own);
    }
    disconnect() {
      watched.delete(this.own);
    }
  },
);

const { GifEmbed, MessageFiles, useFile } = await import("./MessageFiles.js");
const { hasFile, seedFileUrl } = await import("../lib/files.js");

let count = 0;
const fileOf = (fileName: string, mimeType: string): Attachment => ({
  ...{ id: fileName, ref: `ref-${++count}`, fileName, mimeType },
  ...{ sizeBytes: 2_000, width: 800, height: 600 },
});
const messageOf = (file: Attachment, more: Partial<ChatMessage> = {}) =>
  ({ id: `m${count}`, attachments: [file], ...more }) as ChatMessage;

/** The one file of a message, near the screen or far away. */
function show(message: ChatMessage) {
  let node: object;
  const all = draw(MessageFiles, { message });
  const { type, props } = all.find((each) =>
    ["Picture", "Video"].includes(nameOf(each)),
  )!;
  const view = draw(type, props, () => {
    node = { closest: () => null };
    return node;
  });
  return {
    ...view,
    /** The browser looks again, then all that was asked for has come. */
    pass: async (near = true) => {
      for (let i = 0; i < 4; i++) {
        const inPage = view.now().some(({ props }) => props.ref);
        for (const { el, tell } of [...watched])
          tell(near && inPage && el === node);
        await new Promise((done) => setTimeout(done, 0));
      }
      return view.now().map(nameOf);
    },
  };
}

beforeEach(() => {
  watched.clear();
  api.fetchFile.mockReset().mockRejectedValue(new Error("Failed to fetch"));
  videoFrame.mockReset();
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:picture");
});

describe("a picture whose file can't be loaded", () => {
  it("stays a card with its download, however long one looks at it", async () => {
    const picture = show(messageOf(fileOf("a.png", "image/png")));
    expect(await picture.pass()).toContain("OtherFile");
    expect(await picture.pass()).toContain("OtherFile");
    expect(api.fetchFile).toHaveBeenCalledOnce();
  });

  it("is tried again when it comes back from far away", async () => {
    const picture = show(messageOf(fileOf("a.png", "image/png")));
    await picture.pass();
    expect(await picture.pass(false)).toEqual(["button", "span"]);
    api.fetchFile.mockResolvedValue(new Blob(["x"]));
    expect(await picture.pass()).toContain("img");
  });
});

it("says why a drawing isn't shown that is too much for a tab", async () => {
  const uses = (id: number) => `<use href="#g${id}"/>`.repeat(10);
  const groups = Array.from(
    { length: 8 },
    (_, i) => `<g id="g${i + 1}">${uses(i)}</g>`,
  );
  api.fetchFile.mockResolvedValue(
    new Blob([`<svg><path id="g0"/>${groups.join("")}</svg>`]),
  );
  const file = fileOf("a.svg", "image/svg+xml");
  const message = messageOf(file);
  const Shown = () => <p>{useFile(message, file, true).error}</p>;
  const view = draw(Shown, {});
  await vi.waitFor(
    () =>
      expect(view.now()[0].props.children).toBe(
        "There is too much in this drawing to show it here. Download it instead.",
      ),
    { timeout: 20_000 },
  );
});

describe("a file whose message is on its way", () => {
  it("is asked for once the server has it: a picture", async () => {
    const message = messageOf(fileOf("a.png", "image/png"), { pending: true });
    const picture = show(message);
    expect(await picture.pass()).toEqual(["button", "span"]);
    expect(api.fetchFile).not.toHaveBeenCalled();
    api.fetchFile.mockResolvedValue(new Blob(["x"]));
    picture.change({ message: { ...message, pending: false } });
    expect(await picture.pass()).toContain("img");
  });

  it("shows at once from the sender's own copy", async () => {
    const file = fileOf("a.png", "image/png");
    seedFileUrl(file.ref, "blob:own");
    expect(hasFile(file.ref)).toBe(true);
    const picture = show(messageOf(file, { pending: true }));
    expect(await picture.pass()).toContain("img");
  });

  it("is asked for once the server has it: the still of a video", async () => {
    const message = messageOf(fileOf("a.mp4", "video/mp4"), { pending: true });
    const video = show(message);
    videoFrame.mockRejectedValue(new Error("404"));
    await video.pass();
    videoFrame.mockResolvedValue({ url: "data:still", seconds: 5 });
    video.change({ message: { ...message, pending: false } });
    await video.pass();
    const still = video.find(({ props }) => props.src === "data:still");
    expect(still).toBeDefined();
  });
});

describe("a sound whose file couldn't be loaded", () => {
  it("is loaded again when it is pressed again", async () => {
    const message = messageOf(fileOf("a.mp3", "audio/mpeg"));
    const { type, props } = draw(MessageFiles, { message }).find(
      (each) => nameOf(each) === "Player",
    )!;
    const player = draw(type, props);
    const press = async () => {
      const card = player.find((each) => nameOf(each) === "PlayCard")!;
      (card.props.onPlay as () => void)();
      await new Promise((done) => setTimeout(done, 0));
    };
    await press();
    const card = player.find((each) => nameOf(each) === "PlayCard")!;
    expect(card.props.children).toBe(
      "We couldn't load this file. Check your connection and try again.",
    );
    api.fetchFile.mockResolvedValue(new Blob(["x"]));
    await press();
    expect(player.now().map(nameOf)).toEqual(["audio"]);
    expect(api.fetchFile).toHaveBeenCalledTimes(2);
  });
});

describe("an uploaded GIF", () => {
  const MOVING = gifUrl(ENDLESS, FRAME, FRAME);
  let context: { drawImage: ReturnType<typeof vi.fn> } | null;
  beforeEach(() => {
    context = { drawImage: vi.fn() };
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    vi.stubGlobal("devicePixelRatio", 3);
    vi.stubGlobal("getComputedStyle", () => ({ objectFit: "cover" }));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.stubGlobal("matchMedia", undefined);
  });

  /** One in a message, once its file is here. */
  async function pictureOf(url: string) {
    const file = fileOf("cat.gif", "image/gif");
    seedFileUrl(file.ref, url);
    const picture = show(messageOf(file));
    await picture.pass();
    return picture;
  }

  /** The same on the screen, `width` by `height` large there. */
  async function play(url: string, width = 222, height = 180) {
    const picture = await pictureOf(url);
    const { type, props } = picture.find((each) => nameOf(each) === "Gif")!;
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const canvas = { width: 0, height: 0, getContext: () => context };
    const toOwn = vi.fn();
    const image = {
      ...{ complete: true, naturalWidth: 4000, naturalHeight: 3000 },
      ...{ addEventListener: () => {}, removeEventListener: () => {} },
      getBoundingClientRect: () => ({ width, height }),
      parentElement: { querySelector: () => ({ focus: toOwn }) },
    };
    const gif = draw(type, props, (each) =>
      nameOf(each) === "canvas" ? canvas : image,
    );
    const see = (near: boolean) => {
      for (const { el, tell } of [...watched])
        if (el === canvas || el === image) tell(near);
    };
    see(true);
    return {
      ...{ canvas, see, toOwn },
      names: () => gif.now().map(nameOf),
      button: () => gif.find((each) => nameOf(each) === "button")!,
      /** Its time to play is over, and its file has been read. */
      wait: async () => {
        vi.advanceTimersByTime(10_000);
        for (let i = 0; i < 100; i++)
          await new Promise((done) => setImmediate(done));
      },
    };
  }

  it("rests on a phone, until its play button or scrolling back plays it", async () => {
    const gif = await play(MOVING);
    expect(gif.names()).not.toContain("canvas");
    await gif.wait();
    expect(gif.names()).toContain("canvas");
    expect(gif.button().props["aria-label"]).toBe("Play cat.gif");
    (gif.button().props.onClick as () => void)();
    expect(gif.names()).not.toContain("canvas");
    // The button is gone: a keyboard goes on from the picture.
    expect(gif.toOwn).toHaveBeenCalledOnce();
    gif.see(true);
    await gif.wait();
    expect(gif.names()).toContain("canvas");
    gif.see(false);
    gif.see(true);
    expect(gif.names()).not.toContain("canvas");
  });

  it("is drawn as large as it shows, however large it is", async () => {
    const gif = await play(MOVING);
    await gif.wait();
    expect(gif.canvas).toMatchObject({ width: 666, height: 540 });
    // It fills its tile, and what is too wide is cut off at both sides.
    const [, ...place] = context!.drawImage.mock.calls[0];
    expect(place).toEqual([-27, 0, 720, 540]);
  });

  it("opens large with a tap beside the play button", async () => {
    const picture = await pictureOf(MOVING);
    const [box, opener, gif] = picture.now();
    expect([box, opener, gif].map(nameOf)).toEqual(["div", "button", "Gif"]);
    expect(opener.props["aria-label"]).toBe("Open cat.gif");
    // Not in the button: a button in a button can't be reached.
    expect(opener.props.children).toBeFalsy();
  });

  it("goes on where it has one picture only", async () => {
    const gif = await play(gifUrl(ENDLESS, FRAME));
    await gif.wait();
    expect(gif.names()).not.toContain("canvas");
  });

  it("goes on where a play button would cover it", async () => {
    const gif = await play(MOVING, 64, 64);
    await gif.wait();
    expect(gif.names()).not.toContain("canvas");
  });

  it("goes on where the browser can't draw it", async () => {
    context = null;
    const gif = await play(MOVING);
    await gif.wait();
    expect(gif.names()).not.toContain("canvas");
  });

  it("is as ever on a computer", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    const picture = await pictureOf(MOVING);
    expect(picture.now().map(nameOf)).toEqual(["button", "img"]);
  });
});

it("begins anew for another GIF, and only then", () => {
  // What React keeps the state of an element by.
  const gif = draw(GifEmbed, { url: "https://media.giphy.com/a.gif" });
  const [{ key }] = gif.now();
  expect(gif.change({ url: "https://media.giphy.com/a.gif" })[0].key).toBe(key);
  expect(gif.change({ url: "https://media.giphy.com/b.gif" })[0].key).not.toBe(
    key,
  );
});
