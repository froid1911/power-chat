import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@powerhousedao/reactor-browser", () => ({
  resolveUrlPathname: (path: string) => `/${path}`,
}));

import { askTidily, isShown, putUp, takeDown } from "./notices.js";

class Shown extends EventTarget {
  static permission = "granted";
  static all: Shown[] = [];
  static refuses = false;
  isUp = true;
  constructor(
    readonly title: string,
    readonly options: { tag: string; silent: boolean; renotify: boolean },
  ) {
    super();
    if (Shown.refuses) throw new TypeError("Illegal constructor");
    for (const it of Shown.all) if (it.tag === options.tag) it.close();
    Shown.all.push(this);
  }
  get tag() {
    return this.options.tag;
  }
  close = () => {
    this.isUp = false;
    this.dispatchEvent(new Event("close"));
  };
}
const up = () => Shown.all.filter((it) => it.isUp).map((it) => it.title);
let pushed: Array<{ tag: string; close: () => void }>;
let win: EventTarget & { focus: () => void };
const onOpen = vi.fn();
const put = (title: string, tag = "s1:c1") =>
  putUp({ tag, title, body: "", silent: true, driveId: null, onOpen });

beforeEach(() => {
  pushed = [];
  onOpen.mockClear();
  Shown.all = [];
  Shown.refuses = false;
  win = Object.assign(new EventTarget(), { focus: vi.fn() });
  vi.stubGlobal("window", win);
  vi.stubGlobal("Notification", Shown);
  vi.stubGlobal("navigator", {
    serviceWorker: {
      getRegistrations: () =>
        Promise.resolve([{ getNotifications: () => Promise.resolve(pushed) }]),
    },
  });
});
afterEach(() => {
  win.dispatchEvent(new Event("pagehide"));
  vi.unstubAllGlobals();
});

it("puts one up in place of what a push had brought, and takes it down", async () => {
  const old = { tag: "s1:c1", close: vi.fn() };
  const other = { tag: "s1:c2", close: vi.fn() };
  pushed = [old, other];
  expect(await put("one")).toBe(true);
  expect(old.close).toHaveBeenCalled();
  expect(other.close).not.toHaveBeenCalled();
  pushed = [];
  await put("two");
  await put("elsewhere", "s1:c2");
  expect(up()).toEqual(["two", "elsewhere"]);
  // Heard again, though the sound is the page's own.
  expect(Shown.all[1].options).toMatchObject({ renotify: true, silent: true });
  expect(await isShown("s1:c1")).toBe(true);
  await takeDown("s1:c1");
  expect(up()).toEqual(["elsewhere"]);
  expect(await isShown("s1:c1")).toBe(false);
});

it("leads back to its own tab, and goes with the page", async () => {
  await put("one");
  await put("two", "s1:c2");
  Shown.all[0].dispatchEvent(new Event("click"));
  expect(win.focus).toHaveBeenCalled();
  expect(onOpen).toHaveBeenCalledTimes(1);
  expect(up()).toEqual(["two"]);
  win.dispatchEvent(new Event("pagehide"));
  expect(up()).toEqual([]);
});

it("takes its own down also where the push workers can't be asked", async () => {
  vi.stubGlobal("navigator", {
    serviceWorker: { getRegistrations: () => Promise.reject(new Error("no")) },
  });
  await put("one");
  await put("two", "s1:c2");
  expect(await isShown("s1:c1")).toBe(true);
  await takeDown("s1:c1");
  expect(up()).toEqual(["two"]);
  await askTidily(
    () => Promise.resolve(null),
    (_, tag) => tag === "s1:c2",
  );
  expect(up()).toEqual([]);
});

it("says when the browser lets no page do it", async () => {
  Shown.refuses = true;
  expect(await put("one")).toBe(false);
  Shown.refuses = false;
  Shown.permission = "denied";
  expect(await put("one")).toBe(false);
  Shown.permission = "granted";
});
