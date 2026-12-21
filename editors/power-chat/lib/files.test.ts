import { describe, expect, it } from "vitest";
import { extensionOf, fitBox, formatBytes, gifOf, isRisky } from "./files.js";

describe("files in the app", () => {
  it("writes sizes the way people read them", () => {
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(8 * 1024 * 1024)).toBe("8.0 MB");
    expect(formatBytes(300 * 1024 * 1024)).toBe("300 MB");
  });

  it("shows a message as a GIF only when it is one Giphy link", () => {
    const url = "https://media2.giphy.com/media/abc/giphy.gif";
    expect(gifOf(` ${url} `)).toBe(url);
    expect(gifOf(`look ${url}`)).toBeNull();
    expect(gifOf("https://example.com/cat.gif")).toBeNull();
  });

  it("fits a picture in its box without enlarging it", () => {
    expect(fitBox(1600, 900, 400, 320)).toEqual({ width: 400, height: 225 });
    expect(fitBox(100, 50, 400, 320)).toEqual({ width: 100, height: 50 });
    expect(fitBox(null, null, 400, 320)).toEqual({ width: 400, height: 240 });
  });

  it("asks before downloading files that run code", () => {
    for (const name of ["setup.exe", "run.PS1", "invoice.docm", "app.dmg"]) {
      expect(isRisky(name)).toBe(true);
    }
    for (const name of ["photo.png", "notes.pdf", "data.csv", "README"]) {
      expect(isRisky(name)).toBe(false);
    }
    expect(extensionOf("a.b.ZIP")).toBe("zip");
  });
});
