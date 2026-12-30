/**
 * Small pictures, written here byte by byte, each with a place in every way
 * that its kind knows. That they still open is seen in a browser only.
 */
import { describe, expect, it } from "vitest";
import { kindOf, orientationIn, strip } from "./strip.js";

type Bytes = Uint8Array<ArrayBuffer>;
const latin = (text: string) =>
  Uint8Array.from(text, (letter) => letter.charCodeAt(0));
const bytes = (...parts: Array<string | number[] | Uint8Array>): Bytes =>
  new Uint8Array(
    parts.flatMap((part) =>
      typeof part === "string" ? [...latin(part)] : [...part],
    ),
  );
const textOf = (all: Uint8Array) => String.fromCharCode(...all);
const stripped = (kind: Parameters<typeof strip>[0], file: Bytes) => {
  const { bytes: cleaned, ...facts } = strip(kind, file);
  return { file: cleaned, facts };
};

const PLACE = "GPS 48.8584N 2.2945E Pixel 9";
/** The turn, then where the place is, and the place. */
const tiff = (turn: number) =>
  bytes(
    "II*\0",
    [8, 0, 0, 0, 2, 0],
    [0x12, 0x01, 3, 0, 1, 0, 0, 0, turn, 0, 0, 0],
    [0x25, 0x88, 4, 0, 1, 0, 0, 0, 38, 0, 0, 0],
    [0, 0, 0, 0],
    PLACE,
  );

const segment = (mark: number, ...body: Parameters<typeof bytes>) => {
  const all = bytes(...body);
  return bytes(
    [0xff, mark, (all.length + 2) >> 8, (all.length + 2) & 255],
    all,
  );
};
const FRAME = segment(0xc0, [8, 0, 30, 0, 40, 1, 1, 0x11, 0]);
const SCAN = bytes(
  segment(0xda, [1, 1, 0, 0, 63, 0]),
  // A 0xff in the picture, and a mark to start again.
  [1, 2, 0xff, 0, 3, 0xff, 0xd0, 4],
);
const JFIF = segment(0xe0, "JFIF\0", [1, 1, 0, 0, 1, 0, 1, 0, 0]);
const jpeg = (turn: number, after: Parameters<typeof bytes> = []) =>
  bytes(
    [0xff, 0xd8],
    JFIF,
    segment(0xe1, "Exif\0\0", tiff(turn)),
    segment(0xe1, "http://ns.adobe.com/xap/1.0/\0", PLACE),
    segment(0xe2, "ICC_PROFILE\0", [1, 1], "colours"),
    segment(0xe2, "MPF\0", PLACE),
    segment(0xed, "Photoshop 3.0\0", PLACE),
    segment(0xe5, "a maker's own", PLACE),
    segment(0xfe, PLACE),
    segment(0xdb, [0, 7]),
    FRAME,
    SCAN,
    [0xff, 0xd9],
    ...after,
  );

describe("a JPEG", () => {
  it("stays turned as its first EXIF says, which is the one browsers read", () => {
    const two = (first: number, second: number) =>
      bytes(
        [0xff, 0xd8],
        segment(0xe1, "Exif\0\0", tiff(first)),
        segment(0xe1, "Exif\0\0", tiff(second)),
        FRAME,
        SCAN,
        [0xff, 0xd9],
      );
    const turnOf = (file: Bytes) => {
      const at = textOf(file).indexOf("Exif\0\0");
      return at < 0 ? 1 : orientationIn(file.slice(at + 6));
    };
    expect(turnOf(stripped("jpeg", two(6, 1)).file)).toBe(6);
    expect(turnOf(stripped("jpeg", two(1, 6)).file)).toBe(1);
  });

  it("loses every word about its place and device, and keeps its colours", () => {
    const { file, facts } = stripped("jpeg", jpeg(1));
    expect(textOf(file)).not.toContain("GPS");
    expect(textOf(file)).not.toContain("Exif");
    expect(facts).toEqual({ width: 40, height: 30, moving: false });
    expect(file).toEqual(
      bytes(
        [0xff, 0xd8],
        JFIF,
        segment(0xe2, "ICC_PROFILE\0", [1, 1], "colours"),
        segment(0xdb, [0, 7]),
        FRAME,
        SCAN,
        [0xff, 0xd9],
      ),
    );
  });

  it("stays turned the way it was", () => {
    const { file } = stripped("jpeg", jpeg(6));
    expect(textOf(file)).not.toContain("GPS");
    const at = textOf(file).indexOf("Exif\0\0") + 6;
    expect(at).toBeGreaterThan(6);
    expect(orientationIn(file.slice(at))).toBe(6);
  });

  it("loses what a phone wrote after it: another picture, a short video", () => {
    const { file } = stripped("jpeg", jpeg(1, [jpeg(1), "ftypmp42", PLACE]));
    expect(file).toEqual(stripped("jpeg", jpeg(1)).file);
  });

  it("isn't guessed at when it is cut short", () => {
    const whole = jpeg(1);
    expect(() => strip("jpeg", whole.slice(0, -2))).toThrow();
    expect(() => strip("jpeg", whole.slice(0, 60))).toThrow();
  });
});

const chunk = (name: string, ...body: Parameters<typeof bytes>) => {
  const all = bytes(...body);
  return bytes(
    [0, 0, all.length >> 8, all.length & 255],
    name,
    all,
    [1, 2, 3, 4],
  );
};
const HEAD = chunk("IHDR", [0, 0, 0, 40, 0, 0, 0, 30, 8, 6, 0, 0, 0]);
const png = (...more: Uint8Array[]) =>
  bytes(
    "\x89PNG\r\n\x1a\n",
    HEAD,
    chunk("iCCP", "colours"),
    ...more,
    chunk("IDAT", [1, 2, 3]),
    chunk("tEXt", "Comment\0", PLACE),
    chunk("IEND"),
    PLACE,
  );

describe("a PNG", () => {
  it("loses its texts, its EXIF and what stands after it", () => {
    const { file, facts } = stripped(
      "png",
      png(
        chunk("iTXt", "XML:com.adobe.xmp\0", PLACE),
        chunk("zTXt", PLACE),
        chunk("tIME", [1]),
        chunk("eXIf", tiff(1)),
      ),
    );
    expect(file).toEqual(
      bytes(
        "\x89PNG\r\n\x1a\n",
        HEAD,
        chunk("iCCP", "colours"),
        chunk("IDAT", [1, 2, 3]),
        chunk("IEND"),
      ),
    );
    expect(facts).toEqual({ width: 40, height: 30, moving: false });
  });

  it("stays turned, and is known to move", () => {
    const { file, facts } = stripped(
      "png",
      png(chunk("acTL", [0, 0, 0, 2]), chunk("eXIf", tiff(8))),
    );
    expect(facts.moving).toBe(true);
    expect(textOf(file)).not.toContain("GPS");
    const at = textOf(file).indexOf("eXIf");
    expect(orientationIn(file.slice(at + 4))).toBe(8);
    // The sum over the chunk, worked out by hand with another program.
    expect([...file.slice(at + 30, at + 34)]).toEqual([134, 88, 48, 52]);
  });
});

const part = (name: string, ...body: Parameters<typeof bytes>) => {
  const all = bytes(...body);
  return bytes(name, [all.length, 0, 0, 0], all, all.length % 2 ? [0] : []);
};
const webp = (...parts: Uint8Array[]) => {
  const body = bytes("WEBP", ...parts);
  return bytes("RIFF", [body.length & 255, body.length >> 8, 0, 0], body);
};
const VP8X = (flags: number) =>
  part("VP8X", [flags, 0, 0, 0, 39, 0, 0, 29, 0, 0]);

describe("a WebP", () => {
  it("loses EXIF and XMP, and says so in its head", () => {
    const { file, facts } = stripped(
      "webp",
      webp(
        VP8X(0x2c),
        part("ICCP", "colours"),
        part("VP8 ", [1, 2, 3]),
        part("EXIF", tiff(1)),
        part("XMP ", PLACE),
      ),
    );
    expect(file).toEqual(
      webp(VP8X(0x20), part("ICCP", "colours"), part("VP8 ", [1, 2, 3])),
    );
    expect(facts).toEqual({ width: 40, height: 30, moving: false });
  });

  it("stays turned, and is known to move", () => {
    const { file, facts } = stripped(
      "webp",
      webp(
        VP8X(0x0a),
        part("ANIM", [0, 0]),
        part("ANMF", [9]),
        part("EXIF", tiff(3)),
      ),
    );
    expect(facts.moving).toBe(true);
    expect(textOf(file)).not.toContain("GPS");
    expect(orientationIn(file.slice(textOf(file).indexOf("EXIF") + 8))).toBe(3);
  });
});

it("takes the words out of a GIF, which goes on moving", () => {
  const loop = bytes([0x21, 0xff, 11], "NETSCAPE2.0", [3, 1, 0, 0, 0]);
  const frame = bytes([0x2c, 0, 0, 0, 0, 40, 0, 30, 0, 0, 2, 2, 0x44, 1, 0]);
  const head = bytes("GIF89a", [40, 0, 30, 0, 0x80, 0, 0], [0, 0, 0, 9, 9, 9]);
  const words = bytes([0x21, 0xfe, PLACE.length], PLACE, [0]);
  const xmp = bytes(
    [0x21, 0xff, 11],
    "XMP DataXMP",
    [PLACE.length],
    PLACE,
    [0],
  );
  const { file, facts } = stripped(
    "gif",
    bytes(head, loop, words, frame, xmp, frame, [0x3b], PLACE),
  );
  expect(file).toEqual(bytes(head, loop, frame, frame, [0x3b]));
  expect(facts).toEqual({ width: 40, height: 30, moving: true });
});

it("reads the size of a BMP, also of a very old one", () => {
  const head = bytes("BM", new Array<number>(12).fill(0));
  const facts = { width: 640, height: 480, moving: false };
  const old = bytes(head, [12, 0, 0, 0, 128, 2, 224, 1, 1, 0, 24, 0]);
  expect(stripped("bmp", old)).toEqual({ file: old, facts });
  // Its height is below zero where the first row is the upper one.
  const now = bytes(
    head,
    [40, 0, 0, 0, 128, 2, 0, 0],
    [32, 254, 255, 255, 1, 0, 24, 0],
  );
  expect(stripped("bmp", now)).toEqual({ file: now, facts });
});

describe("a BMP", () => {
  /** Two by two pixels of 24 bits: two rows of 8 bytes. */
  const PIXELS = [1, 2, 3, 4, 5, 6, 0, 0, 7, 8, 9, 10, 11, 12, 0, 0];
  const bmp = (
    { size = 70, start = 54, head = 40, bits = 24, packed = 0, used = 0 },
    ...rest: Parameters<typeof bytes>
  ) =>
    bytes(
      ...["BM", [size, 0, 0, 0], [0, 0, 0, 0], [start, 0, 0, 0]],
      ...[
        [head, 0, 0, 0],
        [2, 0, 0, 0],
        [2, 0, 0, 0],
        [1, 0, bits, 0],
      ],
      ...[[packed, 0, 0, 0], new Array<number>(12).fill(0), [used, 0, 0, 0]],
      ...[[0, 0, 0, 0], ...rest],
    );
  const file = (all: Bytes) => stripped("bmp", all).file;

  it("loses what stands behind the picture", () => {
    const clean = bmp({}, PIXELS);
    expect(file(clean)).toEqual(clean);
    expect(file(bmp({ size: 98 }, PIXELS, PLACE))).toEqual(clean);
    // Some programs leave its size empty.
    expect(file(bmp({ size: 0 }, PIXELS, PLACE))).toEqual(clean);
    expect(file(bmp({ size: 0 }, PIXELS))).toEqual(bmp({ size: 0 }, PIXELS));
  });

  it("loses what stands before the picture, which stays where it is", () => {
    const start = 54 + PLACE.length;
    const size = start + 16;
    const empty = new Array<number>(PLACE.length).fill(0);
    expect(file(bmp({ start, size }, PLACE, PIXELS))).toEqual(
      bmp({ start, size }, empty, PIXELS),
    );
    // Colors aren't in the way.
    const colors = [9, 9, 9, 0];
    const own = bmp({ start: 58, size: 74, used: 1 }, colors, PIXELS);
    expect(file(own)).toEqual(own);
  });

  it("stays whole where its end isn't certain", () => {
    for (const kind of [{ head: 124 }, { packed: 3 }, { bits: 0 }, { bits: 7 }])
      expect(file(bmp(kind, PIXELS, PLACE))).toEqual(bmp(kind, PIXELS, PLACE));
    const short = bmp({}, PIXELS.slice(0, 9));
    expect(file(short)).toEqual(short);
  });
});

it("knows a file by what is in it, not by its name", () => {
  expect(kindOf(jpeg(1))).toBe("jpeg");
  expect(kindOf(png())).toBe("png");
  expect(kindOf(webp(VP8X(0)))).toBe("webp");
  expect(kindOf(bytes([0, 0, 0, 24], "ftypheic"))).toBe("heif");
  expect(kindOf(bytes([0, 0, 0, 24], "ftypqt  "))).toBe("video");
  expect(kindOf(bytes([0x1a, 0x45, 0xdf, 0xa3]))).toBe("video");
  expect(kindOf(bytes([0, 0, 0, 24], "ftypM4A "))).toBeNull();
  expect(kindOf(bytes("%PDF-1.7"))).toBeNull();
});
