// Nothing is laid out here, so this holds what keeps the app in its place: once,
// choosing what a bot may change pushed all of it off the screen.
import { renderToString } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { Shell } from "./Shell.js";
import { Modal } from "./ui.js";

// A dialog closes on "back".
vi.mock("../lib/back.js", () => ({ useBack: () => undefined }));
// It remembers what had the focus.
vi.stubGlobal("document", { activeElement: null });

const classesOf = (html: string, tag: RegExp) =>
  /class="([^"]*)"/.exec(tag.exec(html)?.[0] ?? "")?.[1].split(" ");

it("keeps what is hidden in a dialog inside of what scrolls there", () => {
  const html = renderToString(<Modal title="Settings">Bots</Modal>);
  const classes = classesOf(html, /<div[^>]*role="dialog"[^>]*>/);
  expect(classes).toContain("overflow-y-auto");
  expect(classes).toContain("relative");
});

it("never scrolls as a whole", () => {
  const html = renderToString(<Shell>Chat</Shell>);
  expect(classesOf(html, /<div[^>]*>/)).toContain(
    "supports-[overflow:clip]:overflow-clip",
  );
});
