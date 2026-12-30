/**
 * A GIF moves for ever, and on a phone that costs: five of them in view nearly
 * double what a Pixel 9 Pro uses (530 to 934 mW, screen included), because
 * every picture is unpacked and drawn anew and the screen can't slow down. As
 * a video it is dearer still (1,092 mW). So on a phone a GIF plays for some
 * seconds and then stands still. Its play button plays it again, and so does
 * scrolling back to it. On a computer it goes on as ever.
 */

/** How long a GIF moves each time, once it has loaded and is in view. */
export const PLAY_MS = 10_000;

const inView = (entries: { isIntersecting: boolean }[]) =>
  entries.at(-1)?.isIntersecting ?? false;

/** Calls `rest` when the picture has moved in view for long enough. Returns what stops it. */
export function restLater(
  image: HTMLImageElement,
  rest: () => void,
  ms = PLAY_MS,
): () => void {
  let seen = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const look = () => {
    clearTimeout(timer);
    if (seen && image.complete && image.naturalWidth > 0)
      timer = setTimeout(rest, ms);
  };
  const observer = new IntersectionObserver((entries) => {
    seen = inView(entries);
    look();
  });
  observer.observe(image);
  image.addEventListener("load", look);
  return () => {
    clearTimeout(timer);
    observer.disconnect();
    image.removeEventListener("load", look);
  };
}

/** Calls `play` when what stands still comes back into view. Returns what stops it. */
export function playWhenBack(still: Element, play: () => void): () => void {
  let left = false;
  const observer = new IntersectionObserver((entries) => {
    if (!inView(entries)) left = true;
    else if (left) play();
  });
  observer.observe(still);
  return () => observer.disconnect();
}

/** So much of a file is read at most: longer pictures than this are rare. */
const HEAD_BYTES = 4 * 1024 * 1024;

/**
 * Whether a GIF file moves without an end. One with a single picture has
 * nothing to play, and one that ends by itself would lose its last picture.
 */
export async function movesForever(url: string): Promise<boolean> {
  const file = await (await fetch(url)).blob();
  const head = await file.slice(0, HEAD_BYTES).arrayBuffer();
  const bytes = new Uint8Array(head);
  const text = (from: number, to: number) =>
    String.fromCharCode(...bytes.subarray(from, to));
  if (text(0, 4) !== "GIF8") return false;
  const colors = (packed: number) =>
    packed & 0x80 ? 3 * 2 ** ((packed & 7) + 1) : 0;
  let at = 13 + colors(bytes[10]);
  let frames = 0;
  let repeats = false;
  while (at < bytes.length && frames < 2) {
    if (bytes[at] === 0x2c) {
      frames++;
      at += 11 + colors(bytes[at + 9]);
    } else if (bytes[at] === 0x21) {
      if (
        bytes[at + 1] === 0xff &&
        /^(NETSCAPE2\.0|ANIMEXTS1\.0)$/.test(text(at + 3, at + 14)) &&
        bytes[at + 15] === 1
      )
        // Any other number says how often.
        repeats = bytes[at + 16] === 0 && bytes[at + 17] === 0;
      at += 2;
    } else break;
    while (bytes[at]) at += bytes[at] + 1;
    at++;
  }
  const isCut = at >= bytes.length && file.size > HEAD_BYTES;
  return repeats && (frames > 1 || isCut);
}

/**
 * Draws a picture as it shows in a box of this size, however large it is
 * itself: a phone has little memory for canvases. False where it can't.
 */
export function drawStill(
  image: HTMLImageElement,
  canvas: HTMLCanvasElement,
  { w, h }: { w: number; h: number },
): boolean {
  canvas.width = Math.round(w * devicePixelRatio);
  canvas.height = Math.round(h * devicePixelRatio);
  const context = canvas.getContext("2d");
  if (!context) return false;
  const { naturalWidth, naturalHeight } = image;
  const fit =
    getComputedStyle(image).objectFit === "cover" ? Math.max : Math.min;
  const scale = fit(canvas.width / naturalWidth, canvas.height / naturalHeight);
  const [width, height] = [naturalWidth * scale, naturalHeight * scale];
  context.imageSmoothingQuality = "high";
  try {
    context.drawImage(
      image,
      (canvas.width - width) / 2,
      (canvas.height - height) / 2,
      width,
      height,
    );
    return true;
  } catch {
    return false;
  }
}
