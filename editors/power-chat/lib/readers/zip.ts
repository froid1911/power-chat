/**
 * ZIP files, and with them Word, Excel and PowerPoint, which are ZIPs of XML.
 * Reads the list of files at the end, and unpacks one when it is asked for,
 * with the browser's own unpacker. What a ZIP says about its sizes is only
 * for showing: unpacking stops at a limit of ours, so a small file that
 * claims to be small and becomes gigabytes does no harm.
 */
import { plainName } from "./names.js";
import { BROKEN, TOO_LARGE, Unreadable } from "./unreadable.js";

export type Entry = {
  /** With slashes between the folders, none at the start. */
  path: string;
  /** Unpacked, as the archive says. */
  size: number;
  /** Protected with a password. */
  locked: boolean;
};

type Packed = Entry & {
  method: number;
  packedSize: number;
  /** Where its own header begins. */
  at: number;
};

export type Zip = {
  bytes: Uint8Array;
  entries: Packed[];
  /** There are more files in it than these. */
  cut: boolean;
};

/** More files than these aren't listed. */
export const MOST_ENTRIES = 10_000;

const END = 0x06054b50;
const LISTED = 0x02014b50;
const LOCAL = 0x04034b50;
/** The larger end of a ZIP64, and what says where that is. */
const LARGE_END = 0x06064b50;
const LARGE_END_AT = 0x07064b50;
/** The list of files ends with up to 64 KB of comment. */
const LONGEST_END = 22 + 0xffff;

/** The upper half of the letters of DOS, which names without a mark are in. */
const DOS =
  "ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■\u00a0";

/** Many programs write UTF-8 without saying so. */
export function nameOf(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return Array.from(bytes, (byte) =>
      byte < 128 ? String.fromCharCode(byte) : DOS[byte - 128],
    ).join("");
  }
}

/** A path as it is shown: without a drive, a start at the root, or steps up. */
export const tidyPath = (path: string): string =>
  plainName(path)
    .replaceAll("\\", "/")
    .split("/")
    .filter((step) => step && step !== "." && step !== "..")
    .join("/");

const viewOf = (bytes: Uint8Array) =>
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

/** Where the list of files ends, looking from the end of the file. */
function endOf(view: DataView): number {
  const first = Math.max(0, view.byteLength - LONGEST_END);
  for (let at = view.byteLength - 22; at >= first; at--) {
    if (view.getUint32(at, true) === END) return at;
  }
  return -1;
}

/** Where the list begins. With very many files, only the larger end may say it. */
function listIn(view: DataView, end: number): number {
  const said = view.getUint32(end + 16, true);
  if (said !== 0xffffffff || end < 20) return said;
  if (view.getUint32(end - 20, true) !== LARGE_END_AT) return said;
  const at = Number(view.getBigUint64(end - 12, true));
  return at + 56 <= end && view.getUint32(at, true) === LARGE_END
    ? Number(view.getBigUint64(at + 48, true))
    : said;
}

/** Sizes over 4 GB, or that weren't known in time, are in an extra field. */
function largeSizes(extra: DataView, wanted: boolean[]): Array<number | null> {
  for (let at = 0; at + 4 <= extra.byteLength;) {
    const length = extra.getUint16(at + 2, true);
    if (extra.getUint16(at, true) === 1) {
      let from = at + 4;
      return wanted.map((want) => {
        if (!want || from + 8 > extra.byteLength) return null;
        from += 8;
        return Number(extra.getBigUint64(from - 8, true));
      });
    }
    at += 4 + length;
  }
  return [];
}

export const isZip = (bytes: Uint8Array): boolean =>
  bytes[0] === 0x50 &&
  bytes[1] === 0x4b &&
  // An empty one has only its end.
  ((bytes[2] === 3 && bytes[3] === 4) || (bytes[2] === 5 && bytes[3] === 6));

export function openZip(bytes: Uint8Array): Zip {
  const view = viewOf(bytes);
  const end = endOf(view);
  if (end === -1) throw new Unreadable(BROKEN);
  const listAt = listIn(view, end);
  const entries: Packed[] = [];
  let cut = false;
  let at = listAt;
  while (at + 46 <= end && view.getUint32(at, true) === LISTED) {
    const flags = view.getUint16(at + 8, true);
    const nameLength = view.getUint16(at + 28, true);
    const extraLength = view.getUint16(at + 30, true);
    const nameAt = at + 46;
    const extraAt = nameAt + nameLength;
    if (extraAt + extraLength > end) break;
    const sizes = [24, 20, 42].map((field) => view.getUint32(at + field, true));
    const large = largeSizes(
      viewOf(bytes.subarray(extraAt, extraAt + extraLength)),
      sizes.map((size) => size === 0xffffffff),
    );
    const [size, packedSize, own] = sizes.map((s, i) => large[i] ?? s);
    const path = nameOf(bytes.subarray(nameAt, extraAt));
    // Folders are in the paths of their files.
    if (!/[/\\]$/.test(path)) {
      if (entries.length >= MOST_ENTRIES) {
        cut = true;
        break;
      }
      entries.push({
        path: tidyPath(path),
        size,
        locked: (flags & 1) === 1,
        method: view.getUint16(at + 10, true),
        packedSize,
        at: own,
      });
    }
    at = extraAt + extraLength + view.getUint16(at + 32, true);
  }
  // It says that there are files, but not where.
  if (at === listAt && view.getUint16(end + 10, true) > 0)
    throw new Unreadable(BROKEN);
  // Of two with the same name, the later one is what comes out in the end.
  const last = new Map(entries.map((entry) => [entry.path, entry]));
  return { bytes, entries: [...last.values()], cut };
}

/** What happens at the limit: the file is refused, or only its beginning read. */
type AtLimit = "fail" | "cut";

/** Reads a stream to its end, or up to a limit. */
async function readUpTo(
  stream: ReadableStream<Uint8Array>,
  most: number,
  atLimit: AtLimit,
): Promise<Uint8Array<ArrayBuffer>> {
  const reader = stream.getReader();
  const parts: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > most) {
      void reader.cancel().catch(() => undefined);
      if (atLimit === "fail") throw new Unreadable(TOO_LARGE);
      parts.push(value.subarray(0, value.length - (length - most)));
      length = most;
      break;
    }
    parts.push(value);
  }
  const whole = new Uint8Array(length);
  let at = 0;
  for (const part of parts) {
    whole.set(part, at);
    at += part.length;
  }
  return whole;
}

/** Unpacks with the browser's own unpacker, up to `most` bytes. */
export async function inflate(
  packed: Uint8Array,
  how: "deflate-raw" | "gzip",
  most: number,
  atLimit: AtLimit = "fail",
): Promise<Uint8Array<ArrayBuffer>> {
  try {
    return await readUpTo(
      new Blob([packed as Uint8Array<ArrayBuffer>])
        .stream()
        .pipeThrough(new DecompressionStream(how)),
      most,
      atLimit,
    );
  } catch (error) {
    throw error instanceof Unreadable ? error : new Unreadable(BROKEN);
  }
}

/** The bytes of one file in the archive. */
export async function unpack(
  { bytes, entries }: Zip,
  path: string,
  most: number,
  atLimit: AtLimit = "fail",
): Promise<Uint8Array<ArrayBuffer>> {
  const entry = entries.find((each) => each.path === path);
  if (!entry) throw new Unreadable(BROKEN);
  if (entry.locked)
    throw new Unreadable("This file is protected with a password.");
  const { at, method, packedSize } = entry;
  const view = viewOf(bytes);
  if (at + 30 > bytes.length || view.getUint32(at, true) !== LOCAL)
    throw new Unreadable(BROKEN);
  const from =
    at + 30 + view.getUint16(at + 26, true) + view.getUint16(at + 28, true);
  const packed = bytes.subarray(from, from + packedSize);
  if (packed.length < packedSize) throw new Unreadable(BROKEN);
  if (method === 8) return inflate(packed, "deflate-raw", most, atLimit);
  if (method !== 0)
    throw new Unreadable("This file is packed in a way we can't read.");
  if (packed.length > most && atLimit === "fail")
    throw new Unreadable(TOO_LARGE);
  return packed.slice(0, most);
}

/** What one part of an Office file may become, and all of them together. */
const MOST_PART = 64 * 1024 * 1024;
const MOST_PARTS = 128 * 1024 * 1024;

/**
 * The parts of an Office file that are wanted, by their path in small
 * letters: Office doesn't care about the case. Of a part that `mayEnd` the
 * beginning is enough, where the whole is too much. Those come last, the
 * small ones first, and each leaves the others their share.
 */
export async function partsOf(
  zip: Zip,
  wanted: (path: string) => boolean,
  mayEnd: (path: string) => boolean = () => false,
): Promise<Map<string, Uint8Array<ArrayBuffer>>> {
  const parts = new Map<string, Uint8Array<ArrayBuffer>>();
  let left = MOST_PARTS;
  const all = zip.entries.filter(({ path }) => wanted(path.toLowerCase()));
  const isLong = ({ path }: Entry) => mayEnd(path.toLowerCase());
  const long = all.filter(isLong).sort((a, b) => a.size - b.size);
  const read = async ({ path }: Entry, most: number, atLimit: AtLimit) => {
    const name = path.toLowerCase();
    if (parts.has(name)) return;
    const part = await unpack(zip, path, Math.min(most, MOST_PART), atLimit);
    left -= part.length;
    parts.set(name, part);
  };
  for (const entry of all) if (!isLong(entry)) await read(entry, left, "fail");
  for (const [i, entry] of long.entries())
    await read(entry, Math.floor(left / (long.length - i)), "cut");
  return parts;
}
