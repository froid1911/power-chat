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
  const beginning = await inflate(bytes, "gzip", BLOCK, "cut");
  if (isTar(beginning)) {
    const all = await inflate(bytes, "gzip", MOST_UNPACKED, "cut");
    return openTar(all, all.length >= MOST_UNPACKED);
  }
  const path = tidyPath(name.replace(/\.gz$/i, "")) || "file";
  const size = new DataView(bytes.buffer, bytes.byteOffset).getUint32(
    bytes.length - 4,
    true,
  );
  return {
    list: {
      is: "archive",
      entries: [{ path, size, locked: false }],
      cut: false,
    },
    take: (_, most) => inflate(bytes, "gzip", most),
  };
}
