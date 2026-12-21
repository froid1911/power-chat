/** Trims a name and returns it, or `undefined` when it is empty or too long. */
export function cleanName(name: string, maxLength = 100): string | undefined {
  const trimmed = name.trim();
  if (trimmed.length === 0 || trimmed.length > maxLength) return undefined;
  return trimmed;
}
