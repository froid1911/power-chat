/**
 * Takes out of a picture's file what tells where, when and with what it was
 * taken, without drawing it anew: the picture itself stays as it is, bit for
 * bit. Only what is known to belong to the picture is kept, so a maker's own
 * way of writing down a place goes too.
 *
 * Runs in the worker (worker.ts): nothing in here may import from the chat.
 */

export type Kind =
  | "jpeg"
  | "png"
  | "gif"
  | "webp"
  | "bmp"
  /** AVIF and HEIC: they can only be drawn anew. */
  | "heif"
  /** A film in either: drawing it would leave one picture. */
  | "heif-film"
  | "video";

const text = (bytes: Uint8Array, at: number, length: number): string =>
  String.fromCharCode(...bytes.subarray(at, at + length));

/** What a file is by its first bytes, whatever its name says. Null: none of these. */
export function kindOf(head: Uint8Array): Kind | null {
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return "jpeg";
  if (text(head, 0, 8) === "\x89PNG\r\n\x1a\n") return "png";
  if (/^GIF8[79]a$/.test(text(head, 0, 6))) return "gif";
  if (text(head, 0, 4) === "RIFF" && text(head, 8, 4) === "WEBP") return "webp";
  if (text(head, 0, 2) === "BM" && !head[6] && !head[7]) return "bmp";
  if (text(head, 0, 4) === "\x1a\x45\xdf\xa3") return "video";
  const box = text(head, 4, 4);
  if (box === "ftyp") {
    const brand = text(head, 8, 4);
    if (/^(avif|hei[cxms]|mif1)$/.test(brand)) return "heif";
    if (/^(avis|hev[cxms]|msf1)$/.test(brand)) return "heif-film";
    // Canon's raw pictures, and sounds, are written the same way.
    return /^(crx |M4[AB] )$/.test(brand) ? null : "video";
  }
  return /^(moov|mdat|wide|free|skip)$/.test(box) ? "video" : null;
}

type Parts = {
  parts: Uint8Array<ArrayBuffer>[];
  /** As it is stored, before it is turned. */
  width: number;
  height: number;
  /** It has more than one frame. */
  moving: boolean;
};
export type Stripped = Omit<Parts, "parts"> & {
  /**
   * In one piece: Firefox knows a picture by the first piece of a file, and
   * doesn't open one that begins with two bytes.
   */
  bytes: Uint8Array<ArrayBuffer>;
};

export class CannotStrip extends Error {}
const broken = (): never => {
  throw new CannotStrip("This picture isn't written as it should be.");
};

type Bytes = Uint8Array<ArrayBuffer>;
const viewOf = (bytes: Bytes) =>
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

/** How a picture is turned, 1 to 8, from the block that also has the place. */
export function orientationIn(tiff: Bytes): number {
  try {
    const view = viewOf(tiff);
    const little = view.getUint16(0) === 0x4949;
    const at = view.getUint32(4, little);
    const count = view.getUint16(at, little);
    for (let i = 0; i < count; i++) {
      const entry = at + 2 + i * 12;
      if (view.getUint16(entry, little) !== 0x0112) continue;
      const turn = view.getUint16(entry + 8, little);
      return turn >= 1 && turn <= 8 ? turn : 1;
    }
  } catch {
    // Cut short: nobody can read a turn from it.
  }
  return 1;
}

/** The same block with nothing in it but how the picture is turned. */
const onlyTurn = (turn: number): Bytes =>
  new Uint8Array([
    ...[0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1],
    ...[0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, turn, 0, 0],
    ...[0, 0, 0, 0],
  ]);

const letters = (word: string): Bytes =>
  Uint8Array.from(word, (letter) => letter.charCodeAt(0));

function join(...parts: Uint8Array[]): Bytes {
  const all = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
  let at = 0;
  for (const part of parts) {
    all.set(part, at);
    at += part.length;
  }
  return all;
}

const EXIF = "Exif\0\0";

function stripJpeg(bytes: Bytes): Parts {
  const view = viewOf(bytes);
  const parts: Bytes[] = [];
  let turn: number | undefined;
  let width = 0;
  let height = 0;
  let at = 2;
  while (at < bytes.length) {
    if (bytes[at] !== 0xff) broken();
    // Any number of these may stand before a mark.
    while (bytes[at + 1] === 0xff) at++;
    const mark = bytes[at + 1];
    // The end. Phones write more after it: a second picture, a short video,
    // each with a place of its own.
    if (mark === 0xd9) break;
    if (at + 4 > bytes.length) broken();
    const end = at + 2 + view.getUint16(at + 2);
    if (end > bytes.length || end < at + 4) broken();
    const isApp = mark >= 0xe0 && mark <= 0xef;
    if (mark === 0xe1 && text(bytes, at + 4, 6) === EXIF)
      // Browsers go by the first of several.
      turn ??= orientationIn(bytes.subarray(at + 10, end));
    const kept =
      mark === 0xe0
        ? /^JFIF\0/.test(text(bytes, at + 4, 5))
        : mark === 0xe2
          ? text(bytes, at + 4, 12) === "ICC_PROFILE\0"
          : mark === 0xee
            ? text(bytes, at + 4, 5) === "Adobe"
            : !isApp && mark !== 0xfe;
    if (kept) parts.push(bytes.subarray(at, end));
    // Its size: C0 to CF, but for tables and what is never used.
    if (mark >= 0xc0 && mark <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(mark)) {
      height = view.getUint16(at + 5);
      width = view.getUint16(at + 7);
    }
    at = end;
    if (mark !== 0xda) continue;
    // The picture itself, up to the next mark that isn't part of it.
    const start = at;
    for (;;) {
      at = bytes.indexOf(0xff, at);
      if (at < 0 || at + 1 >= bytes.length) broken();
      const next = bytes[at + 1];
      if (next === 0xff) at += 1;
      else if (next === 0 || (next >= 0xd0 && next <= 0xd7)) at += 2;
      else break;
    }
    parts.push(bytes.subarray(start, at));
  }
  if (!width || at >= bytes.length) broken();
  const head = [new Uint8Array([0xff, 0xd8])];
  if (turn && turn !== 1) {
    const exif = join(letters(EXIF), onlyTurn(turn));
    const length = exif.length + 2;
    // JFIF's own block has to be the first.
    if (parts[0]?.[1] === 0xe0) head.push(parts.shift() as Bytes);
    head.push(join(new Uint8Array([0xff, 0xe1, length >> 8, length]), exif));
  }
  return {
    parts: [...head, ...parts, new Uint8Array([0xff, 0xd9])],
    width,
    height,
    moving: false,
  };
}

let table: Uint32Array | undefined;
function crc(bytes: Uint8Array): number {
  table ??= Uint32Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c;
  });
  let c = 0xffffffff;
  for (const byte of bytes) c = table[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const PNG_KEPT = new Set(
  (
    "IHDR PLTE IDAT IEND tRNS gAMA cHRM sRGB iCCP cICP mDCV cLLI sBIT bKGD " +
    "hIST pHYs acTL fcTL fdAT"
  ).split(" "),
);

function stripPng(bytes: Bytes): Parts {
  const view = viewOf(bytes);
  const parts: Bytes[] = [bytes.subarray(0, 8)];
  let moving = false;
  let at = 8;
  let name = "";
  while (name !== "IEND") {
    if (at + 12 > bytes.length) broken();
    const end = at + 12 + view.getUint32(at);
    if (end > bytes.length) broken();
    name = text(bytes, at + 4, 4);
    if (name === "acTL") moving = true;
    if (PNG_KEPT.has(name)) parts.push(bytes.subarray(at, end));
    else if (name === "eXIf") {
      const turn = orientationIn(bytes.subarray(at + 8, end - 4));
      if (turn !== 1) {
        const body = join(letters("eXIf"), onlyTurn(turn));
        const chunk = join(new Uint8Array(4), body, new Uint8Array(4));
        viewOf(chunk).setUint32(0, body.length - 4);
        viewOf(chunk).setUint32(chunk.length - 4, crc(body));
        parts.push(chunk);
      }
    }
    at = end;
  }
  return {
    parts,
    width: view.getUint32(16),
    height: view.getUint32(20),
    moving,
  };
}

const WEBP_KEPT = new Set([
  "VP8 ",
  "VP8L",
  "VP8X",
  "ALPH",
  "ANIM",
  "ANMF",
  "ICCP",
]);

function stripWebp(bytes: Bytes): Parts {
  const view = viewOf(bytes);
  const chunks: Bytes[] = [];
  let width = 0;
  let height = 0;
  let moving = false;
  let turn = 1;
  let flags: Bytes | undefined;
  const last = Math.min(bytes.length, 8 + view.getUint32(4, true));
  for (let at = 12; at + 8 <= last;) {
    const length = view.getUint32(at + 4, true);
    const end = at + 8 + length;
    if (end > last) broken();
    const name = text(bytes, at, 4);
    if (name === "VP8X") {
      flags = bytes.slice(at, end);
      const size = (from: number) =>
        1 + view.getUint16(at + from, true) + (bytes[at + from + 2] << 16);
      width = size(12);
      height = size(15);
      // Bits that say that there is a place, and other words, in the file.
      flags[8] &= ~(0x08 | 0x04);
      chunks.push(flags);
    } else if (WEBP_KEPT.has(name)) {
      if (name === "ANIM") moving = true;
      if (name === "VP8 " && !width) {
        width = view.getUint16(at + 14, true) & 0x3fff;
        height = view.getUint16(at + 16, true) & 0x3fff;
      }
      if (name === "VP8L" && !width) {
        const bits = view.getUint32(at + 9, true);
        width = (bits & 0x3fff) + 1;
        height = ((bits >> 14) & 0x3fff) + 1;
      }
      chunks.push(bytes.slice(at, end));
      if (length % 2) chunks.push(new Uint8Array(1));
    } else if (name === "EXIF") {
      const own = text(bytes, at + 8, 6) === EXIF ? 6 : 0;
      turn = orientationIn(bytes.subarray(at + 8 + own, end));
    }
    at = end + (length % 2);
  }
  if (!width) broken();
  if (turn !== 1 && flags) {
    flags[8] |= 0x08;
    const tiff = onlyTurn(turn);
    chunks.push(
      join(letters("EXIF"), new Uint8Array([tiff.length, 0, 0, 0]), tiff),
    );
  }
  const head = bytes.slice(0, 12);
  viewOf(head).setUint32(
    4,
    4 + chunks.reduce((sum, chunk) => sum + chunk.length, 0),
    true,
  );
  return { parts: [head, ...chunks], width, height, moving };
}

function stripGif(bytes: Bytes): Parts {
  const view = viewOf(bytes);
  /** Behind the small blocks that begin here. */
  const past = (from: number): number => {
    let to = from;
    while (bytes[to]) to += bytes[to] + 1;
    if (to >= bytes.length) broken();
    return to + 1;
  };
  const colours = (packed: number) =>
    packed & 0x80 ? 3 * 2 ** ((packed & 7) + 1) : 0;
  let at = 13 + colours(bytes[10]);
  const parts: Bytes[] = [bytes.subarray(0, at)];
  let frames = 0;
  while (bytes[at] !== 0x3b) {
    const start = at;
    let kept = true;
    if (bytes[at] === 0x2c) {
      frames++;
      at = past(at + 11 + colours(bytes[at + 9]));
    } else if (bytes[at] === 0x21) {
      const label = bytes[at + 1];
      // Of an application's own blocks, only the one that repeats the film.
      kept =
        label === 0xf9 ||
        label === 0x01 ||
        (label === 0xff &&
          /^(NETSCAPE2\.0|ANIMEXTS1\.0)$/.test(text(bytes, at + 3, 11)));
      at = past(at + 2);
    } else if (at >= bytes.length && frames) {
      // Many GIFs lack the last byte, and every browser shows them.
      break;
    } else broken();
    if (kept) parts.push(bytes.subarray(start, at));
  }
  parts.push(new Uint8Array([0x3b]));
  return {
    parts,
    width: view.getUint16(6, true),
    height: view.getUint16(8, true),
    moving: frames > 1,
  };
}

/** The numbers of a BMP's head, whose picture isn't packed. */
const BMP_HEAD = 54;

/**
 * A BMP without what stands behind its picture, or between that and the
 * colors. Only the usual kind says for certain where they end; of all others,
 * and of one that holds nothing else, every byte stays.
 */
function withoutRest(bytes: Bytes, width: number, height: number): Bytes {
  const view = viewOf(bytes);
  if (bytes.length < BMP_HEAD || view.getUint32(14, true) !== 40) return bytes;
  const bits = view.getUint16(28, true);
  const isPacked = view.getUint32(30, true) !== 0;
  if (isPacked || ![1, 4, 8, 16, 24, 32].includes(bits)) return bytes;
  const start = view.getUint32(10, true);
  const end = start + Math.ceil((width * bits) / 32) * 4 * height;
  if (start < BMP_HEAD || end > bytes.length) return bytes;
  const colors = Math.max(view.getUint32(46, true), bits > 8 ? 0 : 2 ** bits);
  const from = Math.min(BMP_HEAD + 4 * colors, start);
  if (end === bytes.length && from === start) return bytes;
  const kept = bytes.slice(0, end);
  kept.fill(0, from, start);
  viewOf(kept).setUint32(2, end, true);
  return kept;
}

function partsOf(kind: Kind, bytes: Bytes): Parts {
  if (kind === "jpeg") return stripJpeg(bytes);
  if (kind === "png") return stripPng(bytes);
  if (kind === "webp") return stripWebp(bytes);
  if (kind === "gif") return stripGif(bytes);
  if (kind !== "bmp") return broken();
  const view = viewOf(bytes);
  // The oldest kind has a head of 12 bytes, with shorter numbers.
  const isOld = view.getUint32(14, true) === 12;
  const width = isOld
    ? view.getUint16(18, true)
    : Math.abs(view.getInt32(18, true));
  const height = isOld
    ? view.getUint16(20, true)
    : Math.abs(view.getInt32(22, true));
  return {
    parts: [withoutRest(bytes, width, height)],
    width,
    height,
    moving: false,
  };
}

/** The picture without what it says about its place and device. Throws if that can't be done. */
export function strip(kind: Kind, bytes: Bytes): Stripped {
  try {
    const { parts, ...facts } = partsOf(kind, bytes);
    return { ...facts, bytes: join(...parts) };
  } catch (error) {
    if (error instanceof CannotStrip) throw error;
    // It ended too early.
    return broken();
  }
}
