/** What a phone's keyboard does to the page of the chat, and to a menu. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  fitPage,
  fitText,
  makeRoom,
  showCaret,
  watchPage,
} from "./keyboard.js";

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

/** A phone of Apple's, with the chat open: a heading, a list and a field. */
function onIPhone() {
  vi.stubGlobal("CSS", { supports: () => true });
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  vi.stubGlobal("getComputedStyle", (el: { overflowY?: string }) => ({
    overflowY: el.overflowY ?? "visible",
  }));
  const seen = Object.assign(new EventTarget(), {
    ...{ height: 812, offsetTop: 0, scale: 1 },
  });
  const scrollTo = vi.fn(() => (seen.offsetTop = 0));
  Object.assign(view, { innerWidth: 402, innerHeight: 812 });
  Object.assign(view, { visualViewport: seen, scrollTo });
  const style = new Map<string, string>();
  const has = new Set<string>();
  const part = (more: object) => ({
    ...{ scrollTop: 0, scrollHeight: 50, clientHeight: 50, parentElement: box },
    ...{ closest: () => null, matches: () => false },
    ...more,
  });
  const box = {
    style: {
      setProperty: (name: string, value: string) => style.set(name, value),
      removeProperty: (name: string) => style.delete(name),
    },
    contains: (at: unknown) => at !== null,
    toggleAttribute: (name: string, on: boolean) =>
      on ? has.add(name) : has.delete(name),
    removeAttribute: (name: string) => has.delete(name),
  };
  const focus = vi.fn(() => Object.assign(page, { activeElement: field }));
  const field = part({
    ...{ matches: () => true, focus },
    closest: (what: string) => (what.includes("textarea") ? field : null),
    getBoundingClientRect: () => ({ bottom: 762 }),
  });
  const list = { overflowY: "auto", scrollHeight: 3000, clientHeight: 300 };
  return {
    ...{ seen, scrollTo, style, has, focus, field },
    ...{ heading: part({}), list: part(list), leave: fitPage(box as never) },
    shows(height: number) {
      seen.height = height;
      seen.dispatchEvent(new Event("resize"));
    },
  };
}
/** Whether the browser still does by itself what the finger means. */
function finger(kind: string, target: unknown, clientY = 0): boolean {
  const e = Object.assign(new Event(kind, { cancelable: true }), {
    touches: kind === "touchend" ? [] : [{ clientX: 100, clientY }],
  });
  Object.defineProperty(e, "target", { value: target });
  page.dispatchEvent(e);
  return !e.defaultPrevented;
}
const drag = (target: unknown, by: number): boolean => {
  finger("touchstart", target, 300);
  const goes = finger("touchmove", target, 300 + by);
  finger("touchend", target);
  return goes;
};

it("makes the page as high as an iPhone's keyboard leaves free, and no longer", () => {
  const { shows, style, has, focus, field, leave } = onIPhone();
  // iOS moves the page to a field that it gives the keyboard itself.
  expect(finger("mousedown", field)).toBe(false);
  expect(focus).toHaveBeenCalledWith({ preventScroll: true });
  expect(style.has("height")).toBe(false);
  shows(416);
  expect(style.get("height")).toBe("416px");
  expect(has).toContain("data-pc-keyboard");
  // The next tap only moves the caret.
  expect(finger("mousedown", field)).toBe(true);
  Object.assign(page, { activeElement: null });
  shows(812);
  vi.runAllTimers();
  expect([...style]).toEqual([]);
  expect([...has]).toEqual([]);
  finger("mousedown", field);
  shows(416);
  leave();
  expect([...style, ...has]).toEqual([]);
  Object.assign(page, { activeElement: null });
});

it("does nothing on an iPhone's side, or for a field in a dialog", () => {
  const { shows, style, field, leave } = onIPhone();
  orientation.type = "landscape-primary";
  expect(finger("mousedown", field)).toBe(true);
  Object.assign(page, { activeElement: field });
  shows(110);
  expect(style.has("height")).toBe(false);
  orientation.type = "portrait-primary";
  const inDialog = { ...field, closest: () => field };
  expect(finger("mousedown", inDialog)).toBe(true);
  Object.assign(page, { activeElement: inDialog });
  shows(416);
  expect(style.has("height")).toBe(false);
  leave();
  Object.assign(page, { activeElement: null });
});

it("holds the page still under an iPhone's keyboard, while the messages scroll", () => {
  const { shows, seen, scrollTo, heading, list, field, leave } = onIPhone();
  expect(drag(heading, -60)).toBe(true);
  finger("mousedown", field);
  shows(416);
  expect(drag(heading, -60)).toBe(false);
  expect(drag(list, -60)).toBe(true);
  expect(drag(list, 60)).toBe(false);
  list.scrollTop = 2700;
  expect(drag(list, -60)).toBe(false);
  expect(drag(list, 60)).toBe(true);
  // It was moved all the same.
  seen.offsetTop = 90;
  seen.dispatchEvent(new Event("scroll"));
  expect(scrollTo).toHaveBeenCalledWith(0, 0);
  expect(seen.offsetTop).toBe(0);
  leave();
  Object.assign(page, { activeElement: null });
});

it("keeps what is around a field as high as it was while the field is measured", () => {
  const around = { offsetHeight: 168, style: { minHeight: "" } };
  const heights: string[] = [];
  const field = {
    ...{ parentElement: around, style: { height: "168px" } },
    get scrollHeight(): number {
      heights.push(around.style.minHeight);
      return 192;
    },
  };
  fitText(field as never, 240);
  expect(field.style.height).toBe("192px");
  expect(heights).toEqual(["168px"]);
  expect(around.style.minHeight).toBe("");
});
