/**
 * Whether a page of a file has a shape that can be seen when it is as wide as
 * the screen. A till roll or a long drawing has; a file made to do harm can
 * have pages that shrink to a line, or are kilometres long.
 */
export function canBeSeen({
  width,
  height,
}: {
  width: number;
  height: number;
}): boolean {
  const shape = width / height;
  return width > 0 && shape < 100 && shape > 1 / 200;
}
