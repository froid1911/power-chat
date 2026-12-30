import { describe, expect, it, vi } from "vitest";
import {
  extensionOf,
  fileUrl,
  fitBox,
  formatBytes,
  nameParts,
  gifOf,
  holdFile,
  isRisky,
  plainName,
  seedFileUrl,
} from "./files.js";

describe("files in the app", () => {
  it("writes sizes the way people read them", () => {
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(8 * 1024 * 1024)).toBe("8.0 MB");
    expect(formatBytes(300 * 1024 * 1024)).toBe("300 MB");
    expect(formatBytes(1023 * 1024)).toBe("1023 KB");
    expect(formatBytes(1024 * 1024 - 1)).toBe("1.0 MB");
    expect(formatBytes(1024 ** 3 - 1)).toBe("1.0 GB");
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
    for (const type of "ppsm ppam xlam sldm msc command".split(" ")) {
      expect(isRisky(`file.${type}`), type).toBe(true);
    }
    for (const name of ["photo.png", "notes.pdf", "data.csv", "README"]) {
      expect(isRisky(name)).toBe(false);
    }
    expect(extensionOf("a.b.ZIP")).toBe("zip");
  });

  it("makes room for new files, but not with one someone looks at", async () => {
    const load = (name: string) =>
      fileUrl(name, () => Promise.resolve(new Blob([name])));
    const good = (url: string) =>
      fetch(url).then(
        (r) => r.text(),
        () => "gone",
      );
    const letGo = holdFile("shown");
    const [shown, other] = [await load("shown"), await load("other")];
    for (let i = 0; i < 125; i++) await load(`more ${i}`);
    expect(await good(shown)).toBe("shown");
    expect(await good(other)).toBe("gone");
    letGo();
    await load("one more");
    expect(await good(shown)).toBe("gone");
  });

  it("keeps few large ones", async () => {
    const photo = new Uint8Array(40 * 1024 * 1024);
    const load = (name: string) =>
      fileUrl(name, () => Promise.resolve(new Blob([photo])));
    const first = await load("photo 1");
    const second = await load("photo 2");
    await load("photo 3");
    // The address is taken back a moment later.
    await new Promise((resolve) => setTimeout(resolve));
    await expect(fetch(first)).rejects.toThrow();
    expect((await fetch(second)).ok).toBe(true);
  });

  it("keeps the ones that wait to be sent, also with large ones on show", async () => {
    const photo = new Blob([new Uint8Array(40 * 1024 * 1024)]);
    const load = (name: string) => fileUrl(name, () => Promise.resolve(photo));
    const again = await load("sent before");
    const letGo = ["on show 1", "on show 2"].map(holdFile);
    const fresh = [1, 2].map(() => URL.createObjectURL(photo));
    expect(seedFileUrl("sent before", "blob:second copy")).toBe(false);
    fresh.forEach((url, i) => seedFileUrl(`waits ${i}`, url));
    await load("on show 1");
    await load("on show 2");
    await new Promise((resolve) => setTimeout(resolve));
    for (const url of [again, ...fresh])
      expect((await fetch(url)).ok).toBe(true);
    for (const go of letGo) go();
  });

  it("has one copy of a picture that is sent while it loads", async () => {
    let come = (_: Blob) => {};
    const made = vi.spyOn(URL, "createObjectURL");
    const loading = fileUrl(
      "slow",
      () => new Promise<Blob>((resolve) => (come = resolve)),
    );
    expect(seedFileUrl("slow", "blob:own")).toBe(true);
    come(new Blob(["x"]));
    expect(await loading).toBe("blob:own");
    expect(made).not.toHaveBeenCalled();
    made.mockRestore();
  });
});

describe("a file name in two parts", () => {
  it("keeps the ending of a long one apart, which a short line then shows", () => {
    expect(nameParts("holiday-in-the-mountains-2026-final.png")).toEqual([
      "holiday-in-the-mountains-2026",
      "-final.png",
    ]);
    expect(nameParts("a-long-name-with-🙂🙂.jpeg", 6)).toEqual([
      "a-long-name-with-🙂",
      "🙂.jpeg",
    ]);
  });
  it("leaves a short one whole", () => {
    expect(nameParts("photo.jpg")).toEqual(["photo.jpg", ""]);
  });
});

it("sees a program behind dots, spaces and letters that turn names around", () => {
  for (const name of [
    ...["setup.exe.", "setup.exe . .", "setup.exe\u202e", "in\u202efdp.exe"],
    ...[".exe", " .exe"],
  ])
    expect(isRisky(name), name).toBe(true);
  expect(extensionOf("notes.")).toBe("");
  expect(plainName("invoice\u202efdp.exe")).toBe("invoicefdp.exe");
});
