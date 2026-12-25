import { expect, it, vi } from "vitest";
import { keepBytes } from "./file-bytes.js";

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
  ).rejects.toThrow("Look at your connection.");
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
