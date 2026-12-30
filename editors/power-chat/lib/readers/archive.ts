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
  /** There are more files in it than these. */
  cut: boolean;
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

function filesInTar(bytes: Uint8Array): { files: Place[]; cut: boolean } {
  const files: Place[] = [];
  // A long name comes before the file it is for, as a file of its own.
  let longName: string | null = null;
  let at = 0;
  while (at + BLOCK <= bytes.length && bytes[at] !== 0) {
    if (files.length >= MOST_ENTRIES) return { files, cut: true };
    const size = Number.parseInt(field(bytes, at + 124, 12).trim() || "0", 8);
    if (!(size >= 0)) throw new Unreadable(BROKEN);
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
      if ((type === "0" || type === "\0") && path && !name.endsWith("/"))
        files.push({ path, size, locked: false, at: from });
    }
    at = from + Math.ceil(size / BLOCK) * BLOCK;
  }
  // Of two with the same name, the later one is what comes out in the end.
  const last = new Map(files.map((file) => [file.path, file]));
  return { files: [...last.values()], cut: at > bytes.length };
}

function openTar(bytes: Uint8Array<ArrayBuffer>, cut: boolean): Opened {
  const found = filesInTar(bytes);
  return {
    list: {
      is: "archive",
      entries: found.files.map(({ path, size }) => ({
        path,
        size,
        locked: false,
      })),
      cut: cut || found.cut,
    },
    take: (path, most) => {
      const file = found.files.find((each) => each.path === path);
      if (!file) return Promise.reject(new Unreadable(BROKEN));
      // It was us who left out its end, or it was never there.
      if (file.at + file.size > bytes.length)
        return Promise.reject(new Unreadable(cut ? TOO_LARGE : BROKEN));
      if (file.size > most) return Promise.reject(new Unreadable(TOO_LARGE));
      return Promise.resolve(bytes.slice(file.at, file.at + file.size));
    },
  };
}

/** No gzip is shorter: what is at its beginning and at its end. */
const SHORTEST = 18;

/** Where in a gzip another one may begin: some are several, one after the other. */
function startsIn(bytes: Uint8Array): number[] {
  const starts: number[] = [];
  for (let at = bytes.indexOf(0x1f, SHORTEST); at !== -1;) {
    if (
      isGzip(bytes.subarray(at, at + 2)) &&
      bytes[at + 2] === 8 &&
      bytes[at + 3] < 32 &&
      [0, 2, 4].includes(bytes[at + 8]) &&
      (bytes[at + 9] < 14 || bytes[at + 9] === 255)
    )
      starts.push(at);
    at = bytes.indexOf(0x1f, at + 1);
  }
  return starts;
}

const STEP = 64 * 1024;

/** How large the gzip that ends here is unpacked, as it says itself. */
const sizeBefore = (bytes: Uint8Array, end: number) =>
  new DataView(bytes.buffer, bytes.byteOffset).getUint32(end - 4, true);

/**
 * Where the first of several gzips ends. The browser's unpacker gives what is
 * in it and refuses the next, without saying where that began: it is where a
 * gzip of just that size ends. All of it, if it becomes more than `most`.
 */
async function endOfFirst(
  bytes: Uint8Array<ArrayBuffer>,
  starts: number[],
  most: number,
): Promise<number> {
  const { readable, writable } = new DecompressionStream("gzip");
  let length = 0;
  const reading = readable.pipeTo(
    new WritableStream<Uint8Array>({
      write(part) {
        length += part.length;
        if (length > most) throw new Unreadable(TOO_LARGE);
      },
    }),
  );
  const writer = writable.getWriter();
  const writing = async () => {
    let next = 0;
    // What is refused takes along what came before it in the same step.
    for (let at = 0; at < bytes.length;) {
      while (starts[next] <= at) next++;
      const to = Math.min(
        at + STEP,
        starts[next] ?? bytes.length,
        bytes.length,
      );
      await writer.write(bytes.subarray(at, to));
      at = to;
    }
    await writer.close();
  };
  await Promise.allSettled([reading, writing()]);
  if (length > most) return bytes.length;
  const end = starts.find((at) => sizeBefore(bytes, at) === length);
  return end ?? bytes.length;
}

/** Unpacks a gzip, also one of several, up to `most` bytes. */
async function gunzip(
  bytes: Uint8Array<ArrayBuffer>,
  most: number,
  atLimit: "fail" | "cut" = "fail",
): Promise<Uint8Array<ArrayBuffer>> {
  try {
    return await inflate(bytes, "gzip", most, atLimit);
  } catch (error) {
    if ((error as Unreadable).message !== BROKEN) throw error;
    let starts = startsIn(bytes);
    if (starts.length === 0) throw error;
    const parts: Uint8Array<ArrayBuffer>[] = [];
    let left = most;
    let rest = bytes;
    while (rest.length > 0 && (left > 0 || atLimit === "fail")) {
      const end = await endOfFirst(rest, starts, left);
      const part = await inflate(rest.subarray(0, end), "gzip", left, atLimit);
      parts.push(part);
      left -= part.length;
      rest = rest.subarray(end);
      starts = starts.map((at) => at - end).filter((at) => at >= SHORTEST);
    }
    return new Uint8Array(await new Blob(parts).arrayBuffer());
  }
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
        cut: zip.entries.length >= MOST_ENTRIES,
      },
      take: (path, most) => unpack(zip, path, most),
    };
  }
  if (isTar(bytes)) return openTar(bytes, false);
  if (!isGzip(bytes))
    throw new Unreadable("This isn't an archive, whatever its name says.");
  const beginning = await gunzip(bytes, BLOCK, "cut");
  if (isTar(beginning)) {
    const all = await gunzip(bytes, MOST_UNPACKED, "cut");
    return openTar(all, all.length >= MOST_UNPACKED);
  }
  const path = tidyPath(name.replace(/\.gz$/i, "")) || "file";
  let size = sizeBefore(bytes, bytes.length);
  // At the end is only the size of the last one, if it is several.
  if (startsIn(bytes).length > 0) {
    const { length } = await gunzip(bytes, MOST_UNPACKED, "cut");
    size = length < MOST_UNPACKED ? length : Math.max(size, length);
  }
  return {
    list: {
      is: "archive",
      entries: [{ path, size, locked: false }],
      cut: false,
    },
    take: (_, most) => gunzip(bytes, most),
  };
}
