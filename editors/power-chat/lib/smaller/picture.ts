/**
 * Makes a picture smaller, turned the right way up and without its place.
 * Runs in the worker (worker.ts).
 */
import { type Kind, strip } from "./strip.js";
import type { Job, Outcome } from "./types.js";
import { NOT_SMALLER, renamed, stillTooLarge, tooLarge } from "./words.js";

/** The longer side of a photo. */
export const MOST_PIXELS = 2048;
const QUALITY = 0.82;
/** A screenshot that has to lose pixels keeps its letters as sharp as it can. */
const SHARP_QUALITY = 0.92;
/** Below this, making it smaller gains nobody anything. */
const SMALL_BYTES = 300 * 1024;
/** Up to this a screenshot keeps all its pixels. */
const SHARP_BYTES = 1024 * 1024;
/** A phone has no room to unfold more than this (4 bytes each). */
const MOST_AREA = 110_000_000;
/** Of the pixels in a drawing or a screenshot, so many are like the one beside. */
const FLAT = 0.4;

export type Facts = {
  kind: Kind;
  bytes: number;
  /** Null where it can't be told without drawing it. */
  width: number | null;
  height: number | null;
  moving: boolean;
};

/** Whether a picture is drawn anew, or only loses its place. */
export function drawsAnew(facts: Facts): boolean {
  const { kind, bytes, width, height, moving } = facts;
  if (kind === "gif" || moving) return false;
  if (!width || !height) return true;
  if (width * height > MOST_AREA) return false;
  return Math.max(width, height) > MOST_PIXELS || bytes > SMALL_BYTES;
}

/** The size it is drawn in: never larger than it is. */
export function drawnSize(
  width: number,
  height: number,
  most = MOST_PIXELS,
): { width: number; height: number } {
  const scale = Math.min(1, most / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/** Whether these pixels are drawn (letters, areas, lines) and not photographed. */
export function isDrawn(pixels: Uint8ClampedArray, width: number): boolean {
  let same = 0;
  let all = 0;
  for (let at = 0; at + 8 <= pixels.length; at += 4) {
    if ((at / 4 + 1) % width === 0) continue;
    all++;
    if (
      pixels[at] === pixels[at + 4] &&
      pixels[at + 1] === pixels[at + 5] &&
      pixels[at + 2] === pixels[at + 6]
    )
      same++;
  }
  return all > 0 && same / all >= FLAT;
}

type Sized = { size: number };

/**
 * Which one of a drawing's versions is sent: `whole` has every pixel, `less`
 * lost some. Sharp letters are worth some bytes, but not any number.
 */
export function bestDrawing<A extends Sized, B extends Sized>(
  whole: A,
  less: B | null,
): A | B {
  return less && whole.size > SHARP_BYTES && less.size < whole.size * 0.6
    ? less
    : whole;
}

/** Only what gains something takes the place of the original. */
export const isWorthIt = (made: Sized, was: Sized): boolean =>
  made.size < was.size * 0.95;

const canvasOf = (width: number, height: number) => {
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("There is nothing to draw on.");
  context.imageSmoothingQuality = "high";
  return { canvas, context };
};

function drawn(picture: ImageBitmap, size: { width: number; height: number }) {
  const { canvas, context } = canvasOf(size.width, size.height);
  context.drawImage(picture, 0, 0, size.width, size.height);
  return canvas;
}

const hasHoles = (canvas: OffscreenCanvas): boolean => {
  const { data } = (
    canvas.getContext("2d") as OffscreenCanvasRenderingContext2D
  ).getImageData(0, 0, canvas.width, canvas.height);
  for (let at = 3; at < data.length; at += 4) if (data[at] < 255) return true;
  return false;
};

/** WebP, or JPEG where the browser can't write that (Safari). */
async function written(
  canvas: OffscreenCanvas,
  quality: number,
): Promise<Blob | null> {
  const webp = await canvas.convertToBlob({ type: "image/webp", quality });
  if (webp.type === "image/webp") return webp;
  // JPEG would paint black what one can see through.
  if (hasHoles(canvas)) return null;
  const jpeg = await canvas.convertToBlob({ type: "image/jpeg", quality });
  return jpeg.type === "image/jpeg" ? jpeg : null;
}

/** Whether a WebP has every pixel as it was: colours and such may stand before them. */
export function isLossless(webp: Uint8Array<ArrayBuffer>): boolean {
  const view = new DataView(webp.buffer, webp.byteOffset, webp.byteLength);
  for (let at = 12; at + 8 <= webp.length;) {
    const name = String.fromCharCode(...webp.subarray(at, at + 4));
    if (name === "VP8L") return true;
    if (name === "VP8 ") return false;
    const length = view.getUint32(at + 4, true);
    at += 8 + length + (length % 2);
  }
  return false;
}

/** The same pixels in WebP without a loss, where the browser can write that. */
async function lossless(canvas: OffscreenCanvas): Promise<Blob | null> {
  const blob = await canvas.convertToBlob({ type: "image/webp", quality: 1 });
  if (blob.type !== "image/webp") return null;
  return isLossless(new Uint8Array(await blob.arrayBuffer())) ? blob : null;
}

/** Looks at a few places in it, as large as they are. */
function looksDrawn(picture: ImageBitmap): boolean {
  const side = 256;
  const { context } = canvasOf(side * 3, side * 3);
  const step = (length: number, i: number) =>
    -Math.max(0, Math.round(((length - side) * i) / 2));
  for (let i = 0; i < 9; i++) {
    const x = i % 3;
    const y = Math.floor(i / 3);
    context.save();
    context.beginPath();
    context.rect(x * side, y * side, side, side);
    context.clip();
    context.drawImage(
      picture,
      x * side + step(picture.width, x),
      y * side + step(picture.height, y),
    );
    context.restore();
  }
  // What is beside a small picture is empty, and says nothing.
  const width = Math.min(
    side * 3,
    picture.width < side ? picture.width : side * 3,
  );
  const height = picture.height < side ? picture.height : side * 3;
  return isDrawn(context.getImageData(0, 0, width, height).data, width);
}

/** The smaller picture, or null where this browser can't make one. */
async function draw(blob: Blob, kind: Kind, clean: Blob | null) {
  const picture = await createImageBitmap(blob);
  try {
    if (picture.width * picture.height > MOST_AREA) return null;
    const size = drawnSize(picture.width, picture.height);
    const less = drawn(picture, size);
    if ((kind === "png" || kind === "bmp") && looksDrawn(picture)) {
      const isWhole =
        size.width === picture.width && size.height === picture.height;
      const full = await lossless(isWhole ? less : drawn(picture, picture));
      const whole =
        full && (!clean || full.size < clean.size) ? full : (clean ?? full);
      const cut = isWhole ? null : await written(less, SHARP_QUALITY);
      return whole ? bestDrawing(whole, cut) : cut;
    }
    return await written(less, QUALITY);
  } finally {
    picture.close();
  }
}

/** Whether it opens. One that never did isn't worse than it was. */
async function opens(made: Blob): Promise<boolean> {
  try {
    const picture = await createImageBitmap(made);
    picture.close();
    return true;
  } catch {
    return false;
  }
}

const ENDINGS: Record<string, string> = {
  "image/webp": "webp",
  "image/jpeg": "jpg",
};

export async function makePicture(job: Job, kind: Kind): Promise<Outcome> {
  const { file, limit } = job;
  let clean: Blob | null = null;
  let facts: Facts = {
    kind,
    bytes: file.size,
    width: null,
    height: null,
    moving: false,
  };
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const { bytes: cleaned, ...rest } = strip(kind, bytes);
    clean = new Blob([cleaned], { type: file.type });
    facts = { ...facts, ...rest };
    if (!(await opens(clean)) && (await opens(file))) clean = null;
  } catch {
    // Not written as it should be. The browser may still draw it.
  }

  const canDraw = kind !== "gif" && !facts.moving;
  const anew =
    canDraw && !job.note && (job.size === "small" ? drawsAnew(facts) : false);
  let made: Blob | null = null;
  // Without a clean file, only a new picture is free of the place.
  if (anew || (canDraw && !clean)) {
    try {
      made = await draw(file, kind, clean);
      if (made && made !== clean && !(await opens(made))) made = null;
    } catch {
      made = null;
    }
  }
  const failed = anew && !made;
  if (made && clean && !isWorthIt(made, clean)) made = null;
  const ending = made && ENDINGS[made.type];
  if (ending && job.blocked.includes(ending) && clean) made = null;

  const best = made ?? clean;
  if (!best) return { as: "asks" };
  const sizes: Job["size"][] =
    clean && (made || job.size === "original") && canDraw
      ? ["small", "original"]
      : [];
  if (best.size > limit)
    return {
      as: "no",
      why: made
        ? stillTooLarge(file.size, made.size, limit)
        : tooLarge(file.size, limit),
      sizes,
    };
  const name = made && ending ? renamed(file.name, ending) : file.name;
  return {
    as: "ready",
    file: new File([best], name, { type: best.type }),
    sizes,
    note: job.note ?? (failed ? NOT_SMALLER : undefined),
  };
}
