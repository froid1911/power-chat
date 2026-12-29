import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { PageView } from "./FilePage.js";

const read = (name: string) =>
  readFileSync(new URL(name, import.meta.url), "utf8");
const attribute = (html: string, name: string) =>
  new RegExp(`${name}="([^"]*)"`, "i").exec(html)?.[1];

// Whoever changes one of these opens the chat to what is in a stranger's file.
describe("the walls around a file", () => {
  it("shows a page in a frame of its own, in which nothing runs", () => {
    const frame = renderToStaticMarkup(
      <PageView html="<p>Hi</p>" name="a.html" />,
    );
    expect(attribute(frame, "sandbox")).toBe(
      "allow-popups allow-popups-to-escape-sandbox",
    );
    expect(attribute(frame, "referrerpolicy")).toBe("no-referrer");
    expect(attribute(frame, "src")).toBeUndefined();
  });

  it("lets only the chat's own lines run in one that says how high it is", () => {
    const frame = renderToStaticMarkup(
      <PageView html="<p>Hi</p>" name="a.html" onHeight={() => undefined} />,
    );
    expect(attribute(frame, "sandbox")).toBe(
      "allow-scripts allow-popups allow-popups-to-escape-sandbox",
    );
    const source = read("./FilePage.tsx");
    expect(/const POLICY =\s*"([^"]*)"/.exec(source)?.[1]).toMatch(
      /^default-src 'none'; /,
    );
    expect(source).not.toMatch(/script-src (?!'nonce-\$\{word\}')/);
  });

  it("opens large over one dark layer, which stays when the rest arrives", () => {
    const layer = "bg-[#0d0a14]/75";
    expect(read("./FileHost.tsx").split(layer)).toHaveLength(2);
    expect(read("./FileDialog.tsx")).not.toContain(layer);
  });

  it("runs a page without the chat's origin, windows or downloads", () => {
    const sandbox = /sandbox="([^"]*)"/.exec(read("./FileRun.tsx"))?.[1];
    expect(sandbox).toBe("allow-scripts allow-forms");
  });
});

vi.mock("react", async (real) => ({
  ...(await real<object>()),
  useSyncExternalStore: (_watch: unknown, now: () => unknown) => now(),
}));
vi.mock("../lib/bot-jobs.js", async (real) => ({
  ...(await real<object>()),
  zoneHere: () => "Europe/Lisbon",
}));
it("shows a page on this clock both inside a message and on its own", async () => {
  const { clock } = await import("../lib/clock.js");
  const html =
    '<main><time datetime="2027-01-11T09:00Z" data-zone="Europe/Berlin">Mon, 11 Jan 2027, 10:00 (Berlin)</time></main>';
  clock.set("24h");
  for (const onHeight of [undefined, () => undefined]) {
    const frame = renderToStaticMarkup(
      <PageView html={html} name="a.html" onHeight={onHeight} />,
    );
    expect(frame).toContain("09:00&lt;/time&gt;");
    expect(frame).toContain("Berlin is 1 hour ahead.");
  }
  clock.set("auto");
});

it("gives a running frame the local page again when the clock choice changes", async () => {
  const { Running } = await import("./FileRun.js");
  const { clock } = await import("../lib/clock.js");
  const raw =
    '<main><time datetime="2027-01-11T09:00Z" data-zone="Europe/Berlin">Mon, 11 Jan 2027, 10:00 (Berlin)</time></main>';
  const frame = () =>
    Running({
      raw,
      hasBase: false,
      name: "a.html",
      zoom: 1,
      onState: () => undefined,
      url: "about:blank",
    });
  clock.set("24h");
  const first = frame();
  expect(first.props.raw).toContain("09:00</time>");
  clock.set("12h");
  expect(frame().key).not.toBe(first.key);
  expect(frame().props.raw).toMatch(/9:00\sAM<\/time>/);
  clock.set("auto");
});
