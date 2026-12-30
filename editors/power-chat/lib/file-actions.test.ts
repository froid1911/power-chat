import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { copyText } from "./file-actions.js";

let copied: string;

beforeEach(() => {
  copied = "";
  // Without workers, the page reads the file itself.
  vi.stubGlobal("Worker", undefined);
  vi.stubGlobal(
    "ClipboardItem",
    class {
      constructor(readonly types: Record<string, Promise<Blob>>) {}
    },
  );
  vi.stubGlobal("navigator", {
    clipboard: {
      write: async ([item]: Array<{
        types: Record<string, Promise<Blob>>;
      }>) => {
        copied = await (await item.types["text/plain"]).text();
      },
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

it("copies a text with its longest lines whole", async () => {
  const code = `const a = "${"x".repeat(20_000)}";\nlet b;`;
  expect(await copyText("one.min.js", new Blob([code]))).toBe("Copied");
  expect(copied).toBe(code);
  const json = JSON.stringify({ names: Array(2_000).fill("someone") });
  expect(await copyText("a.json", new Blob([json]))).toBe("Copied");
  expect(copied).toBe(json);
});

it("says when it copied only the beginning", async () => {
  const code = "x".repeat(500_000);
  expect(await copyText("one.min.js", new Blob([code]))).toBe(
    "Copied the beginning",
  );
  expect(copied).toBe(code.slice(0, 400_000));
});
