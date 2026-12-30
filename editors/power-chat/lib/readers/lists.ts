/** Numbers and signs in front of list items, as Word and PowerPoint write them. */

/** 1 is a, 26 is z, 27 is aa. */
export function asLetters(value: number): string {
  if (!Number.isInteger(value) || value <= 0) return String(value);
  let rest = value;
  let letters = "";
  while (rest > 0) {
    rest--;
    letters = String.fromCharCode(97 + (rest % 26)) + letters;
    rest = Math.floor(rest / 26);
  }
  return letters;
}

const ROMAN: [number, string][] = [
  [1000, "M"],
  [900, "CM"],
  [500, "D"],
  [400, "CD"],
  [100, "C"],
  [90, "XC"],
  [50, "L"],
  [40, "XL"],
  [10, "X"],
  [9, "IX"],
  [5, "V"],
  [4, "IV"],
  [1, "I"],
];

export function asRoman(value: number): string {
  // Two billion would be two million letters.
  if (!Number.isInteger(value) || value <= 0 || value > 3999)
    return String(value);
  let rest = value;
  let letters = "";
  for (const [size, numeral] of ROMAN) {
    while (rest >= size) {
      letters += numeral;
      rest -= size;
    }
  }
  return letters;
}

/** Signs of the font Wingdings, which phones don't have, and the dot of Symbol. */
const SYMBOLS: Partial<Record<number, string>> = {
  0xf020: " ",
  0xf0b7: "•",
  0xf0a7: "▪",
  0xf0d8: "➢",
  0xf076: "❖",
  0xf0fc: "✓",
  0xf0fb: "✗",
  0xf06f: "□",
  0xf0a8: "□",
  0xf071: "❑",
  0xf0fe: "☑",
  0xf0fd: "☒",
  0xf078: "☒",
  0xf0a1: "○",
  0xf06c: "●",
  0xf06e: "■",
  0xf075: "◆",
  0xf0e0: "→",
  0xf0e8: "➔",
  0xf0f0: "⇨",
  0xf0ab: "★",
  0xf04a: "☺",
};

/** Those of Wingdings 3, where the same numbers are arrows. */
const ARROWS: Partial<Record<number, string>> = {
  0xf070: "▲",
  0xf071: "▼",
  0xf074: "◀",
  0xf075: "▶",
  0xf07c: "◀",
  0xf07d: "▶",
};

/** Those of the font Symbol, where the same numbers are Greek and mathematics. */
const GREEK: Partial<Record<number, string>> = Object.fromEntries(
  (
    [
      [
        0xf021,
        "!∀#∃%&∋()∗+,−./0123456789:;<=>?≅ΑΒΧΔΕΦΓΗΙϑΚΛΜΝΟΠΘΡΣΤΥςΩΞΨΖ[∴]⊥_‾αβχδεφγηιϕκλμνοπθρστυϖωξψζ{|}∼",
      ],
      [
        0xf0a1,
        "ϒ′≤⁄∞ƒ♣♦♥♠↔←↑→↓°±″≥×∝∂•÷≠≡≈…│─↵ℵℑℜ℘⊗⊕∅∩∪⊃⊇⊄⊂⊆∈∉∠∇®©™∏√⋅¬∧∨⇔⇐⇑⇒⇓◊⟨®©™∑⎛⎜⎝⎡⎢⎣⎧⎨⎩⎪•⟩∫⌠⎮⌡⎞⎟⎠⎤⎥⎦⎫⎬⎭",
      ],
    ] as const
  ).flatMap(([from, signs]) =>
    Array.from(signs, (sign, at) => [from + at, sign]),
  ),
);

/** Signs that no other font has. */
const isOwnSign = (code: number): boolean =>
  (code >= 0xe000 && code <= 0xf8ff) ||
  (code >= 0xf0000 && code <= 0xffffd) ||
  (code >= 0x100000 && code <= 0x10fffd);

/** Text with such signs as every font has them. */
export const symbolsIn = (text: string): string =>
  Array.from(text, (letter) => {
    const code = letter.codePointAt(0) ?? 0;
    return SYMBOLS[code] ?? (isOwnSign(code) ? "•" : letter);
  }).join("");

/** Text that is written in one of those fonts, also with usual letters: § for ▪. */
export const lettersAsSymbols = (text: string, font: string): string => {
  const signs = /wingdings ?3/i.test(font)
    ? ARROWS
    : /^\s*symbol\s*$/i.test(font)
      ? GREEK
      : {};
  return symbolsIn(
    Array.from(text, (letter) => {
      const own = letter.codePointAt(0) ?? 0;
      const code = own > 0x20 && own < 0x100 ? 0xf000 + own : own;
      return signs[code] ?? String.fromCodePoint(code);
    }).join(""),
  );
};

/**
 * The same for the text of a Word file, which can be plain words with such a
 * font: a letter whose sign isn't known here stays, and in the font Symbol
 * each but the dot of a list.
 */
export const signsIn = (text: string, font: string | null): string => {
  const name = font?.trim().toLowerCase() ?? "";
  const signs = /^wingdings ?3$/.test(name)
    ? ARROWS
    : name === "wingdings"
      ? SYMBOLS
      : name === "symbol"
        ? GREEK
        : {};
  // Their numbers stand for other signs than those of Wingdings.
  const others = /^(?:wingdings ?[23]|webdings)/.test(name);
  return symbolsIn(
    Array.from(text, (letter) => {
      const own = letter.codePointAt(0) ?? 0;
      if (name === "symbol" && own < 0x100 && own !== 0xb7) return letter;
      const sign = signs[own < 0x100 ? 0xf000 + own : own];
      return sign ?? (others && isOwnSign(own) ? "•" : letter);
    }).join(""),
  );
};

export const isSymbolFont = (font: string | null | undefined): font is string =>
  /^(?:symbol|wingdings|webdings)/i.test(font?.trim() ?? "");
