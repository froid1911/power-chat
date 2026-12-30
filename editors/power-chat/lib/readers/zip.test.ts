import { describe, expect, it } from "vitest";
import { makeZip } from "./samples.js";
import { isZip, openZip, partsOf, tidyPath, unpack } from "./zip.js";

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const MB = 1024 * 1024;

describe("a ZIP file", () => {
  const zip = openZip(
    makeZip({
      "readme.md": "# Hello",
      "docs/": "",
      "docs/plan.txt": "a plan ".repeat(100),
      "stored.bin": { content: "as it is", method: 0 },
      "Übersicht.txt": "ü",
    }),
  );

  it("lists its files, folders left out", () => {
    expect(zip.entries.map(({ path, size }) => [path, size])).toEqual([
      ["readme.md", 7],
      ["docs/plan.txt", 700],
      ["stored.bin", 8],
      ["Übersicht.txt", 2],
    ]);
  });

  it("unpacks them", async () => {
    expect(text(await unpack(zip, "readme.md", MB))).toBe("# Hello");
    expect(text(await unpack(zip, "stored.bin", MB))).toBe("as it is");
    expect(await unpack(zip, "docs/plan.txt", MB)).toHaveLength(700);
  });

  it("finds its list behind a long comment", () => {
    const bytes = makeZip({ "a.txt": "a" });
    const longer = new Uint8Array(bytes.length + 60_000).fill(65);
    longer.set(bytes);
    expect(openZip(longer).entries).toHaveLength(1);
  });

  it("finds its list where only the larger end record says the place", () => {
    const bytes = makeZip({ "a.txt": "a", "b.txt": "b" });
    const end = bytes.length - 22;
    const list = new DataView(bytes.buffer).getUint32(end + 16, true);
    const large = (place: number, record = end) => {
      const longer = new Uint8Array(bytes.length + 76);
      longer.set(bytes.subarray(0, end));
      longer.set(bytes.subarray(end), end + 76);
      const view = new DataView(longer.buffer);
      view.setUint32(end, 0x06064b50, true);
      view.setBigUint64(end + 48, BigInt(place), true);
      view.setUint32(end + 56, 0x07064b50, true);
      view.setBigUint64(end + 64, BigInt(record), true);
      view.setUint32(end + 76 + 16, 0xffffffff, true);
      return longer;
    };
    expect(openZip(large(list)).entries.map(({ path }) => path)).toEqual([
      ...["a.txt", "b.txt"],
    ]);
    // Places that aren't in the file.
    for (const wrong of [large(2 ** 60), large(list, 2 ** 60), large(list, 0)])
      expect(() => openZip(wrong)).toThrow(/damaged/);
  });

  it("reads names from before UTF-8", () => {
    const rawName = Uint8Array.from([0x9a, 0x62, 0x65, 0x72, 0x2e, 0x6d, 0x64]);
    const old = openZip(makeZip({ x: { content: "a", rawName } }));
    expect(old.entries[0].path).toBe("Über.md");
  });

  it("knows an empty one, and one that isn't a ZIP", () => {
    expect(openZip(makeZip({})).entries).toEqual([]);
    expect(isZip(makeZip({}))).toBe(true);
    expect(isZip(new TextEncoder().encode("PKZIP is a program"))).toBe(false);
  });
});

describe("a hostile or broken ZIP file", () => {
  it("stops unpacking where it gets too large, whatever the file says", async () => {
    const bomb = openZip(
      makeZip({
        "small.txt": { content: new Uint8Array(20 * MB), says: { size: 10 } },
      }),
    );
    expect(bomb.entries[0].size).toBe(10);
    expect(bomb.bytes.length).toBeLessThan(30_000);
    await expect(unpack(bomb, "small.txt", MB)).rejects.toThrow(/too much/);
    // Where the beginning is enough, that is what one gets.
    expect(await unpack(bomb, "small.txt", MB, "cut")).toHaveLength(MB);
  });

  it("counts all parts of an Office file together", async () => {
    const parts = openZip(
      makeZip({
        a: new Uint8Array(50 * MB),
        b: new Uint8Array(50 * MB),
        c: new Uint8Array(50 * MB),
      }),
    );
    await expect(partsOf(parts, () => true)).rejects.toThrow(/too much/);
    const two = await partsOf(parts, (path) => path !== "c");
    expect([...two.keys()]).toEqual(["a", "b"]);
  });

  it("shares what is left among the parts that may end early", async () => {
    const parts = openZip(
      makeZip({
        sheet1: new Uint8Array(70 * MB),
        sheet2: new Uint8Array(70 * MB),
        sheet3: new Uint8Array(MB),
        sheet4: new Uint8Array(20 * MB),
        styles: new Uint8Array(8 * MB),
      }),
    );
    const read = await partsOf(
      parts,
      () => true,
      (path) => path.startsWith("sheet"),
    );
    const sizes = [...read].map(([path, { length }]) => [path, length / MB]);
    expect(Object.fromEntries(sizes)).toEqual({
      styles: 8,
      sheet3: 1,
      sheet4: 20,
      sheet1: 49.5,
      sheet2: 49.5,
    });
  });

  it("says that a file is damaged", async () => {
    const whole = makeZip({ "a.txt": "some text ".repeat(50) });
    expect(() => openZip(whole.subarray(0, whole.length - 30))).toThrow(
      /damaged/,
    );
    expect(() => openZip(new Uint8Array(0))).toThrow(/damaged/);
    // The packed bytes themselves are spoiled.
    const spoiled = whole.slice();
    spoiled.fill(255, 36, 44);
    await expect(unpack(openZip(spoiled), "a.txt", MB)).rejects.toThrow(
      /damaged/,
    );
    // It is said to be longer than the whole archive.
    const longer = makeZip({
      "a.txt": { content: "a", says: { packedSize: 5000 } },
    });
    await expect(unpack(openZip(longer), "a.txt", MB)).rejects.toThrow(
      /damaged/,
    );
  });

  it("asks nobody for a password, and says why", async () => {
    const locked = openZip(makeZip({ "a.txt": { content: "a", flags: 1 } }));
    expect(locked.entries[0].locked).toBe(true);
    await expect(unpack(locked, "a.txt", MB)).rejects.toThrow(/password/);
  });

  it("knows only the usual way to pack", async () => {
    const odd = openZip(makeZip({ "a.txt": { content: "a", method: 14 } }));
    await expect(unpack(odd, "a.txt", MB)).rejects.toThrow(/can't read/);
  });

  it("shows no path that leads out of the archive", () => {
    expect(tidyPath("../../etc/passwd")).toBe("etc/passwd");
    expect(tidyPath("/etc//passwd")).toBe("etc/passwd");
    expect(tidyPath("a\\b\\.\\c.txt")).toBe("a/b/c.txt");
  });
});
