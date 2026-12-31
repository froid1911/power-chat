import { expect, it, vi } from "vitest";
import type { Attachment, ChatMessage } from "./api.js";
import { draw } from "./test-draw.js";

const chat = vi.hoisted(() => ({
  api: { fetchFile: vi.fn(() => Promise.resolve(new Blob(["x"]))) },
  features: null as { filesPath: string | null } | null,
}));
vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("./test-draw.js")).hooks,
}));
vi.mock("./chat.js", () => ({ useChat: () => ({ ...chat }) }));
const { keepBytes, useBytes } = await import("./file-bytes.js");

const MB = 1024 * 1024;
const file = (ref: string, sizeBytes = 10) => ({ ref, sizeBytes });
const load = () => vi.fn(() => Promise.resolve(new Blob(["x"])));

it("loads a file once, whoever asks", async () => {
  const first = load();
  const both = [keepBytes(file("a"), first), keepBytes(file("a"), first)];
  expect(await both[0]).toBe(await both[1]);
  await keepBytes(file("a"), first);
  expect(first).toHaveBeenCalledTimes(1);
});

it("tries again after a failure", async () => {
  await expect(
    keepBytes(file("b"), () => Promise.reject(new Error("offline"))),
  ).rejects.toThrow("offline");
  const second = load();
  await keepBytes(file("b"), second);
  expect(second).toHaveBeenCalledTimes(1);
});

it("says it in words when no answer comes", async () => {
  // What fetch rejects with, in the words of each browser.
  await expect(
    keepBytes(file("g"), () => Promise.reject(new TypeError("Load failed"))),
  ).rejects.toThrow("Check your connection and try again.");
});

it("lets go of what nobody looked at for long, once it is too much", async () => {
  for (const ref of ["c", "d", "e"])
    await keepBytes(file(ref, 20 * MB), load());
  const again = load();
  await keepBytes(file("e", 20 * MB), again);
  await keepBytes(file("d", 20 * MB), again);
  expect(again).not.toHaveBeenCalled();
  await keepBytes(file("c", 20 * MB), again);
  expect(again).toHaveBeenCalledTimes(1);
  // One that is too large by itself is there for whoever asked for it.
  await keepBytes(file("f", 60 * MB), again);
  await keepBytes(file("f", 60 * MB), again);
  expect(again).toHaveBeenCalledTimes(2);
});

it("waits until the server has said whether it has files", async () => {
  const ask = (ref: string) => {
    chat.features = null;
    let bytesOf!: ReturnType<typeof useBytes>;
    const view = draw(() => {
      bytesOf = useBytes();
      return null;
    }, {});
    const said = vi.fn();
    const file = { id: ref, ref, sizeBytes: 1 } as Attachment;
    void bytesOf({ id: "m" } as ChatMessage, file).then(
      () => said("there"),
      (e: Error) => said(e.message),
    );
    return { said, view, bytesOf };
  };
  const rest = () => new Promise((done) => setTimeout(done));
  const [some, none] = [ask("early"), ask("never")];
  await rest();
  expect(some.said).not.toHaveBeenCalled();
  chat.features = { filesPath: "/files" };
  some.view.now();
  await rest();
  expect(some.said).toHaveBeenCalledWith("there");
  expect(chat.api.fetchFile).toHaveBeenCalledWith("/files", "m", "early");
  // Whoever kept the first one may ask it again, as "Try again" does.
  const again = { id: "again", ref: "again", sizeBytes: 1 } as Attachment;
  await some.bytesOf({ id: "m" } as ChatMessage, again);
  expect(chat.api.fetchFile).toHaveBeenLastCalledWith("/files", "m", "again");
  chat.features = { filesPath: null };
  none.view.now();
  await rest();
  expect(none.said).toHaveBeenCalledWith("Files aren't available here yet.");
});
