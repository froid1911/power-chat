import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { openArchive } from "./archive.js";
import { makeTar, makeZip } from "./samples.js";

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const own = (bytes: Uint8Array) => Uint8Array.from(bytes);
const MB = 1024 * 1024;

describe("an archive", () => {
  const long = `${"folder/".repeat(20)}file.txt`;

  it("lists and unpacks a ZIP", async () => {
    const { list, take } = await openArchive(
      makeZip({ "a.txt": "A" }),
      "a.zip",
    );
    expect(list).toEqual({
      is: "archive",
      entries: [{ path: "a.txt", size: 1, locked: false }],
      cut: false,
    });
    expect(text(await take("a.txt", MB))).toBe("A");
  });

  it("lists and unpacks a tar, packed or not", async () => {
    const tar = makeTar({ "a.txt": "A", "b/": "", [long]: "B".repeat(600) });
    for (const file of [tar, own(gzipSync(tar))]) {
      const { list, take } = await openArchive(file, "all.tar.gz");
      expect(list.entries).toEqual([
        { path: "a.txt", size: 1, locked: false },
        { path: long, size: 600, locked: false },
      ]);
      expect(text(await take("a.txt", MB))).toBe("A");
      expect(await take(long, MB)).toHaveLength(600);
    }
  });

  it("knows a file that was packed alone", async () => {
    const { list, take } = await openArchive(
      own(gzipSync("one line")),
      "server.log.gz",
    );
    expect(list.entries).toEqual([
      { path: "server.log", size: 8, locked: false },
    ]);
    expect(text(await take("server.log", MB))).toBe("one line");
  });

  it("stops where a file gets too large", async () => {
    const bomb = own(gzipSync(new Uint8Array(20 * MB)));
    const { take } = await openArchive(bomb, "a.gz");
    await expect(take("a", MB)).rejects.toThrow(/too much/);
    const tar = await openArchive(makeTar({ a: "x".repeat(2000) }), "a.tar");
    await expect(tar.take("a", 100)).rejects.toThrow(/too much/);
  });

  it("says what is wrong", async () => {
    await expect(
      openArchive(new TextEncoder().encode("hello"), "a.zip"),
    ).rejects.toThrow(/isn't an archive/);
    await expect(openArchive(new Uint8Array(0), "a.zip")).rejects.toThrow(
      /isn't an archive/,
    );
    const half = own(gzipSync("some words ".repeat(5000)).subarray(0, 60));
    const { take } = await openArchive(half, "a.gz");
    await expect(take("a", MB)).rejects.toThrow(/damaged/);
  });
});

it("has the later one of two files with the same name, as unpacking has", async () => {
  const [one, two] = ["old", "new"].map((text) => makeTar({ "a.txt": text }));
  // The first without the empty blocks that end it.
  const both = Uint8Array.from([...one.slice(0, 1024), ...two]);
  const { list, take } = await openArchive(both, "a.tar");
  expect(list.entries).toHaveLength(1);
  expect(text(await take("a.txt", MB))).toBe("new");
});

it("takes the letters out of a name that turn it around", async () => {
  const { list } = await openArchive(
    makeZip({ "invoice\u202efdp.exe": "A" }),
    "a.zip",
  );
  expect(list.entries[0].path).toBe("invoicefdp.exe");
});

it("doesn't take the time in GNU's own header for a folder", async () => {
  // Where others have the folder of a long path, GNU may have a time.
  const withMark = (mark: string, there: string) => {
    const tar = makeTar({ "a.txt": "A" });
    tar.set(new TextEncoder().encode(mark), 257);
    tar.set(new TextEncoder().encode(there), 345);
    return openArchive(tar, "a.tar");
  };
  const gnu = await withMark("ustar  \0", "15315125134\x0015315125134");
  expect(gnu.list.entries[0].path).toBe("a.txt");
  const posix = await withMark("ustar\x0000", "some/folder");
  expect(posix.list.entries[0].path).toBe("some/folder/a.txt");
});

it("doesn't call a file damaged that only lies too far back", async () => {
  const tar = makeTar({ "a.txt": "A", "dump.sql": "x".repeat(193 * MB) });
  const { list, take } = await openArchive(
    own(gzipSync(tar, { level: 1 })),
    "all.tgz",
  );
  expect(list.cut).toBe(true);
  expect(list.entries).toHaveLength(2);
  expect(text(await take("a.txt", MB))).toBe("A");
  await expect(take("dump.sql", 64 * MB)).rejects.toThrow(/too much/);
  const half = makeTar({ a: "x".repeat(5000) }).slice(0, 2000);
  for (const file of [half, own(gzipSync(half))]) {
    const really = await openArchive(file, "a.tar");
    await expect(really.take("a", MB)).rejects.toThrow(/damaged/);
  }
});
