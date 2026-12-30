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

const { MessageFiles } = await import("./MessageFiles.js");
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
