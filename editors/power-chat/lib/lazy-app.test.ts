import {
  type ComponentType,
  type ReactElement,
  Suspense,
  createElement,
} from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { NotLoaded, USED_MS, lazyWhenOpened } from "./lazy-app.js";

const App = () => createElement("p", null, "the app");
const loader = () => vi.fn(() => Promise.resolve({ default: App }));

function page(tapped: boolean | undefined, kept: Record<string, string> = {}) {
  let now = 1_000_000_000_000;
  return {
    kept,
    phone: () => true,
    later: (ms: number) => void (now += ms),
    tapped: () => tapped,
    store: () => ({
      getItem: (key: string) => kept[key] ?? null,
      setItem: (key: string, value: string) => void (kept[key] = value),
    }),
    now: () => now,
  };
}

/** Shows the app once, as a page does; what stands there at once. */
const show = (Component: ComponentType) =>
  renderToStaticMarkup(
    createElement(Suspense, { fallback: "loading" }, createElement(Component)),
  );

it("doesn't load the app in Connect's idle time for somebody who never opened it", () => {
  const load = loader();
  expect(lazyWhenOpened("chat", load, page(false)).preload()).toBeUndefined();
  expect(load).not.toHaveBeenCalled();
});

it("loads it ahead for everybody on a computer, as before", async () => {
  const load = loader();
  const computer = { ...page(false), phone: () => false };
  await expect(
    lazyWhenOpened("chat", load, computer).preload(),
  ).resolves.toEqual({ default: App });
});

it("loads it when somebody has just clicked or tapped", async () => {
  const load = loader();
  await expect(
    lazyWhenOpened("chat", load, page(true)).preload(),
  ).resolves.toEqual({ default: App });
  expect(load).toHaveBeenCalledTimes(1);
});

it("loads it ahead for somebody who opened it in the last two weeks, and no longer after", () => {
  const load = loader();
  const there = page(false);
  const Component = lazyWhenOpened("chat", load, there);
  show(Component);
  expect(load).toHaveBeenCalledTimes(1);
  expect(Object.keys(there.kept)).toEqual(["workos:app-used:chat"]);

  // The next start of the page, a day later.
  const again = loader();
  there.later(24 * 60 * 60_000);
  expect(lazyWhenOpened("chat", again, there).preload()).toBeInstanceOf(
    Promise,
  );
  // Another app of the same package isn't loaded for it.
  expect(lazyWhenOpened("bucket", again, there).preload()).toBeUndefined();
  expect(again).toHaveBeenCalledTimes(1);

  there.later(USED_MS);
  expect(lazyWhenOpened("chat", loader(), there).preload()).toBeUndefined();
});

it("loads it as before in a browser that can't tell a tap", async () => {
  const load = loader();
  await expect(
    lazyWhenOpened("chat", load, page(undefined)).preload(),
  ).resolves.toEqual({ default: App });
});

it("still works where the storage is closed", async () => {
  const closed = {
    phone: () => true,
    tapped: () => true,
    store: (): never => {
      throw new Error("denied");
    },
    now: () => 0,
  };
  const load = loader();
  const Component = lazyWhenOpened("chat", load, closed);
  await Component.preload();
  expect(show(Component)).toBe("<p>the app</p>");
});

it("shows code that came ahead at once, and waits for code that didn't", async () => {
  const load = loader();
  const Component = lazyWhenOpened("chat", load, page(true));
  await Component.preload();
  expect(show(Component)).toBe("<p>the app</p>");
  // Nothing left to wait for: Connect opens it without a pause.
  expect(Component.preload()).toBeUndefined();
  expect(load).toHaveBeenCalledTimes(1);

  const cold = loader();
  expect(show(lazyWhenOpened("chat", cold, page(false)))).toContain("loading");
  expect(cold).toHaveBeenCalledTimes(1);
});

it("fetches again after a failed try", async () => {
  const load = vi
    .fn<() => Promise<{ default: typeof App }>>()
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValue({ default: App });
  const Component = lazyWhenOpened("chat", load, page(true));
  await expect(Component.preload()).rejects.toThrow("offline");
  await expect(Component.preload()).resolves.toEqual({ default: App });
});

it("fetches again where it is shown again after a failure, and not at once", async () => {
  const load = vi
    .fn<() => Promise<{ default: typeof App }>>()
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValue({ default: App });
  const there = page(false);
  const Component = lazyWhenOpened("chat", load, there);
  const settled = () => new Promise((done) => setTimeout(done));
  show(Component);
  await settled();
  // React draws it again to show the failure: that fetches nothing.
  show(Component);
  await settled();
  expect(load).toHaveBeenCalledTimes(1);
  there.later(5000);
  show(Component);
  await settled();
  expect(load).toHaveBeenCalledTimes(2);
  expect(show(Component)).toContain("<p>the app</p>");
});

it("offers to reload the page where the app didn't load", async () => {
  const load = vi.fn(() => Promise.reject(new Error("offline")));
  const Component = lazyWhenOpened("chat", load, page(false));
  show(Component);
  await new Promise((done) => setTimeout(done));
  expect(show(Component)).toContain(
    "Look at your connection, then reload the page.",
  );
  const reload = vi.fn();
  vi.stubGlobal("location", { reload });
  const { children } = NotLoaded().props as unknown as {
    children: [string, ReactElement<{ onClick: () => void }>];
  };
  children[1].props.onClick();
  expect(reload).toHaveBeenCalledOnce();
  vi.unstubAllGlobals();
});
