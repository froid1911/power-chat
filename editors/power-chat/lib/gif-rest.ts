/**
 * A GIF moves for ever, and on a phone that costs: five of them in view nearly
 * double what a Pixel 9 Pro uses (530 to 934 mW, screen included), because
 * every picture is unpacked and drawn anew and the screen can't slow down. As
 * a video it is dearer still (1,092 mW). So on a phone a GIF plays for some
 * seconds and then stands still. A tap plays it again, and so does scrolling
 * back to it. On a computer it goes on as ever.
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
