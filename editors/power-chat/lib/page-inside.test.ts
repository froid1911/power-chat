import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { drawsItself, pageFile } from "./code-block.js";
import { isWholePage } from "./message-text.js";
import { isSlowToRead, pageGuard, shortName } from "./heavy-page.js";
import {
  asksWindow,
  follower,
  heightIn,
  withoutWindow,
} from "./page-height.js";
import { isDark, themeFor } from "./page-theme.js";
import { runnable, saidIn } from "./run-page.js";

describe("what shows as a page in a message", () => {
  it("draws what has a look of its own, and leaves lines of code alone", () => {
    for (const code of [
      "<!DOCTYPE html><p>Hi",
      "<html><body>Hi</body></html>",
      "<style>p{color:red}</style><p>Hi</p>",
      `<div class="a" style="color:red">Hi</div>`,
      `<svg viewBox="0 0 1 1"><path d="M0 0"/></svg>`,
    ])
      expect(drawsItself(code), code).toBe(true);
    for (const code of [
      `<div class="flex">Hi</div>`,
      `<button onclick="save()">Save</button>`,
      `<Button styles={x}>Save</Button>`,
      `<bodyguard>`,
    ])
      expect(drawsItself(code), code).toBe(false);
  });

  it("takes a message for a page only from its first letter to its last", () => {
    expect(isWholePage("<!doctype html>\n<html><p>Hi</html>\n")).toBe(true);
    expect(isWholePage("  <html lang='en'>x</html>")).toBe(true);
    expect(isWholePage("Look: <html>x</html>")).toBe(false);
    expect(isWholePage("<html>x</html> what do you think?")).toBe(false);
    expect(isWholePage("<!doctype html> is the first line")).toBe(false);
  });

  it("knows a page by what is written in it", () => {
    const [one, same, other] = ["<p>a", "<p>a", "<p>b"].map(
      (code) => pageFile(code).file.ref,
    );
    expect(one).toBe(same);
    expect(one).not.toBe(other);
    expect(shortName("")).not.toBe("");
  });
});

describe("how high a page is", () => {
  it("takes nothing but a height from what a frame says", () => {
    expect(heightIn({ powerChatHeight: 217.5 })).toBe(217.5);
    for (const said of [
      null,
      "217",
      {},
      { powerChatHeight: "217" },
      { powerChatHeight: Number.NaN },
      { powerChatHeight: Number.POSITIVE_INFINITY },
      { powerChatHeight: 0 },
      { powerChatHeight: -5 },
    ])
      expect(heightIn(said)).toBeNull();
    expect(saidIn({ powerChatRun: "height", powerChatHeight: 90 })).toEqual({
      is: "height",
      height: 90,
    });
    expect(saidIn({ powerChatRun: "height", powerChatHeight: "x" })).toBeNull();
  });

  it("follows it both ways, within limits", () => {
    const follow = follower();
    expect(follow(200.2, 0, 700)).toBe(201);
    expect(follow(350, 100, 700)).toBe(350);
    expect(follow(180, 200, 700)).toBe(180);
    expect(follow(1, 300, 700)).toBe(24);
    expect(follow(1e9, 400, 700)).toBe(10_000);
  });

  it("stops following a page that grows with its frame", () => {
    const follow = follower();
    let height = 480;
    for (let i = 0; i < 40; i++) height = follow(height + 100, i * 50, 700);
    expect(height).toBeLessThanOrEqual(480 + 13 * 100);
  });

  it("stops following a page that never comes to rest, at its greatest height", () => {
    const follow = follower();
    let last = 0;
    for (let i = 0; i < 40; i++) last = follow(i % 2 ? 300 : 200, i * 100, 700);
    expect(last).toBe(300);
    expect(follow(200, 9000, 700)).toBe(300);
  });

  it("goes on following one that changes now and then", () => {
    const follow = follower();
    for (let i = 0; i < 60; i++)
      expect(follow(i % 2 ? 300 : 200, i * 2000, 700)).toBe(i % 2 ? 300 : 200);
  });

  it("follows it again once it has another width, however often that changes", () => {
    const follow = follower();
    let last = 0;
    for (let i = 0; i < 40; i++)
      last = follow(900 - i * 10, i * 16, 300 + i * 20);
    expect(last).toBe(510);
    for (let i = 0; i < 40; i++) follow(i % 2 ? 300 : 200, 700 + i, 1_080);
    expect(follow(200, 800, 1_080)).toBe(300);
    expect(follow(200, 801, 1_100)).toBe(200);
  });
});

describe("a page that goes by the height of the window", () => {
  it("gets a window that stays as it is", () => {
    expect(withoutWindow("a{height:100vh}")).toBe("a{height:720px}");
    expect(withoutWindow("a{min-height:calc(50dvh - 2em);top:-10VH}")).toBe(
      "a{min-height:calc(360px - 2em);top:-72px}",
    );
    expect(withoutWindow("a{height:.5svh}")).toBe("a{height:3.6px}");
  });

  it("leaves names alone that only look like it", () => {
    for (const css of [
      String.raw`.min-h-\[100vh\]{color:red}`,
      String.raw`.h-\[calc\(100vh-4rem\)\]{color:red}`,
      ".h-100vh{color:red}",
      ".x100vh{color:red}",
      "a{width:50vw;height:20px}",
    ])
      expect(withoutWindow(css)).toBe(css);
  });

  it("is known by its styles and its scripts", () => {
    expect(asksWindow("<style>a{height:100vh}</style>")).toBe(true);
    expect(asksWindow("<script>h=window.innerHeight</script>")).toBe(true);
    expect(asksWindow("<style>a{height:100%}</style>")).toBe(false);
  });
});

describe("the chat's colours", () => {
  it("go to a page that asks for them by name", () => {
    const style = themeFor("<style>a{color:var(--muted-foreground)}</style>");
    expect(style).toContain("--muted-foreground:#a79fbb");
    expect(style).toContain("background:var(--background)");
    expect(themeFor("<p style='color:var( --card, red )'>")).toBe(style);
  });

  it("go to one that names no colour, which has no look to lose", () => {
    const page = "<h2>Who does what</h2><style>td{padding:4px}</style><table>";
    expect(themeFor(page)).toContain("--foreground:#eeeaf6");
  });

  it("make a page dark, and so does its own word", () => {
    for (const page of [
      "<p>Hi</p>",
      "<style>:root{color-scheme: dark}p{color:#eee}</style>",
      `<meta name="color-scheme" content="dark"><p style="color:#eee">`,
    ])
      expect(isDark(page), page).toBe(true);
    for (const page of [
      "<p style='color:#222'>",
      "<style>@media(prefers-color-scheme: dark){p{color:#eee}}</style>",
      "<style>:root{color-scheme:light dark}p{color:#222}</style>",
    ])
      expect(isDark(page), page).toBe(false);
  });

  it("don't go to any other", () => {
    expect(themeFor("<p style='color:black'>Black on white</p>")).toBe("");
    expect(themeFor("<table><tr><td bgcolor=red>1</table>")).toBe("");
    expect(themeFor("<style>a{color:var(--brand)}</style>")).toBe("");
    expect(themeFor("<style>a{color:var(--cards)}</style>")).toBe("");
    // It has colours of its own under these names.
    expect(
      themeFor("<style>:root{--background:#fff}a{color:var(--border)}</style>"),
    ).toBe("");
  });

  it("stand before the page's own styles, also when it runs", () => {
    const page = "<!doctype html><style>a{color:var(--info)}</style>";
    const sent = runnable(page, false);
    expect(sent.startsWith("<!doctype html>")).toBe(true);
    expect(sent.indexOf("--info:")).toBeLessThan(sent.indexOf("var(--info)}<"));
    expect(sent).toContain("powerChatHeight");
  });
});

describe("a page that the app died of", () => {
  let kept: Map<string, string>;
  const storage = () =>
    ({
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => void kept.set(key, value),
      removeItem: (key: string) => void kept.delete(key),
    }) as unknown as Storage;
  beforeEach(() => {
    kept = new Map();
    vi.useFakeTimers();
  });
  afterEach(() => void vi.useRealTimers());

  it("isn't drawn again by itself, also not the time after that", () => {
    pageGuard(storage).drawing("bomb");
    // The tab is gone, without a word.
    vi.clearAllTimers();
    const next = pageGuard(storage);
    expect(next.diedOf("bomb")).toBe(true);
    expect(next.diedOf("other")).toBe(false);
    next.leave();
    expect(pageGuard(storage).diedOf("bomb")).toBe(true);
  });

  it("is only one that was being drawn", () => {
    const guard = pageGuard(storage);
    guard.drawing("quick")();
    guard.drawing("slow");
    vi.advanceTimersByTime(5000);
    expect(pageGuard(storage).diedOf("quick")).toBe(false);
    expect(pageGuard(storage).diedOf("slow")).toBe(false);
    expect(kept.size).toBe(0);
  });

  it("isn't one that was left in order", () => {
    const guard = pageGuard(storage);
    guard.drawing("page");
    guard.leave();
    expect(pageGuard(storage).diedOf("page")).toBe(false);
  });

  it("isn't one that another tab was only busy with", () => {
    const first = pageGuard(storage);
    const end = first.drawing("page");
    const second = pageGuard(storage);
    const told = vi.fn();
    second.onWrong(told);
    expect(second.diedOf("page")).toBe(true);
    // Whatever else is written there, it isn't over yet.
    second.heard("power-chat:other");
    second.heard("power-chat:pages");
    expect(second.diedOf("page")).toBe(true);
    end();
    second.heard("power-chat:pages");
    expect(second.diedOf("page")).toBe(false);
    expect(told).toHaveBeenCalledTimes(1);
    expect(pageGuard(storage).diedOf("page")).toBe(false);
  });

  it("stays one, whatever other tabs draw and however they end", () => {
    const first = pageGuard(storage);
    pageGuard(storage).drawing("bomb");
    vi.clearAllTimers();
    const second = pageGuard(storage);
    first.drawing("quick")();
    first.drawing("page");
    first.leave();
    second.heard("power-chat:pages");
    expect(second.diedOf("bomb")).toBe(true);
    expect(pageGuard(storage).diedOf("bomb")).toBe(true);
    expect(pageGuard(storage).diedOf("page")).toBe(false);
  });

  it("is noted also when another tab is closed meanwhile", () => {
    const first = pageGuard(storage);
    pageGuard(storage).drawing("bomb");
    first.leave();
    vi.clearAllTimers();
    expect(pageGuard(storage).diedOf("bomb")).toBe(true);
  });

  it("does no harm without a storage", () => {
    const guard = pageGuard(() => {
      throw new Error("denied");
    });
    guard.drawing("page")();
    guard.leave();
    expect(guard.diedOf("page")).toBe(false);
  });

  it("does no harm with something else in its place", () => {
    for (const value of [
      "nonsense",
      "[]",
      '{"drawing":3,"died":[1]}',
      "null",
    ]) {
      kept.set("power-chat:pages", value);
      expect(pageGuard(storage).diedOf("page")).toBe(false);
    }
  });
});

describe("a page that is slow to read", () => {
  it("is one whose open styles go on in thousands of paragraphs", () => {
    const fonts = Array.from({ length: 400 }, (_, i) => `<font color=c${i}>`);
    expect(isSlowToRead(`${fonts.join("")}${"<p>x</p>".repeat(12_000)}`)).toBe(
      true,
    );
  });

  it("isn't a long one, or an old one that forgets to close some", () => {
    expect(isSlowToRead("<p><b>x</b> <i>y</i></p>".repeat(50_000))).toBe(false);
    expect(
      isSlowToRead(`${"<font size=2>".repeat(8)}${"<p>x".repeat(5_000)}`),
    ).toBe(false);
  });
});

describe("a file that was too much", () => {
  const kept = new Map<string, string>();
  const storage = () =>
    ({
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => kept.set(key, value),
      removeItem: (key: string) => kept.delete(key),
    }) as unknown as Storage;
  beforeEach(() => {
    kept.clear();
    vi.useFakeTimers();
  });
  afterEach(() => vi.useRealTimers());

  it("waits until someone asks, and is forgiven once it went well", () => {
    pageGuard(storage).drawing("table", 30_000);
    // Six seconds later, the tab is gone.
    vi.advanceTimersByTime(6_000);
    vi.clearAllTimers();
    const next = pageGuard(storage);
    expect(next.diedOf("table")).toBe(true);
    next.drawing("table");
    vi.advanceTimersByTime(5_000);
    expect(next.diedOf("table")).toBe(false);
    expect(pageGuard(storage).diedOf("table")).toBe(false);
  });
});
