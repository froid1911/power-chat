/** Archives as a list of files: ZIP, and tar and gzip as they come from Unix. */
import { BROKEN, TOO_LARGE, Unreadable } from "./unreadable.js";
import {
  type Entry,
  inflate,
  isZip,
  MOST_ENTRIES,
  nameOf,
  openZip,
  tidyPath,
  unpack,
} from "./zip.js";

export type { Entry };
export type Archive = {
  is: "archive";
  entries: Entry[];
  /** There are more files in it than these, or nobody looked further. */
  cut: boolean | "perhaps";
};
type Opened = {
  list: Archive;
  /** The bytes of a file in it, up to `most`. */
  take: (path: string, most: number) => Promise<Uint8Array<ArrayBuffer>>;
};

/** What a packed tar may become, to look for its files. */
const MOST_UNPACKED = 192 * 1024 * 1024;
const BLOCK = 512;

const isGzip = (bytes: Uint8Array) => bytes[0] === 0x1f && bytes[1] === 0x8b;

/** Text in a field of a tar's header, up to its first empty byte. */
function field(bytes: Uint8Array, from: number, length: number): string {
  const all = bytes.subarray(from, from + length);
  const end = all.indexOf(0);
  return nameOf(end === -1 ? all : all.subarray(0, end));
}

const isTar = (bytes: Uint8Array) => field(bytes, 257, 5) === "ustar";

/** GNU's own format has a time where the others have the folder of a long path. */
const isGnu = (bytes: Uint8Array) => field(bytes, 257, 7) === "ustar  ";

type Place = Entry & { at: number };

/** `short`: it goes on after these bytes. */
function filesInTar(
  bytes: Uint8Array,
  short: boolean,
): { files: Place[]; cut: Archive["cut"] } {
  const files: Place[] = [];
  // A long name comes before the file it is for, as a file of its own.
  let longName: string | null = null;
  let at = 0;
  while (at + BLOCK <= bytes.length && bytes[at] !== 0) {
    const size = Number.parseInt(field(bytes, at + 124, 12).trim() || "0", 8);
    if (!(size >= 0)) {
      // What is listed by now is good, whatever comes after it.
      if (files.length >= MOST_ENTRIES) return { files, cut: true };
      throw new Unreadable(BROKEN);
    }
    const type = String.fromCharCode(bytes[at + 156]);
    const from = at + BLOCK;
    if (type === "L") longName = field(bytes, from, size);
    else if (type === "x") {
      const said = nameOf(bytes.subarray(from, from + size));
      longName = /(?:^|\n)\d+ path=([^\n]*)/.exec(said)?.[1] ?? longName;
    } else {
      const header = bytes.subarray(at, from);
      const folder =
        isTar(header) && !isGnu(header) ? field(header, 345, 155) : "";
      const name =
        longName ?? `${folder && `${folder}/`}${field(bytes, at, 100)}`;
      longName = null;
      const path = tidyPath(name);
      if ((type === "0" || type === "\0") && path && !name.endsWith("/")) {
        if (files.length >= MOST_ENTRIES) return { files, cut: true };
        files.push({ path, size, locked: false, at: from });
      }
    }
    at = from + Math.ceil(size / BLOCK) * BLOCK;
  }
  // Of two with the same name, the later one is what comes out in the end.
  const last = new Map(files.map((file) => [file.path, file]));
  const unseen = at > bytes.length || (short && at + BLOCK > bytes.length);
  return { files: [...last.values()], cut: unseen && "perhaps" };
}

function openTar(bytes: Uint8Array<ArrayBuffer>, short: boolean): Opened {
  const found = filesInTar(bytes, short);
  return {
    list: {
      is: "archive",
      entries: found.files.map(({ path, size }) => ({
        path,
        size,
        locked: false,
      })),
      cut: found.cut,
    },
    take: (path, most) => {
      const file = found.files.find((each) => each.path === path);
      if (!file) return Promise.reject(new Unreadable(BROKEN));
      // It was us who left out its end, or it was never there.
      if (file.at + file.size > bytes.length)
        return Promise.reject(new Unreadable(short ? TOO_LARGE : BROKEN));
      if (file.size > most) return Promise.reject(new Unreadable(TOO_LARGE));
      return Promise.resolve(bytes.slice(file.at, file.at + file.size));
    },
  };
}

/** No gzip is shorter: what is at its beginning and at its end. */
const SHORTEST = 18;
const STEP = 64 * 1024;

/** Where between these a gzip may begin, or `to` if none does. */
function startIn(bytes: Uint8Array, from: number, to: number): number {
  const part = bytes.subarray(from, to);
  for (let i = part.indexOf(0x1f); i !== -1; i = part.indexOf(0x1f, i + 1)) {
    const at = from + i;
    if (
      bytes[at + 1] === 0x8b &&
      bytes[at + 2] === 8 &&
      bytes[at + 3] < 32 &&
      [0, 2, 4].includes(bytes[at + 8]) &&
      // The system it was made on. A Mac writes 19, which no standard names.
      (bytes[at + 9] < 14 || [19, 255].includes(bytes[at + 9]))
    )
      return at;
  }
  return to;
}

/** How large the gzip that ends here is unpacked, as it says itself. */
const sizeBefore = (bytes: Uint8Array, end: number) =>
  new DataView(bytes.buffer, bytes.byteOffset).getUint32(end - 4, true);

type Unpacked = { parts: Uint8Array<ArrayBuffer>[]; length: number };

/**
 * Unpacks one of several gzips that follow each other, and says where it ends.
 * The browser's unpacker refuses the next one, but only after all before that
 * step was read. So a step ends wherever a gzip may begin, and the refused one
 * is where this one ended, if it is as large as it says.
 */
async function unpackOne(
  bytes: Uint8Array<ArrayBuffer>,
  from: number,
  most: number,
  into: Unpacked,
): Promise<number> {
  const { readable, writable } = new DecompressionStream("gzip");
  const writer = writable.getWriter();
  const before = into.length;
  let at = from;
  const write = async () => {
    while (at < bytes.length) {
      const to = startIn(bytes, at + 1, Math.min(at + STEP, bytes.length));
      await writer.write(bytes.subarray(at, to));
      at = to;
    }
    await writer.close();
  };
  // What goes wrong in it, the reader is told too.
  void write().catch(() => undefined);
  const reader = readable.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return bytes.length;
      into.parts.push(value);
      into.length += value.length;
      if (into.length > most) {
        void reader.cancel().catch(() => undefined);
        return at;
      }
    }
  } catch {
    const ended =
      at > from &&
      at < bytes.length &&
      sizeBefore(bytes, at) === into.length - before;
    if (!ended) throw new Unreadable(BROKEN);
    return at;
  }
}

/** Unpacks several gzips that follow each other, up to `most` bytes. */
async function gunzipAll(
  bytes: Uint8Array<ArrayBuffer>,
  most: number,
): Promise<Uint8Array<ArrayBuffer>> {
  const all: Unpacked = { parts: [], length: 0 };
  for (let at = 0; at < bytes.length && all.length <= most;)
    at = await unpackOne(bytes, at, most, all);
  const whole = await new Blob(all.parts).arrayBuffer();
  return new Uint8Array(whole, 0, Math.min(all.length, most));
}

/** Opens an archive; `name` is its own, for a file that was packed alone. */
export async function openArchive(
  bytes: Uint8Array<ArrayBuffer>,
  name: string,
): Promise<Opened> {
  if (isZip(bytes)) {
    const zip = openZip(bytes);
    return {
      list: {
        is: "archive",
        entries: zip.entries.map(({ path, size, locked }) => ({
          path,
          size,
          locked,
        })),
        cut: zip.cut,
      },
      take: (path, most) => unpack(zip, path, most),
    };
  }
  if (isTar(bytes)) return openTar(bytes, false);
  if (!isGzip(bytes))
    throw new Unreadable("This isn't an archive, whatever its name says.");
  const several = startIn(bytes, SHORTEST, bytes.length) < bytes.length;
  const upTo = (most: number) =>
    several ? gunzipAll(bytes, most) : inflate(bytes, "gzip", most, "cut");
  const beginning = await upTo(BLOCK);
  if (isTar(beginning)) {
    const all = await upTo(MOST_UNPACKED);
    return openTar(all, all.length >= MOST_UNPACKED);
  }
  const path = tidyPath(name.replace(/\.gz$/i, "")) || "file";
  const said = sizeBefore(bytes, bytes.length);
  // At the end is only the size of the last one, if it is several.
  const all = several ? await upTo(MOST_UNPACKED) : null;
  const isAll = all !== null && all.length < MOST_UNPACKED;
  const size = isAll ? all.length : Math.max(said, all?.length ?? 0);
  return {
    list: {
      is: "archive",
      entries: [{ path, size, locked: false }],
      cut: false,
    },
    take: (_, most) => {
      if (!all) return inflate(bytes, "gzip", most);
      return isAll && all.length <= most
        ? Promise.resolve(all)
        : Promise.reject(new Unreadable(TOO_LARGE));
    },
  };
}
