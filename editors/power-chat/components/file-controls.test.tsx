import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Attachment, ChatMessage } from "../lib/api.js";

import type { PendingUpload } from "../lib/uploads.js";
import { heard, UploadTray } from "./UploadTray.js";

const has = vi.hoisted(() => {
  vi.stubGlobal("window", { addEventListener: () => undefined });
  return { mouse: true };
});
vi.mock("../lib/narrow.js", async (original) => ({
  ...(await original<object>()),
  usePoints: () => has.mouse,
}));
vi.mock("../lib/chat.js", () => ({
  useChat: () => ({ api: {}, features: { filesPath: "/files" } }),
}));
const { FileBox } = await import("./FileBox.js");
const { FileControls } = await import("./FileControls.js");
const { FileMenu } = await import("./FileMenu.js");
const { PageStage } = await import("./FileRun.js");
const { CodeBlock } = await import("./CodeBlock.js");
const { OpenFile } = await import("../lib/file-bytes.js");
const { MessageFiles } = await import("./MessageFiles.js");

beforeEach(() => void (has.mouse = true));

const file = (fileName: string, mimeType = ""): Attachment => ({
  ...{ id: fileName, ref: fileName, fileName, mimeType },
  ...{ sizeBytes: 2_000, width: 800, height: 600 },
});
const messageWith = (...attachments: Attachment[]) =>
  ({ id: "m1", attachments }) as unknown as ChatMessage;

describe("how wide a file is in a message", () => {
  const drawn = (one: Attachment) =>
    renderToStaticMarkup(<MessageFiles message={messageWith(one)} />);

  it("is all of it for one that shows what is in it, before and after it loads", () => {
    for (const name of ["a.html", "a.md", "a.csv", "a.ts", "a.txt"]) {
      const room = drawn(file(name));
      expect(room, name).toContain(`aria-label="${name}"`);
      expect(room.match(/"w-full\b/g), name).toHaveLength(2);
      const box = renderToStaticMarkup(
        <FileBox
          message={messageWith()}
          file={file(name)}
          seen={false}
          onDownload={() => undefined}
        />,
      );
      expect(box, name).toMatch(/^<section[^>]*class="[^"]*\bw-full\b/);
      expect(box, name).toContain(`aria-label="${name}"`);
      // The message is the frame.
      expect(box, name).not.toMatch(/w-\[(?:600|720)px\]|bg-white/);
    }
  });

  it("is a small card, or a picture's own size, for all others", () => {
    for (const one of [file("a.pdf"), file("a.docx"), file("a.zip")])
      expect(drawn(one), one.fileName).toContain("w-[360px]");
    expect(drawn(file("a.png", "image/png"))).toContain("width:320px");
  });

  it("reserves room with separate play and full screen buttons before loading video", () => {
    const wide = drawn({ ...file("clip.mp4"), width: null, height: null });
    expect(wide).toContain("width:320px");
    expect(wide).toContain("aspect-ratio:1.777");
    expect(wide).toContain('aria-haspopup="dialog"');
    expect(wide).not.toContain("<video");
    expect(wide).toMatch(
      /aria-label="Play clip.mp4[^"]*".*<\/button><button .*aria-label="Full screen clip.mp4"/,
    );
    expect(wide.match(/<button /g)).toHaveLength(2);
    expect(drawn({ ...file("clip.mov"), width: 1080, height: 1920 })).toContain(
      "width:158px",
    );
    expect(drawn(file("photo.heic"))).toContain("width:320px");
    expect(
      drawn({ ...file("photo.jpg"), width: 1080, height: 1920 }),
    ).toContain("width:135px");
  });
  it("asks the phone for a frame in the upload tray", () => {
    const item = {
      key: "v",
      name: "video.mp4",
      type: "video/mp4",
      previewUrl: "blob:clip",
      size: 500,
      status: "done",
    } as PendingUpload;
    const noop = () => {};
    const html = renderToStaticMarkup(
      <UploadTray
        items={[item]}
        onRemove={noop}
        onChoose={noop}
        onSendAsIs={noop}
      />,
    );
    expect(html).toContain("blob:clip#t=");
    expect(html).toContain('preload="metadata"');
    expect(html.toLowerCase()).toContain("playsinline");
  });
  it("tells a screen reader what it shows of a file that is made ready", () => {
    const noop = () => {};
    const said = (chosen: PendingUpload["chosen"]) => {
      const item = {
        ...{ key: "p", name: "a.jpg", type: "image/jpeg", size: 500 },
        ...{ status: "making", progress: 0, chosen },
      } as PendingUpload;
      const html = renderToStaticMarkup(
        <UploadTray
          items={[item]}
          onRemove={noop}
          onChoose={noop}
          onSendAsIs={noop}
        />,
      );
      return [heard(item), /progressbar" aria-label="([^"]*)"/.exec(html)?.[1]];
    };
    expect(said("original")).toEqual([
      "a.jpg: getting it ready",
      "Getting ready: a.jpg",
    ]);
    expect(said("small")).toEqual([
      "a.jpg: making it smaller",
      "Making smaller: a.jpg",
    ]);
  });
});

describe("a page that is opened large", () => {
  it("has no white behind a dark page, which would flash before it is drawn", () => {
    const wants = { scripts: false, internet: false, base: false };
    const stage = (dark: boolean) =>
      renderToStaticMarkup(
        <PageStage
          page={{
            html: "<p>Hi</p>",
            raw: "<p>Hi</p>",
            dark,
            wants,
            empty: false,
            is: "page",
          }}
          name="a.html"
          zoom={1}
        />,
      );
    expect(stage(true)).not.toContain("bg-white");
    expect(stage(true)).toContain("color-scheme:dark");
    // All others are black on white, as in any browser.
    expect(stage(false).match(/bg-white/g)).toHaveLength(2);
  });
});

describe("the code of a page in a message", () => {
  it("has the way back to the page in the same bar as the way there", () => {
    const code = "<p>Hi</p>";
    const html = renderToStaticMarkup(
      <OpenFile.Provider value={() => undefined}>
        <CodeBlock code={code} language="html" message={messageWith()} />
      </OpenFile.Provider>,
    );
    const bar = html.slice(html.indexOf("data-file-bar"));
    expect(
      [...bar.matchAll(/aria-label="([^"]*)"/g)].map(([, l]) => l),
    ).toEqual(["Copy the code", "Show the page", "Open large", "More"]);
    expect(html.match(/Show the page/g)).toHaveLength(
      bar.match(/Show the page/g)!.length,
    );
    expect(html).not.toContain("pc-copy-block");
  });
});

describe("what lies on top of a file", () => {
  const controls = [
    { label: "Open large", icon: null, quick: true, onSelect: () => undefined },
    { label: "Download", icon: null, onSelect: () => undefined },
  ];
  const drawn = (said: string | null = null) =>
    renderToStaticMarkup(
      <FileControls
        {...{ name: "a.html", size: "14 KB", said, controls }}
        folded={false}
      />,
    );
  const barIn = (html: string) =>
    /data-file-bar="true" class="([^"]*)"/.exec(html)?.[1].split(" ");

  it("is a bar that shows for the mouse and for the keyboard's focus", () => {
    const html = drawn();
    const bar = barIn(html);
    expect(bar).toContain("opacity-0");
    // Hidden, it takes no click from the page below it.
    expect(html).toContain('<div class="pointer-events-none absolute');
    for (const when of [
      "group-hover/file",
      "group-has-[[data-pointed]]/file",
      "group-has-[:focus-visible]/file",
    ])
      for (const what of ["opacity-100!", "pointer-events-auto!"])
        expect(bar).toContain(`${when}:${what}`);
    expect(html).toContain("a.html");
    expect(html).toContain("14 KB");
    expect(html).toContain('aria-label="Open large"');
    expect(html).not.toContain("Download");
  });

  it("stays as long as it has something to say", () => {
    const html = drawn("Copied");
    expect(barIn(html)).not.toContain("opacity-0");
    expect(html).toMatch(/role="status"[^>]*>Copied</);
  });

  it("is one button for a finger, large enough for it", () => {
    has.mouse = false;
    const html = drawn();
    expect(barIn(html)).toBeUndefined();
    expect(html.match(/<button/g)).toHaveLength(1);
    expect(html).toMatch(
      /<button[^>]*aria-label="What to do with a.html"[^>]*class="[^"]*\bh-11 w-11\b/,
    );
  });

  it("names the file in the menu of that button", () => {
    const html = renderToStaticMarkup(
      <FileMenu
        from={null as unknown as HTMLElement}
        title={{ name: "a.html", size: "14 KB" }}
        choices={controls}
        onClose={() => undefined}
      />,
    );
    expect(html).toContain('aria-label="a.html, 14 KB"');
    for (const what of ["Open large", "Download", ">14 KB<"])
      expect(html).toContain(what);
  });
});
