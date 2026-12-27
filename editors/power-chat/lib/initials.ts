/** The letters shown for someone without a picture. */
export function initials(name: string): string {
  // Without the piece of an address that tells two people apart.
  const words = name
    .replace(/ \([0-9a-f]+\)$/i, "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return "?";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}
