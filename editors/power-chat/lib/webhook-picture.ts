/** Makes a webhook's picture out of a file that someone chose. */

/** Its sides, in pixels. */
const SIDE = 128;
/** The server takes 48 KB; what is written around the picture counts here. */
const MAX_LENGTH = 48 * 1024;

export const PICTURE_TYPES =
  "image/png,image/jpeg,image/webp,image/gif,image/avif";

/** The largest square in the middle of a picture. */
export function middleOf(width: number, height: number) {
  const side = Math.min(width, height);
  return { x: (width - side) / 2, y: (height - side) / 2, side };
}

/**
 * How it may be written, best first. A browser that can't write WebP writes
 * PNG instead; for a photo that can be too much, and JPEG does.
 */
const WAYS: Array<[type: string, quality?: number]> = [
  ["image/webp", 0.9],
  ["image/png"],
  ["image/webp", 0.6],
  ["image/jpeg", 0.8],
];

/** The first way of writing it that is short enough. */
export function shortEnough(
  write: (type: string, quality?: number) => string,
): string | null {
  for (const [type, quality] of WAYS) {
    const url = write(type, quality);
    if (/^data:image\/(png|jpeg|webp);/.test(url) && url.length < MAX_LENGTH)
      return url;
  }
  return null;
}

export async function squarePicture(file: Blob): Promise<string> {
  const picture = await createImageBitmap(file).catch(() => {
    throw new Error("This file can't be read as a picture. Try a PNG or JPEG.");
  });
  const canvas = document.createElement("canvas");
  canvas.width = SIDE;
  canvas.height = SIDE;
  const pen = canvas.getContext("2d");
  if (!pen) throw new Error("This browser can't draw the picture.");
  const { x, y, side } = middleOf(picture.width, picture.height);
  pen.imageSmoothingQuality = "high";
  pen.drawImage(picture, x, y, side, side, 0, 0, SIDE, SIDE);
  picture.close();
  const url = shortEnough((type, quality) => canvas.toDataURL(type, quality));
  if (!url) throw new Error("This picture can't be made small enough.");
  return url;
}
