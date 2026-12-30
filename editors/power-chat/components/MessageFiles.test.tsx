/** Pictures and videos in a message, while they load and when they can't. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Attachment, ChatMessage } from "../lib/api.js";
import { draw, nameOf } from "../lib/test-draw.js";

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
    seedFileUrl(file.ref, "blob:own", file.sizeBytes);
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
    expect(card.props.children).toBe("The file couldn't be loaded.");
    api.fetchFile.mockResolvedValue(new Blob(["x"]));
    await press();
    expect(player.now().map(nameOf)).toEqual(["audio"]);
    expect(api.fetchFile).toHaveBeenCalledTimes(2);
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
