import { expect, it, vi } from "vitest";
import { editorConfig } from "../config.js";
import { filesOver, TAKES_FILES } from "./file-drag.js";

const elsewhere = { closest: () => null };
const inField = {
  closest: (what: string) => (what === `[${TAKES_FILES}]` ? {} : null),
};
const drag = (
  type: string,
  target: object = elsewhere,
  more: { types?: string[]; relatedTarget?: object | null } = {},
) => ({
  type,
  target: target as EventTarget,
  relatedTarget: (more.relatedTarget ?? null) as EventTarget | null,
  dataTransfer: {
    types: more.types ?? ["Files"],
    dropEffect: "copy" as DataTransfer["dropEffect"],
  },
  preventDefault: vi.fn(),
});

it("leaves Connect's own drop zone off: only the message field takes files", () => {
  expect(editorConfig.isDragAndDropEnabled).toBe(false);
});

it("says that files are over the window, and when they are gone", () => {
  expect(filesOver(drag("dragenter"))).toBe(true);
  expect(filesOver(drag("dragover"))).toBe(true);
  // From one element to the next says nothing.
  expect(
    filesOver(drag("dragleave", elsewhere, { relatedTarget: {} })),
  ).toBeNull();
  expect(filesOver(drag("dragleave"))).toBe(false);
  expect(filesOver(drag("drop"))).toBe(false);
});

it("doesn't let the browser open a file that misses the field", () => {
  const missed = drag("drop");
  filesOver(missed);
  expect(missed.preventDefault).toHaveBeenCalled();
  // A drop only comes where "over" was taken, and the pointer says no there.
  const over = drag("dragover");
  filesOver(over);
  expect(over.preventDefault).toHaveBeenCalled();
  expect(over.dataTransfer.dropEffect).toBe("none");
});

it("leaves the field and everything that isn't a file alone", () => {
  const taken = drag("dragover", inField);
  expect(filesOver(taken)).toBe(true);
  expect(taken.preventDefault).not.toHaveBeenCalled();
  expect(taken.dataTransfer.dropEffect).toBe("copy");

  const text = drag("dragover", elsewhere, { types: ["text/plain"] });
  expect(filesOver(text)).toBeNull();
  expect(text.preventDefault).not.toHaveBeenCalled();
});
