/** The picture of a link, beside many large files. */
import { beforeEach, expect, it, vi } from "vitest";
import type { ChatMessage } from "../lib/api.js";
import { draw, type Drawn, nameOf } from "../lib/test-draw.js";

const preview = {
  ...{ link: "https://example.com/a", site: "Example", author: null },
  ...{ title: "A page", text: null, at: null, player: null, message: null },
  picture: { path: "/pictures/1", width: 100, height: 100, large: false },
};
const shown = [preview];
const chat = vi.hoisted(() => ({
  api: { fetchPicture: () => Promise.resolve(new Blob(["picture"])) },
  me: { id: "me" },
  previews: {} as object,
  near: true,
}));
chat.previews = {
  subscribe: () => () => undefined,
  show: () => undefined,
  hold: () => undefined,
  of: () => shown,
  noteOf: () => null,
  closable: () => false,
};
vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("../lib/test-draw.js")).hooks,
}));
vi.mock("../lib/chat.js", () => ({ useChat: () => chat }));
vi.mock("../lib/profiles.js", () => ({
  useNames: () => (_id: string, name: string) => name,
}));
vi.mock("./MessageFiles.js", () => ({
  useNear: () => [() => undefined, chat.near],
}));

const { LinkPreviews } = await import("./LinkPreviews.js");
const { fileUrl, holdFile } = await import("../lib/files.js");

const revoked = vi.fn();
beforeEach(() => {
  let count = 0;
  vi.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:${++count}`);
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(revoked);
});
const settled = () => new Promise((done) => setTimeout(done, 0));

it("keeps its address while it is near, and asks anew after that", async () => {
  // More than is kept of what nobody looks at.
  const large = { size: 97 * 1024 * 1024 } as Blob;
  const letGo = holdFile("large");
  await fileUrl("large", () => Promise.resolve(large));

  const message = { id: "m1", authorId: "ann", content: preview.link };
  const inside = (of: ReturnType<typeof draw>, name: string) => {
    const { type, props } = of.find((each) => nameOf(each) === name) as Drawn;
    return draw(type, props);
  };
  const all = draw(LinkPreviews, {
    message: message as ChatMessage,
    is24h: true,
  });
  const page = inside(inside(all, "Preview"), "Page");
  const picture = inside(page, "LinkPicture");
  await settled();
  const shownUrl = () => picture.find(({ type }) => type === "img")?.props.src;
  const url = shownUrl();
  expect(url).toMatch(/^blob:/);
  expect(revoked).not.toHaveBeenCalled();

  chat.near = false;
  picture.now();
  await settled();
  expect(revoked).toHaveBeenCalledExactlyOnceWith(url);
  expect(shownUrl()).toBeUndefined();

  chat.near = true;
  picture.now();
  await settled();
  expect(shownUrl()).toMatch(/^blob:/);
  expect(shownUrl()).not.toBe(url);
  picture.end();
  letGo();
});
