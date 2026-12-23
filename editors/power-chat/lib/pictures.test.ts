import { expect, it, vi } from "vitest";
import { createPictures } from "./pictures.js";

it("loads a picture once, and has it at once from then on", async () => {
  const pictures = createPictures(() => "blob:1");
  const load = vi.fn(() => Promise.resolve(new Blob()));
  expect(pictures.ready("a")).toBeNull();
  await Promise.all([pictures.get("a", load), pictures.get("a", load)]);
  expect(load).toHaveBeenCalledTimes(1);
  expect(pictures.ready("a")).toBe("blob:1");
});

it("leaves a broken picture alone for a while, then tries again", async () => {
  let time = 0;
  const pictures = createPictures(
    () => "blob:1",
    () => time,
  );
  const load = vi.fn(() => Promise.reject(new Error("404")));
  expect(await pictures.get("a", load)).toBeNull();
  expect(await pictures.get("a", load)).toBeNull();
  expect(load).toHaveBeenCalledTimes(1);
  time = 61_000;
  load.mockResolvedValueOnce(new Blob() as never);
  expect(await pictures.get("a", load)).toBe("blob:1");
});
