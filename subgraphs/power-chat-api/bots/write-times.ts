/** What stands in place of a moment depends on where it was written. */
import {
  HTML_PART,
  HTML_TAG,
  linkTo,
  MARK,
  type Seen,
  spanInWords,
  stampOf,
  tagOf,
  withTimes,
} from "../../../editors/power-chat/lib/moments.js";

type How = "LINK" | "PAGE" | "WORDS" | "CODE";
function written(text: string, seen: Seen, how: How) {
  if (!text.includes(":")) return text;
  return withTimes(text, seen, ({ moments, isMark }, words) => {
    switch (how) {
      case "LINK":
        return moments.map(linkTo).join("–");
      case "PAGE":
        return moments.map(tagOf).join("–");
      case "WORDS":
        return spanInWords(moments);
      case "CODE":
        // Preserve the precision of an existing machine timestamp.
        return !isMark && /^\d{4}-\d\d-\d\dT/.test(words)
          ? null
          : moments.map(({ at }) => stampOf(at)).join("–");
    }
  });
}

const PAGE_PART = new RegExp(
  String.raw`${HTML_PART}|<time\b[^<>]*>\s*${MARK}\s*<\/time>|${HTML_TAG}`,
  "gi",
);
const ONE_TIME = new RegExp(
  String.raw`^<time\b[^<>]*>\s*(${MARK})\s*<\/time>$`,
  "i",
);

/** Attributes and titles take only words. A time has just one tag. */
export function timesInPage(html: string, seen: Seen, plain = false) {
  let last = 0;
  let made = "";
  const how = plain ? "WORDS" : "PAGE";
  for (const match of html.matchAll(PAGE_PART)) {
    const [part, element] = match;
    made += written(html.slice(last, match.index), seen, how);
    const mark = ONE_TIME.exec(part)?.[1];
    made += mark
      ? written(mark, seen, how)
      : written(
          part,
          seen,
          element && element.toLowerCase() !== "title" ? "CODE" : "WORDS",
        );
    last = match.index + part.length;
  }
  return made + written(html.slice(last), seen, how);
}

// A link's name may itself contain a double-bracketed mark.
const INLINE =
  /(?<!`)(``?)(?!`)[^\n]*?\1(?!`)|\[((?:\\.|[^[\]\\\n]|\[\[[^[\]\n]*\]\]|\[[^[\]\n]*\])*)\](\([^\n)]*\))/g;
export function timesInAnswer(text: string, seen: Seen, plain = false) {
  return text
    .split("```")
    .map((part, i) => {
      if (i % 2 === 1)
        return /^html[ \t]*\r?\n/i.test(part)
          ? timesInPage(part, seen, plain)
          : written(part, seen, "CODE");
      let made = "";
      let last = 0;
      const how = plain ? "WORDS" : "LINK";
      for (const match of part.matchAll(INLINE)) {
        made += written(part.slice(last, match.index), seen, how);
        const [whole, ticks, label, to] = match;
        if (ticks) made += written(whole, seen, "CODE");
        else {
          const words = written(label, seen, "WORDS");
          made += /^\(\s*<?\s*\?time=/.test(to) ? words : `[${words}]${to}`;
        }
        last = match.index + match[0].length;
      }
      return made + written(part.slice(last), seen, how);
    })
    .join("```");
}

export const timesInCode = (text: string, seen: Seen) =>
  written(text, seen, "CODE");
