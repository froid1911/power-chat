/** What a phone's keyboard does to the page of the chat, and to a menu. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { makeRoom, showCaret, watchPage } from "./keyboard.js";

const CONNECTS = "width=device-width, initial-scale=1";
const meta = { content: CONNECTS };
const page = Object.assign(new EventTarget(), {
  head: { querySelector: (): typeof meta | null => meta },
});
const view = Object.assign(new EventTarget(), {
  innerWidth: 411,
  innerHeight: 578,
});
const UPRIGHT = { width: 411, height: 914 };
const ON_ITS_SIDE = { width: 914, height: 411 };
const orientation = Object.assign(new EventTarget(), { type: "" });
let phone = true;

beforeEach(() => {
  phone = true;
  orientation.type = "portrait-primary";
  vi.stubGlobal("screen", { ...UPRIGHT, orientation });
  meta.content = CONNECTS;
  Object.assign(view, { innerWidth: 411, innerHeight: 578 });
  vi.useFakeTimers();
  vi.stubGlobal("document", page);
  vi.stubGlobal("window", view);
  vi.stubGlobal("matchMedia", () => ({ matches: phone }));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("makes the page shorter for the keyboard, and only while the chat is open", () => {
  const leave = makeRoom();
  expect(meta.content).toBe(`${CONNECTS}, interactive-widget=resizes-content`);
  leave();
  expect(meta.content).toBe(CONNECTS);
});

it("leaves a line alone that says it already, or that came meanwhile", () => {
  const own = `${CONNECTS}, interactive-widget=overlays-content`;
  meta.content = own;
  makeRoom()();
  expect(meta.content).toBe(own);
  meta.content = CONNECTS;
  const leave = makeRoom();
  meta.content = "width=500";
  leave();
  expect(meta.content).toBe("width=500");
});

const ASKED = `${CONNECTS}, interactive-widget=resizes-content`;

it("asks for room only while the phone is held upright, and at once", () => {
  const turn = (type: string) => {
    orientation.type = type;
    orientation.dispatchEvent(new Event("change"));
  };
  orientation.type = "landscape-primary";
  const leave = makeRoom();
  expect(meta.content).toBe(CONNECTS);
  turn("portrait-secondary");
  expect(meta.content).toBe(ASKED);
  // The keyboard leaves less height than width: the phone wasn't turned.
  resize(411, 330);
  expect(meta.content).toBe(ASKED);
  turn("landscape-secondary");
  expect(meta.content).toBe(CONNECTS);
  turn("portrait-primary");
  leave();
  expect(meta.content).toBe(CONNECTS);
  turn("portrait-primary");
  expect(meta.content).toBe(CONNECTS);
});

it("goes by the size of the screen where nothing says how it is held", () => {
  vi.stubGlobal("screen", UPRIGHT);
  const leave = makeRoom();
  resize(411, 330);
  expect(meta.content).toBe(ASKED);
  vi.stubGlobal("screen", ON_ITS_SIDE);
  resize(914, 411);
  expect(meta.content).toBe(CONNECTS);
  leave();
});

it("shows the line one writes in when the field gets lower", () => {
  const LINE = 24;
  const lines = Array.from({ length: 12 }, (_, i) => `line ${i + 1}`);
  const copy = {
    ...{ value: "", style: {}, remove: vi.fn() },
    get scrollHeight(): number {
      return copy.value.split("\n").length * LINE;
    },
  };
  const field = {
    ...{ value: lines.join("\n"), selectionEnd: 0, scrollTop: 0 },
    ...{ scrollHeight: 12 * LINE, clientHeight: 3 * LINE, offsetWidth: 295 },
    ...{ cloneNode: () => copy, after: vi.fn() },
  };
  const show = (selectionEnd: number, scrollTop = 0) => {
    Object.assign(field, { selectionEnd, scrollTop });
    showCaret(field as never);
    return field.scrollTop;
  };
  // Somebody only reads it.
  expect(show(field.value.length)).toBe(0);
  Object.assign(page, { activeElement: field });
  expect(show(field.value.length)).toBe(9 * LINE);
  expect(show(field.value.indexOf("5"))).toBe(2 * LINE);
  expect(show(0)).toBe(0);
  expect(copy.remove).toHaveBeenCalledTimes(3);
  Object.assign(page, { activeElement: null });
});

function openMenu() {
  const follow = vi.fn();
  const gone = vi.fn();
  const inside = new EventTarget();
  const menu = { current: { contains: (it: unknown) => it === inside } };
  const stop = watchPage(menu as never, follow, gone);
  return { follow, gone, stop };
}
const resize = (innerWidth: number, innerHeight: number) => {
  Object.assign(view, { innerWidth, innerHeight });
  view.dispatchEvent(new Event("resize"));
};
const scroll = () => page.dispatchEvent(new Event("scroll"));

it("keeps a menu open when the keyboard goes for it, by what it belongs to", () => {
  const { follow, gone, stop } = openMenu();
  resize(411, 866);
  // The list goes back to its newest message.
  scroll();
  expect(follow).toHaveBeenCalledTimes(2);
  expect(gone).not.toHaveBeenCalled();
  // Later somebody scrolls.
  vi.advanceTimersByTime(1000);
  scroll();
  expect(gone).toHaveBeenCalledTimes(1);
  stop();
  scroll();
  resize(411, 578);
  expect(gone).toHaveBeenCalledTimes(1);
});

it("closes a menu when a phone is turned, and with every resize on a computer", () => {
  const turned = openMenu();
  resize(866, 411);
  expect(turned.gone).toHaveBeenCalledTimes(1);
  turned.stop();
  phone = false;
  const onComputer = openMenu();
  resize(866, 700);
  expect(onComputer.gone).toHaveBeenCalledTimes(1);
  onComputer.stop();
});
