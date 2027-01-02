import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { paintPage } from "./page-color.js";

const root = { style: { backgroundColor: "" } };
const meta = { content: "" };
/** Connect paints the page in the color of its theme. */
const connectPaints = (color: string) => {
  root.style.backgroundColor = color;
  meta.content = color;
};
let themeChanged: Array<() => void>;

beforeEach(() => {
  themeChanged = [];
  vi.stubGlobal("document", {
    documentElement: root,
    head: { querySelector: () => meta },
  });
  vi.stubGlobal(
    "MutationObserver",
    class {
      constructor(private changed: () => void) {}
      observe() {
        themeChanged.push(this.changed);
      }
      disconnect() {
        themeChanged = themeChanged.filter((one) => one !== this.changed);
      }
    },
  );
  connectPaints("white");
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const shown = () => {
  expect(meta.content).toBe(root.style.backgroundColor);
  return meta.content;
};

it("gives each its color back, also after a phone was turned twice", () => {
  let endChat = paintPage("purple", true);
  let endPicture = paintPage("black");
  expect(shown()).toBe("black");
  // On its side neither paints. Turned back, the picture is the first to.
  endPicture();
  endChat();
  expect(shown()).toBe("white");
  endPicture = paintPage("black");
  endChat = paintPage("purple", true);
  expect(shown()).toBe("black");
  endPicture();
  expect(shown()).toBe("purple");
  endChat();
  expect(shown()).toBe("white");
});

it("keeps the picture's color where the chat ends first", () => {
  const endChat = paintPage("purple", true);
  const endPicture = paintPage("black");
  endChat();
  expect(shown()).toBe("black");
  endPicture();
  expect(shown()).toBe("white");
});

it("gives back the color of a theme that was changed meanwhile", () => {
  const endChat = paintPage("purple", true);
  const endPicture = paintPage("black");
  connectPaints("grey");
  for (const changed of themeChanged) changed();
  expect(shown()).toBe("black");
  endPicture();
  expect(shown()).toBe("purple");
  endChat();
  expect(shown()).toBe("grey");
});

it("lays Connect's color under an iPhone's clock for a moment as the chat goes", () => {
  vi.useFakeTimers();
  const strips: Array<{ style: { backgroundColor: string } }> = [];
  let isPhone = false;
  vi.stubGlobal("CSS", { supports: () => isPhone });
  vi.stubGlobal("requestAnimationFrame", (then: () => void) => then());
  const made = document as unknown as Record<string, unknown>;
  made.createElement = () => {
    const strip = {
      style: { cssText: "", backgroundColor: "" },
      remove: () => strips.splice(strips.indexOf(strip), 1),
    };
    return strip;
  };
  made.body = {
    append: (strip: (typeof strips)[number]) => strips.push(strip),
  };
  try {
    paintPage("purple")();
    expect(strips).toEqual([]);
    isPhone = true;
    paintPage("purple")();
    expect(strips.map((strip) => strip.style.backgroundColor)).toEqual([
      "white",
    ]);
    vi.runAllTimers();
    expect(strips).toEqual([]);
  } finally {
    vi.useRealTimers();
  }
});
