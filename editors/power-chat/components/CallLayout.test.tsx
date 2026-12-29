/** The choice of a layout, in the call and in its settings. */
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/** What the effects gave back, to be called when the menu goes. */
const cleanups = vi.hoisted(() => [] as Array<() => void>);
vi.mock("react", async (real) => {
  const run = (effect: () => (() => void) | undefined) => {
    const cleanup = effect();
    if (cleanup) cleanups.push(cleanup);
  };
  return {
    ...(await real<object>()),
    useSyncExternalStore: (_watch: unknown, now: () => unknown) => now(),
    // Nothing is laid out here, so they run right away.
    useEffect: run,
    useLayoutEffect: run,
  };
});
vi.mock("../lib/back.js", () => ({
  useBack: () => undefined,
  useBackInHand: () => undefined,
}));
const body = {};
const page = Object.assign(new EventTarget(), {
  body,
  activeElement: body as unknown,
});
vi.stubGlobal("document", page);

const { LayoutChoice, LayoutMenu } = await import("./CallLayout.js");
const { voiceOptions } = await import("../lib/voice-options.js");

beforeEach(() => {
  voiceOptions.set({ layout: "auto", tiles: 9, hideEmpty: false });
});

describe("the choice", () => {
  const drawn = () => renderToStaticMarkup(<LayoutChoice />);

  it("names the four, says which one is on, and has one stop for Tab", () => {
    voiceOptions.set({ layout: "sidebar" });
    const radios = drawn().match(/<button[^>]*role="radio"[^>]*>/g) ?? [];
    expect(radios.map((r) => /aria-label="([^"]*)"/.exec(r)?.[1])).toEqual([
      "Auto",
      "Tiled",
      "Spotlight",
      "Sidebar",
    ]);
    const chosen = radios.filter((r) => r.includes(`aria-checked="true"`));
    expect(chosen).toEqual(radios.filter((r) => r.includes(`tabindex="0"`)));
    expect(chosen).toEqual([radios[3]]);
  });

  it("lets one set the tiles only where they count", () => {
    expect(drawn()).toContain("Tiles at most · 9");
    expect(drawn()).not.toMatch(/<input[^>]*disabled/);
    voiceOptions.set({ layout: "spotlight" });
    expect(drawn()).toMatch(/<input[^>]*disabled/);
  });

  it("shows whether people without video are hidden", () => {
    const isOn = /role="switch" aria-checked="true"/;
    expect(drawn()).not.toMatch(isOn);
    voiceOptions.set({ hideEmpty: true });
    expect(drawn()).toMatch(isOn);
    expect(drawn()).toContain("Hide people without video");
  });
});

describe("the menu in the call", () => {
  const open = () => {
    cleanups.length = 0;
    const onClose = vi.fn();
    const opener = { focus: vi.fn() };
    /** What is pressed is part of the button. */
    const at = { isButton: false };
    const button = {
      querySelector: () => opener,
      contains: () => at.isButton,
    } as unknown as HTMLElement;
    renderToStaticMarkup(
      <LayoutMenu
        button={{ current: button }}
        onChoose={() => undefined}
        onClose={onClose}
      />,
    );
    return { onClose, opener, at };
  };
  const press = (key: string) =>
    page.dispatchEvent(Object.assign(new Event("keydown"), { key }));

  it("closes with Escape and gives the focus back to its button", () => {
    const { onClose, opener } = open();
    press("a");
    expect(onClose).not.toHaveBeenCalled();
    press("Escape");
    expect(onClose).toHaveBeenCalledOnce();
    for (const cleanup of cleanups) cleanup();
    expect(opener.focus).toHaveBeenCalled();
    // Then it listens no more.
    press("Escape");
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("closes with a press outside, and leaves its button to close it itself", () => {
    const { onClose, at } = open();
    at.isButton = true;
    page.dispatchEvent(new Event("pointerdown"));
    expect(onClose).not.toHaveBeenCalled();
    at.isButton = false;
    page.dispatchEvent(new Event("pointerdown"));
    expect(onClose).toHaveBeenCalledOnce();
    for (const cleanup of cleanups) cleanup();
  });
});
