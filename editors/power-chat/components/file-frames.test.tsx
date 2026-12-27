import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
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

  it("shows no white sheet before the page is drawn", () => {
    const drawn = (dark?: boolean) =>
      attribute(
        renderToStaticMarkup(
          <PageView html="<p>Hi</p>" name="a.html" dark={dark} />,
        ),
        "class",
      );
    expect(drawn()).toContain("opacity-0");
    expect(drawn(true)).not.toContain("opacity-0");
    // Around it, white would show as well.
    expect(read("./FileRun.tsx")).not.toContain("bg-white");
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
