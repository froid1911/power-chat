/** The frame a web page from a message runs in: what its headers and it say. */
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";
import { runPage } from "./run-page.js";

describe("what keeps the page in", () => {
  const policy = new Map(
    (runPage().headers.get("content-security-policy") ?? "")
      .split(";")
      .map((rule) => {
        const [name, ...values] = rule.trim().split(" ");
        return [name, values.join(" ")];
      }),
  );
  it("has an origin of its own, and moves, opens and downloads nothing", () => {
    // More than that is a way out: `allow-same-origin` into Switchboard,
    // `allow-popups` in Firefox out of the chat, by the window that opens.
    expect(policy.get("sandbox")).toBe("allow-scripts allow-forms");
  });
  it("shows no other address in its frame", () => {
    expect(policy.get("frame-src")).toBe("'none'");
    expect(policy.get("form-action")).toBe("'none'");
    expect(policy.get("object-src")).toBe("'none'");
  });
  it("isn't kept, says nothing of where it is, and asks for nothing", () => {
    const { headers } = runPage();
    expect(headers.get("cache-control")).toBe("no-store");
    expect(headers.get("referrer-policy")).toBe("no-referrer");
    expect(headers.get("x-content-type-options")).toBe("nosniff");
    const never = headers.get("permissions-policy");
    for (const name of ["camera", "microphone", "fullscreen", "geolocation"])
      expect(never).toContain(`${name}=()`);
  });
});

type Hear = (event: { source: unknown; data: unknown }) => void;

/** Runs the script of the page as in a frame, or as in a tab of its own. */
async function open(inFrame = true) {
  const code = /<script>([^]*)<\/script>/.exec(await runPage().text())?.[1];
  const listeners = new Set<Hear>();
  const around = { postMessage: vi.fn() };
  const page = { postMessage: vi.fn() };
  const frame = {
    contentWindow: page,
    title: "",
    srcdoc: "",
    onload: () => undefined as void,
  };
  const append = vi.fn();
  const self = {};
  runInNewContext(code ?? "", {
    self,
    parent: inFrame ? around : self,
    addEventListener: (_: string, hear: Hear) => listeners.add(hear),
    removeEventListener: (_: string, hear: Hear) => listeners.delete(hear),
    document: { createElement: () => frame, body: { append } },
    setTimeout: (then: (said: string) => void, ms: number, said: string) =>
      setTimeout(() => then(said), ms),
    clearTimeout: (timer: NodeJS.Timeout) => clearTimeout(timer),
  });
  const say = (source: unknown, data: unknown) =>
    [...listeners].forEach((hear) => hear({ source, data }));
  const told = () =>
    around.postMessage.mock.calls.map(
      ([{ powerChatRun, link }]: { powerChatRun: string; link?: string }[]) =>
        link ? `${powerChatRun} ${link}` : powerChatRun,
    );
  return { around, page, frame, append, say, told, listeners };
}

describe("the script of the frame", () => {
  it("takes one page, and only from the window around it", async () => {
    const { around, page, frame, append, say, told } = await open();
    expect(told()).toEqual(["ready"]);
    say(page, { html: "of the page" });
    say(null, { html: "of nobody" });
    say(around, { html: 7 });
    say(around, "text");
    expect(append).not.toHaveBeenCalled();
    say(around, { html: "first" });
    say(around, { html: "second" });
    say(page, { html: "third" });
    expect(append).toHaveBeenCalledTimes(1);
    expect(frame.srcdoc).toBe("first");
  });
  it("does nothing in a tab of its own", async () => {
    const { listeners, told } = await open(false);
    expect(listeners.size).toBe(0);
    expect(told()).toEqual([]);
  });
  it("passes on a link of the page, and nobody else's", async () => {
    const { around, page, say, told } = await open();
    say(around, { html: "a page" });
    say(page, { powerChatLink: "https://site.example/" });
    say(page, { powerChatLink: { href: "x" } });
    say(around, { powerChatLink: "https://other.example/" });
    expect(told()).toEqual(["ready", "link https://site.example/"]);
  });
  it("says so when the page is gone from its frame", async () => {
    vi.useFakeTimers();
    try {
      const { around, page, frame, say, told } = await open();
      say(around, { html: "a page" });
      frame.onload();
      say(page, "power-chat: here");
      vi.advanceTimersByTime(5000);
      expect(told()).toEqual(["ready", "runs"]);
      frame.onload();
      vi.advanceTimersByTime(5000);
      expect(told()).toEqual(["ready", "runs", "gone"]);
    } finally {
      vi.useRealTimers();
    }
  });
});
