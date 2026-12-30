import { runInNewContext } from "node:vm";
import { expect, it, vi } from "vitest";
import { runnable, saidIn } from "./run-page.js";

const scriptOf = (html: string) =>
  /<script>([^]*?)<\/script>/.exec(html)?.[1] ?? "";

it("puts what a page needs before all that is in it, and after its doctype", () => {
  const start = '<!-- saved --> <?xml version="1.0"?>\n<!DOCTYPE html>';
  const page = "<html><head><script>first()</script></head></html>";
  const out = runnable(start + page, false);
  expect(out.startsWith(`${start}<base href="about:srcdoc">`)).toBe(true);
  expect(out.endsWith(page)).toBe(true);
  expect(out.indexOf("<script>(")).toBeLessThan(out.indexOf("first()"));
  expect(runnable("just words", false).endsWith("just words")).toBe(true);
});
it("leaves a page the address that its paths start from", () => {
  const page = '<base href="https://site.example/">';
  expect(runnable(page, true)).not.toContain('about:srcdoc">');
});

it("believes the frame only what it can say", () => {
  expect(saidIn({ powerChatRun: "ready" })).toEqual({ is: "ready" });
  expect(saidIn({ powerChatRun: "gone" })).toEqual({ is: "gone" });
  const link = (to: unknown) => saidIn({ powerChatRun: "link", link: to });
  expect(link("https://a.example")).toEqual({
    is: "link",
    to: "https://a.example/",
  });
  for (const to of [
    ...["javascript:alert(1)", "data:text/html,x", "blob:null/1"],
    ...["file:///etc/passwd", "about:blank", "/path", "", null, 7],
  ])
    expect(link(to), String(to)).toBeNull();
  for (const data of [null, "ready", 1, {}, { powerChatRun: "close" }])
    expect(saidIn(data)).toBeNull();
});

/** What a browser has, as far as the page's start uses it. */
function browser() {
  const later: Array<() => void> = [];
  const heard = new Map<string, Array<(event: object) => void>>();
  const parent = { postMessage: vi.fn() };
  class Storage {}
  class Navigator {}
  Object.defineProperty(Navigator.prototype, "serviceWorker", {
    configurable: true,
    get: () => {
      throw new Error("SecurityError");
    },
  });
  const location = { hash: "", href: "about:srcdoc", replace: vi.fn() };
  const native = { go: vi.fn(), length: 3 };
  class History {
    get length() {
      return native.length;
    }
    go(by: number) {
      native.go(by);
    }
    pushState() {
      throw new Error("a new entry in the history of the tab");
    }
    replaceState(_: unknown, __: string, url: string) {
      location.href = url;
      location.hash = /#.+$/.exec(url)?.[0] ?? "";
    }
  }
  class Moved {
    isTrusted = false;
    constructor(
      readonly type: string,
      about: object,
    ) {
      Object.assign(this, about);
    }
  }
  const window: Record<string, unknown> = {
    parent,
    addEventListener: (name: string, hear: (event: object) => void) =>
      heard.set(name, [...(heard.get(name) ?? []), hear]),
    dispatchEvent: (event: Moved) =>
      heard.get(event.type)?.forEach((hear) => hear(event)),
  };
  const document = { currentScript: null, baseURI: "about:srcdoc" };
  Object.defineProperty(document, "cookie", {
    configurable: true,
    get: () => {
      throw new Error("SecurityError");
    },
  });
  const history = new History();
  const navigator = new Navigator();
  const context = {
    ...{ window, document, location, history, Storage, Navigator, History },
    ...{ PopStateEvent: Moved, HashChangeEvent: Moved, Element: Object, URL },
    ...{ structuredClone, setTimeout: (then: () => void) => later.push(then) },
  };
  runInNewContext(scriptOf(runnable("", false)), context);
  /** Lets go what waits, and what comes of that. */
  const settle = () => {
    while (later.length > 0) later.shift()?.();
  };
  return {
    ...{ window, document, navigator, native, parent, settle },
    history: history as unknown as globalThis.History,
  };
}

it("gives a page a storage and cookies for as long as it runs", () => {
  const { window, document, navigator } = browser();
  const storage = window.localStorage as Storage;
  storage.setItem("best", 7 as never);
  storage.level = 2;
  expect([storage.getItem("best"), storage.best, storage.level]).toEqual([
    ...["7", "7", "2"],
  ]);
  expect([storage.length, storage.key(1), "best" in storage]).toEqual([
    ...[2, "level", true],
  ]);
  expect(Object.keys(storage)).toEqual(["best", "level"]);
  expect(storage.getItem("none")).toBeNull();
  expect(storage.none).toBeUndefined();
  delete storage.level;
  storage.removeItem("best");
  expect(storage.length).toBe(0);
  expect((window.sessionStorage as Storage).length).toBe(0);

  const page = document as unknown as { cookie: string };
  expect(page.cookie).toBe("");
  page.cookie = "a=1; path=/; max-age=60";
  page.cookie = "b=x=y";
  page.cookie = "c=3";
  page.cookie = "c=; expires=Thu, 01 Jan 1970 00:00:00 GMT";
  expect(page.cookie).toBe("a=1; b=x=y");
  // Pages ask whether it is there before they use it.
  expect("serviceWorker" in navigator).toBe(false);
});

it("keeps a page's steps out of the history of the tab", () => {
  const { window, history, native, settle } = browser();
  const popped: unknown[] = [];
  (window.addEventListener as Window["addEventListener"])("popstate", (e) =>
    popped.push(e.state),
  );
  history.pushState({ at: 1 }, "", "/about");
  history.pushState({ at: 2 }, "", "#two");
  expect([history.length, history.state]).toEqual([3, { at: 2 }]);
  history.back();
  settle();
  expect(history.state).toEqual({ at: 1 });
  history.go(-1);
  settle();
  // There is nothing before the page: no way to the chat.
  history.back();
  settle();
  expect([popped, history.state]).toEqual([[{ at: 1 }, null], null]);
  history.forward();
  settle();
  expect(history.state).toEqual({ at: 1 });
  expect(native.go).not.toHaveBeenCalled();
});

it("takes a number of steps that is given as text, as a browser does", () => {
  const { history, settle } = browser();
  history.pushState({ at: 1 }, "", "#one");
  history.pushState({ at: 2 }, "", "#two");
  history.go("-1" as never);
  settle();
  expect(history.state).toEqual({ at: 1 });
});

it("has the chat open what a page wants to open", () => {
  const { window, parent } = browser();
  const open = window.open as (url: string) => unknown;
  expect(open("https://site.example/a")).toBeNull();
  open("javascript:alert(1)");
  open("other.html");
  expect(parent.postMessage.mock.calls).toEqual([
    [{ powerChatLink: "https://site.example/a" }, "*"],
  ]);
});
