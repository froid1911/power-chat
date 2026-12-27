/**
 * Takes out of the pictures of an H.264 or HEVC video what a device wrote
 * between them: some cars and cameras put a place there, for every moment.
 */

/** "User data unregistered": free words of whoever made the video. */
const FREE_WORDS = 5;

function hasFreeWords(unit: Uint8Array, from: number): boolean {
  let at = from;
  // The last byte only fills up.
  while (at < unit.length - 1) {
    let type = 0;
    let size = 0;
    while (unit[at] === 0xff) type += unit[at++];
    type += unit[at++];
    while (unit[at] === 0xff) size += unit[at++];
    size += unit[at++];
    if (type === FREE_WORDS) return true;
    at += size;
  }
  return false;
}

/** How many bytes tell the length of a unit, by the codec's own description. */
export function lengthSize(
  codec: string | null,
  description: AllowSharedBufferSource | undefined,
): number | null {
  if (!description) return null;
  const bytes = ArrayBuffer.isView(description)
    ? new Uint8Array(
        description.buffer,
        description.byteOffset,
        description.byteLength,
      )
    : new Uint8Array(description);
  if (codec === "avc") return (bytes[4] & 3) + 1;
  if (codec === "hevc") return (bytes[21] & 3) + 1;
  return null;
}

/** One picture's bytes without such words. The same bytes, if there are none. */
export function withoutWords(
  data: Uint8Array,
  codec: "avc" | "hevc",
  size: number,
): Uint8Array {
  const kept: Uint8Array[] = [];
  let length = 0;
  for (let at = 0; at + size < data.length;) {
    let unit = 0;
    for (let i = 0; i < size; i++) unit = unit * 256 + data[at + i];
    const start = at + size;
    const end = start + unit;
    // Not written as expected: it is no use to guess.
    if (end > data.length) throw new Error("This video is broken.");
    const type = codec === "avc" ? data[start] & 31 : (data[start] >> 1) & 63;
    const isExtra = codec === "avc" ? type === 6 : type === 39 || type === 40;
    const head = codec === "avc" ? 1 : 2;
    if (!isExtra || !hasFreeWords(data.subarray(start, end), head)) {
      kept.push(data.subarray(at, end));
      length += end - at;
    }
    at = end;
  }
  if (length === data.length || length === 0) return data;
  const all = new Uint8Array(length);
  let at = 0;
  for (const part of kept) {
    all.set(part, at);
    at += part.length;
  }
  return all;
}
