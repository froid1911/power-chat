/** The letters shown for someone without a picture. */
export function initials(name: string): string {
  // Without the piece of an address that tells two people apart.
  const words = name
    .replace(/ \([0-9a-f]+\)$/i, "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return "?";
  // By character: an emoji is two units of a string, and half of one is broken.
  const [first, second] = words.map((word) => [...word]);
  return (
    second ? first[0] + second[0] : first.slice(0, 2).join("")
  ).toUpperCase();
}

/** Anyone may write a color into a document: nothing else gets into a style. */
export function tintOf(color: string | null | undefined): string {
  return color && /^#([\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.test(color)
    ? color
    : "#7a7290";
}
