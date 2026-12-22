/** Trims a name and returns it, or `undefined` when it is empty or too long. */
export function cleanName(name: string, maxLength = 100): string | undefined {
  const trimmed = name.trim();
  if (trimmed.length === 0 || trimmed.length > maxLength) return undefined;
  return trimmed;
}

/**
 * Letters from other scripts that look like Latin ones, read as the Latin
 * letter they copy. Capitals and small letters differ: Greek Ν looks like N,
 * its small ν like v.
 */
const LOOK_ALIKES: Record<string, string> = {
  // Cyrillic capitals and small letters
  А: "A",
  В: "B",
  Е: "E",
  К: "K",
  М: "M",
  Н: "H",
  О: "O",
  Р: "P",
  С: "C",
  Т: "T",
  У: "Y",
  Х: "X",
  І: "I",
  Ј: "J",
  Ѕ: "S",
  а: "a",
  е: "e",
  ё: "e",
  к: "k",
  о: "o",
  р: "p",
  с: "c",
  у: "y",
  х: "x",
  і: "i",
  ї: "i",
  ј: "j",
  ѕ: "s",
  ԁ: "d",
  һ: "h",
  ӏ: "l",
  // Greek capitals and small letters
  Α: "A",
  Β: "B",
  Ε: "E",
  Ζ: "Z",
  Η: "H",
  Ι: "I",
  Κ: "K",
  Μ: "M",
  Ν: "N",
  Ο: "O",
  Ρ: "P",
  Τ: "T",
  Υ: "Y",
  Χ: "X",
  α: "a",
  ι: "i",
  κ: "k",
  ν: "v",
  ο: "o",
  ρ: "p",
  υ: "u",
  χ: "x",
};

/**
 * What two member names are compared by, as @mentions read them: without
 * case, spaces or punctuation, with full-width forms and look-alike letters
 * read as the plain Latin ones. A name of only symbols, such as emoji,
 * compares as itself.
 */
export function nameKey(name: string): string {
  const plain = [...name.normalize("NFKC")]
    .map((char) => LOOK_ALIKES[char] ?? char)
    .join("")
    .toLowerCase();
  const letters = plain.replace(/[^\p{L}\p{N}]/gu, "");
  return letters || plain.replace(/\s/g, "");
}

/** Names @mentions use for everyone, which no member can take. */
export const RESERVED_NAME_KEYS = new Set(["everyone", "here"]);
