import { crc32, gzipSync, inflateRawSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openArchive } from "./archive.js";
import { makeTar, makeZip } from "./samples.js";
import { MOST_ENTRIES } from "./zip.js";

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

it("says that a ZIP goes on only where it does", async () => {
  const listOf = async (count: number, twice = false) => {
    const files = Array.from({ length: count }, (_, i) => [
      `${i}`,
      {
        content: "",
        method: 0,
        rawName: new TextEncoder().encode(`${twice && i === 1 ? 0 : i}.txt`),
      },
    ]);
    const zip = makeZip(Object.fromEntries(files));
    return (await openArchive(zip, "a.zip")).list;
  };
  expect((await listOf(MOST_ENTRIES)).cut).toBe(false);
  expect((await listOf(MOST_ENTRIES + 1)).cut).toBe(true);
  const merged = await listOf(MOST_ENTRIES + 1, true);
  expect(merged.entries).toHaveLength(MOST_ENTRIES - 1);
  expect(merged.cut).toBe(true);
});

it("says that a tar goes on only where it does", async () => {
  const cutOf = async (count: number) => {
    const files = Array.from({ length: count }, (_, i) => [`${i}.txt`, ""]);
    const tar = makeTar({ ...Object.fromEntries(files), "last/": "" });
    const { list } = await openArchive(tar, "a.tar");
    expect(list.entries).toHaveLength(MOST_ENTRIES);
    return list.cut;
  };
  expect(await cutOf(MOST_ENTRIES)).toBe(false);
  expect(await cutOf(MOST_ENTRIES + 1)).toBe(true);
});

it("lists the files of a tar that goes on with something damaged", async () => {
  const files = Array.from({ length: MOST_ENTRIES + 1 }, (_, i) => [
    `${i}.txt`,
    "",
  ]);
  const tar = makeTar(Object.fromEntries(files));
  // The size of the last one: each empty file is one block of 512.
  tar.set(new TextEncoder().encode("?".repeat(11)), MOST_ENTRIES * 512 + 124);
  const { list } = await openArchive(tar, "a.tar");
  expect(list.entries).toHaveLength(MOST_ENTRIES);
  expect(list.cut).toBe(true);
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
  // Nobody looked behind it: there may be nothing more.
  expect(list.cut).toBe("perhaps");
  expect(list.entries).toHaveLength(2);
  expect(text(await take("a.txt", MB))).toBe("A");
  await expect(take("dump.sql", 64 * MB)).rejects.toThrow(/too much/);
  const half = makeTar({ a: "x".repeat(5000) }).slice(0, 2000);
  for (const file of [half, own(gzipSync(half))]) {
    const really = await openArchive(file, "a.tar");
    await expect(really.take("a", MB)).rejects.toThrow(/damaged/);
  }
});

/**
 * Browsers' unpacker of gzips. Node's goes on with a second one by itself;
 * these refuse it, and drop what the same step had brought.
 */
class BrowsersUnpacker {
  static made = 0;
  readable: ReadableStream<Uint8Array>;
  writable: WritableStream<Uint8Array>;
  constructor() {
    BrowsersUnpacker.made++;
    let packed = Buffer.alloc(0);
    let given = 0;
    let left = 0;
    const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>({
      transform(step, controller) {
        packed = Buffer.concat([packed, step]);
        // What gzipSync writes has ten bytes before the content.
        const { buffer, engine } = inflateRawSync(packed.subarray(10), {
          finishFlush: 2,
          info: true,
        }) as unknown as { buffer: Buffer; engine: { bytesWritten: number } };
        const end = 10 + engine.bytesWritten;
        left = packed.length - end;
        if (left > 8) throw new TypeError("Junk after the end");
        if (left === 8 && packed.readUInt32LE(end) !== crc32(buffer))
          throw new TypeError("Another sum");
        for (; given < buffer.length; given += 16_384)
          controller.enqueue(own(buffer.subarray(given, given + 16_384)));
        given = buffer.length;
      },
      flush() {
        if (left !== 8) throw new TypeError("Without an end");
      },
    });
    this.readable = readable;
    this.writable = writable;
  }
}

describe("a gzip of several, one after the other", () => {
  beforeEach(() => {
    BrowsersUnpacker.made = 0;
    vi.stubGlobal("DecompressionStream", BrowsersUnpacker);
  });
  afterEach(() => void vi.unstubAllGlobals());

  const joined = (...parts: Array<string | Uint8Array>) =>
    own(Buffer.concat(parts.map((part) => gzipSync(part))));

  it("is one file", async () => {
    const long = "some words ".repeat(50_000);
    const { list, take } = await openArchive(
      joined("Monday\n", long, "", "Tuesday\n"),
      "server.log.gz",
    );
    const all = `Monday\n${long}Tuesday\n`;
    expect(list.entries).toEqual([
      { path: "server.log", size: all.length, locked: false },
    ]);
    expect(text(await take("server.log", MB))).toBe(all);
    await expect(take("server.log", 1000)).rejects.toThrow(/too much/);
  });

  it.each([3, 19])("opens on every system, made on %i", async (system) => {
    const parts = ["Monday\n", "Tuesday\n"].map((part) => {
      const packed = gzipSync(part);
      packed[9] = system;
      return packed;
    });
    const { take } = await openArchive(own(Buffer.concat(parts)), "log.gz");
    expect(text(await take("log", MB))).toBe("Monday\nTuesday\n");
  });

  it("can be a tar", async () => {
    const tar = makeTar({ "a.txt": "A", "b.txt": "B".repeat(3000) });
    const { list, take } = await openArchive(
      joined(tar.slice(0, 100), tar.slice(100, 2000), tar.slice(2000)),
      "all.tar.gz",
    );
    expect(list.entries.map(({ path }) => path)).toEqual(["a.txt", "b.txt"]);
    expect(await take("b.txt", MB)).toHaveLength(3000);
  });

  it("isn't one that only has others in it", async () => {
    const inner = gzipSync("inner");
    const outer = gzipSync(Buffer.concat([inner, inner]), { level: 0 });
    const { list, take } = await openArchive(own(outer), "a.bin.gz");
    expect(list.entries[0].size).toBe(inner.length * 2);
    expect(await take("a.bin", MB)).toHaveLength(inner.length * 2);
  });

  it("is damaged when its last one is", async () => {
    const half = joined("Monday\n", "some words ".repeat(5000)).slice(0, -20);
    await expect(
      openArchive(half, "a.gz").then(({ take }) => take("a", MB)),
    ).rejects.toThrow(/damaged/);
    const heads = Uint8Array.from([0x1f, 0x8b, ...gzipSync("a").slice(0, 12)]);
    await expect(openArchive(heads, "a.gz")).rejects.toThrow(/damaged/);
    const sum = joined("Monday\n", "Tuesday\n", "Friday\n");
    sum[gzipSync("Monday\n").length - 6] ^= 1;
    await expect(openArchive(sum, "a.gz")).rejects.toThrow(/damaged/);
  });

  it("says that there is too much, not that it is damaged", async () => {
    const part = "x".repeat(10 * MB);
    const log = await openArchive(
      joined(...Array<string>(20).fill(part)),
      "server.log.gz",
    );
    expect(log.list.entries[0].size).toBe(192 * MB);
    await expect(log.take("server.log", 64 * MB)).rejects.toThrow(/too much/);

    const tar = makeTar({ "a.txt": "A", "dump.sql": part.repeat(20) });
    const parts = Array.from({ length: 21 }, (_, i) =>
      tar.subarray(i * 10 * MB, (i + 1) * 10 * MB),
    );
    const { list, take } = await openArchive(joined(...parts), "all.tgz");
    expect(list.cut).toBe("perhaps");
    expect(text(await take("a.txt", MB))).toBe("A");
    await expect(take("dump.sql", 64 * MB)).rejects.toThrow(/too much/);
  });

  it("is unpacked once, however many they are", async () => {
    const lines = Array.from({ length: 300 }, (_, i) => `line ${i}\n`);
    const { take } = await openArchive(joined(...lines), "server.log.gz");
    expect(text(await take("server.log", MB))).toBe(lines.join(""));
    // Some are read before, to see whether it is a tar.
    expect(BrowsersUnpacker.made).toBeLessThan(400);
  });
});
