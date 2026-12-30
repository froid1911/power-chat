import { describe, expect, it } from "vitest";
import {
  attachmentsOf,
  blockedFileTypes,
  extensionOf,
  CallBudget,
  fileHeaders,
  gifCallsPerHour,
  gifsOf,
  isGiphyMedia,
  maxFileBytes,
  normalizeGifQuery,
  parseAttachments,
} from "./attachments.js";

const REF = `attachment://v1:${"ab".repeat(32)}`;
const file = (over: Record<string, unknown> = {}) => ({
  id: "f1",
  ref: REF,
  fileName: " cat.png ",
  mimeType: "IMAGE/PNG",
  sizeBytes: 1000,
  width: 640,
  height: 480,
  ...over,
});

describe("files a client sends", () => {
  it("accepts up to ten valid files, tidied", () => {
    expect(parseAttachments(JSON.stringify([file()]))).toEqual([
      {
        id: "f1",
        file: REF,
        fileName: "cat.png",
        mimeType: "image/png",
        sizeBytes: 1000,
        width: 640,
        height: 480,
      },
    ]);
    expect(parseAttachments(undefined)).toEqual([]);
    expect(parseAttachments("")).toEqual([]);
  });

  it.each([
    ["not JSON", "{", /valid JSON/],
    ["not a list", "{}", /a list/],
    [
      "eleven files",
      JSON.stringify(
        Array.from({ length: 11 }, (_, i) => file({ id: `f${i}` })),
      ),
      /at most 10/,
    ],
    ["a repeated id", JSON.stringify([file(), file()]), /own id/],
    [
      "a bad reference",
      JSON.stringify([file({ ref: "attachment://v1:xyz" })]),
      /reference/,
    ],
    ["no name", JSON.stringify([file({ fileName: " " })]), /name/],
    [
      "no media type",
      JSON.stringify([file({ mimeType: "png" })]),
      /media type/,
    ],
    ["a fractional size", JSON.stringify([file({ sizeBytes: 1.5 })]), /size/],
    ["a zero width", JSON.stringify([file({ width: 0 })]), /whole pixels/],
  ])("refuses %s", (_label, json, message) => {
    expect(() => parseAttachments(json)).toThrow(message);
  });

  it("refuses a file over the size limit", () => {
    expect(() =>
      parseAttachments(
        JSON.stringify([file({ sizeBytes: 2_000_000 })]),
        1_000_000,
      ),
    ).toThrow(/larger than 1 MB/);
    expect(maxFileBytes({})).toBe(8 * 1024 * 1024);
    expect(maxFileBytes({ POWER_CHAT_MAX_FILE_MB: "100" })).toBe(
      100 * 1024 * 1024,
    );
  });

  it("has a size limit that the API can say, whatever was set", () => {
    const limit = (mb: string) => maxFileBytes({ POWER_CHAT_MAX_FILE_MB: mb });
    expect(limit("1.1")).toBe(1_153_433);
    expect(limit("2047")).toBe(2047 * 1024 * 1024);
    // The largest whole number in GraphQL.
    expect(limit("2048")).toBe(2_147_483_647);
    expect(limit("5000")).toBe(2_147_483_647);
  });

  it("refuses the file types this server blocks", () => {
    const types = blockedFileTypes({
      POWER_CHAT_BLOCKED_FILE_TYPES: ".EXE, msi bat",
    });
    expect(types).toEqual(["exe", "msi", "bat"]);
    expect(() =>
      parseAttachments(
        JSON.stringify([file({ fileName: "setup.EXE" })]),
        1e9,
        types,
      ),
    ).toThrow(/\.exe files can't be sent here/);
    expect(parseAttachments(JSON.stringify([file()]), 1e9, types)).toHaveLength(
      1,
    );
    expect(blockedFileTypes({})).toEqual([]);
    expect(extensionOf("archive.tar.GZ")).toBe("gz");
    expect(extensionOf(".bashrc")).toBe("");
  });

  it("sees through names that hide what a file is", () => {
    const named = (fileName: string, blocked: string[] = []) =>
      parseAttachments(JSON.stringify([file({ fileName })]), 1e9, blocked)[0]
        .fileName;
    expect(named("invoice\u202efdp.exe")).toBe("invoicefdp.exe");
    for (const name of ["setup.exe.", "setup.exe .", "\u202esetup.exe\u200f"])
      expect(() => named(name, ["exe"]), name).toThrow(/can't be sent/);
    for (const name of [".exe", " .EXE", ".exe."])
      expect(() => named(name, ["exe"]), name).toThrow(/^\.exe files can't/);
    expect(named(".bashrc", ["exe"])).toBe(".bashrc");
    expect(() => named("\u202e")).toThrow(/name of 1 to 255/);
    // One that was sent before, or put into the document past this API.
    const kept = JSON.stringify([{ id: "f1", fileName: "a\u202efdp.exe" }]);
    expect(attachmentsOf(kept)[0].fileName).toBe("afdp.exe");
  });

  it("reads what the index keeps, and nothing from bad data", () => {
    expect(attachmentsOf(null)).toEqual([]);
    expect(attachmentsOf("not json")).toEqual([]);
    expect(attachmentsOf('[{"id":"f1"}]')).toEqual([{ id: "f1" }]);
  });
});

describe("serving a file", () => {
  const dto = (mimeType: string, fileName = "a.bin") => ({
    id: "f1",
    ref: REF,
    fileName,
    mimeType,
    sizeBytes: 10,
    width: null,
    height: null,
  });

  it("shows plain images, video and audio in the page", () => {
    for (const type of ["image/png", "image/gif", "video/mp4", "audio/mpeg"]) {
      const headers = fileHeaders(dto(type));
      expect(headers["content-type"]).toBe(type);
      expect(headers["content-disposition"]).toMatch(/^inline;/);
    }
  });

  it("makes everything else, HTML and SVG included, a download of opaque bytes", () => {
    for (const type of ["text/html", "image/svg+xml", "application/pdf"]) {
      const headers = fileHeaders(dto(type));
      expect(headers["content-type"]).toBe("application/octet-stream");
      expect(headers["content-disposition"]).toMatch(/^attachment;/);
      expect(headers["x-content-type-options"]).toBe("nosniff");
      expect(headers["content-security-policy"]).toContain("sandbox");
    }
  });

  it("names the file safely, with the full name for browsers that read it", () => {
    const headers = fileHeaders(
      dto("application/pdf", 'Plan "Q1" – ünïcode.pdf'),
    );
    expect(headers["content-disposition"]).toBe(
      `attachment; filename="Plan _Q1_ _ _n_code.pdf"; filename*=UTF-8''${encodeURIComponent('Plan "Q1" – ünïcode.pdf')}`,
    );
  });
});

describe("GIFs", () => {
  const giphy = (id: string, host = "media1.giphy.com") => ({
    id,
    title: ` ${id} gif `,
    images: {
      downsized_medium: {
        url: `https://${host}/media/${id}/giphy.gif`,
        width: "480",
        height: "270",
      },
      fixed_width: {
        url: `https://${host}/media/${id}/200w.gif`,
        width: "200",
        height: "113",
      },
    },
  });

  it("keeps the GIFs with Giphy renditions", () => {
    expect(
      gifsOf({ data: [giphy("a"), { id: "b" }, giphy("c", "evil.example")] }),
    ).toEqual([
      {
        id: "a",
        title: "a gif",
        url: "https://media1.giphy.com/media/a/giphy.gif",
        previewUrl: "https://media1.giphy.com/media/a/200w.gif",
        width: 480,
        height: 270,
      },
    ]);
    expect(gifsOf(null)).toEqual([]);
  });

  it("embeds only Giphy's media hosts over https", () => {
    expect(isGiphyMedia("https://media.giphy.com/media/x/giphy.gif")).toBe(
      true,
    );
    expect(isGiphyMedia("https://i.giphy.com/x.webp")).toBe(true);
    expect(isGiphyMedia("http://media.giphy.com/x.gif")).toBe(false);
    expect(isGiphyMedia("https://giphy.com.evil.example/x.gif")).toBe(false);
    expect(isGiphyMedia("not a url")).toBe(false);
  });

  it("counts one search for the same words, however typed", () => {
    expect(normalizeGifQuery("  Happy   Dance ")).toBe("happy dance");
  });

  it("spends at most the hour's calls, and waits out a refusal", () => {
    let now = 0;
    const budget = new CallBudget(2, () => now);
    expect(budget.take()).toBe(true);
    now = 10 * 60_000;
    expect(budget.take()).toBe(true);
    expect(budget.take()).toBe(false);
    expect(budget.waitMs()).toBe(50 * 60_000);
    now = 61 * 60_000;
    expect(budget.take()).toBe(true);
    budget.block();
    expect(budget.take()).toBe(false);
    expect(budget.waitMs()).toBe(60 * 60_000);
    expect(gifCallsPerHour({})).toBe(100);
    expect(gifCallsPerHour({ GIPHY_MAX_CALLS_PER_HOUR: "500" })).toBe(500);
  });
});
