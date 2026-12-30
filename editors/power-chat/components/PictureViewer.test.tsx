/** What the viewer loads, and what its buttons do with it. */
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Attachment, ChatMessage } from "../lib/api.js";
import { draw, nameOf } from "../lib/test-draw.js";

const has = vi.hoisted(() => ({
  touch: false,
  loaded: {} as { url?: string; error?: string },
  asked: [] as boolean[],
  download: vi.fn(),
  save: vi.fn(),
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
vi.mock("./MessageFiles.js", () => ({
  useFile: (_message: unknown, _file: unknown, load: boolean) => {
    has.asked.push(load);
    return load ? has.loaded : {};
  },
  useVideo: () => ({}),
  useDownload: () => ({ busy: false, error: null, download: has.download }),
  RiskyDownload: () => null,
}));
vi.stubGlobal("window", { innerWidth: 1280, innerHeight: 800 });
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

const open = (fileName: string, mimeType: string) => {
  const file: Attachment = {
    ...{ id: "f", ref: "r", fileName, mimeType },
    ...{ sizeBytes: 2_000, width: 800, height: 600 },
  };
  const message = {
    ...{ id: "m", authorId: "a", authorName: "Ann", content: "" },
    ...{ createdAt: "2026-12-26T10:00:00.000Z", attachments: [file] },
  } as unknown as ChatMessage;
  const view = draw(
    PictureViewer,
    {
      ...{ pictures: [{ message, file }], at: 0, from: element, is24h: true },
      ...{ who: {}, onMove: vi.fn(), onClose: vi.fn(), onReply: null },
    },
    () => element,
  );
  /** The button, once what was asked for has come. */
  const button = async () => {
    await new Promise((done) => setTimeout(done, 0));
    await new Promise((done) => setTimeout(done, 0));
    const { type, props } = view.find(
      (each) => nameOf(each) === "PictureTools",
    )!;
    const tools = (type as (props: object) => ReactNode)(props);
    return draw(() => tools, {}).find(
      (each) => each.props.label === "Download",
    )!.props as { disabled: boolean; onClick: () => void };
  };
  return { button };
};

beforeEach(() => {
  Object.assign(has, { touch: false, loaded: {}, asked: [] });
  has.download.mockReset();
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

it("saves a picture that is there without loading it again", async () => {
  has.loaded = { url: "blob:picture" };
  const { button } = open("a.png", "image/png");
  await button();
  (await button()).onClick();
  expect(has.save).toHaveBeenCalledOnce();
  expect(has.download).not.toHaveBeenCalled();
});
