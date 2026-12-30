/** What a phone's keyboard does to the page of the chat, and to a menu. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { makeRoom, watchPage } from "./keyboard.js";

const CONNECTS = "width=device-width, initial-scale=1";
const meta = { content: CONNECTS };
const page = Object.assign(new EventTarget(), {
  head: { querySelector: (): typeof meta | null => meta },
});
const view = Object.assign(new EventTarget(), {
  innerWidth: 411,
  innerHeight: 578,
});
let phone = true;

beforeEach(() => {
  phone = true;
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
