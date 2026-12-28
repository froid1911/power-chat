import { describe, expect, it } from "vitest";
import type { ChatMessage } from "./api.js";
import { keyOf, picturesAround, picturesOf } from "./viewed.js";

const file = (id: string, mimeType = "image/png") => ({
  id,
  ref: `attachment://${id}`,
  fileName: `${id}.png`,
  mimeType,
  sizeBytes: 10,
  width: 4,
  height: 3,
});
const message = (id: string, files: string[], deleted = false) =>
  ({
    id,
    createdAt: `2026-12-25T10:00:${id.padStart(2, "0")}.000Z`,
    deleted,
    attachments: files.map((name) => file(name)),
  }) as unknown as ChatMessage;

describe("the pictures around an opened one", () => {
  const loaded = [
    message("3", ["a", "b"]),
    message("4", []),
    message("5", ["c"]),
  ];
  const [a, b, c] = picturesOf(loaded);

  it("are the loaded ones, in the order of their messages", () => {
    expect(picturesOf(loaded).map(keyOf)).toEqual(["3/a", "3/b", "5/c"]);
    expect(picturesAround(loaded, b)).toEqual({ pictures: [a, b, c], at: 1 });
  });

  it("are none once its message is deleted, or has lost the file", () => {
    const deleted = [message("3", ["a", "b"], true), loaded[2]];
    expect(picturesAround(deleted, b)).toBeNull();
    expect(picturesAround([message("3", ["a"]), loaded[2]], b)).toBeNull();
  });

  it("keep one whose message the chat has let go of, where it belongs", () => {
    const later = [loaded[1], loaded[2]];
    expect(picturesAround(later, b)).toEqual({ pictures: [b, c], at: 0 });
    const earlier = [loaded[0], loaded[1]];
    expect(picturesAround(earlier, c)).toEqual({ pictures: [a, b, c], at: 2 });
    expect(picturesAround([], a)).toEqual({ pictures: [a], at: 0 });
  });
});

it("keeps videos, drawings and phone photos in attachment order, even with misleading types", () => {
  const mixed = message("1", []);
  mixed.attachments = [
    "a.png",
    "b.mp4",
    "c.HEIC",
    "d.svg",
    "e.heif",
    "f.mp3",
  ].map((id) => ({ ...file(id, ""), fileName: id }));
  mixed.attachments[0].mimeType = "text/plain";
  mixed.attachments.push({
    ...file("voice", "audio/webm"),
    fileName: "voice.webm",
  });
  expect(picturesOf([mixed]).map(keyOf)).toEqual([
    "1/a.png",
    "1/b.mp4",
    "1/c.HEIC",
    "1/d.svg",
    "1/e.heif",
  ]);
});
