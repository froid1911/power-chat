/** What a saved web page can't do or load while it only shows. */

export type Wants = {
  /** Something in it acts: scripts, or what happens on a click. */
  scripts: boolean;
  /** Something in it comes from the internet: pictures, styles, fonts, scripts. */
  internet: boolean;
  /** It names the address on the internet that its paths start from. */
  base: boolean;
};

type Part = {
  localName: string;
  attributes: Iterable<{ name: string; value: string }>;
  textContent: string | null;
};

/** Data in a script element isn't one: JSON, templates, shaders. */
const ACTS = /^(?:module|(?:text|application)\/(?:x-)?(?:java|ecma)script)?$/i;
/** What browsers load without being asked. A frame stays empty also when it runs. */
const LOADS: Record<string, RegExp> = {
  img: /^(?:src|srcset)$/,
  source: /^(?:src|srcset)$/,
  script: /^src$/,
  video: /^(?:src|poster)$/,
  audio: /^src$/,
  track: /^src$/,
  input: /^src$/,
  body: /^background$/,
  image: /^(?:href|xlink:href)$/,
  use: /^(?:href|xlink:href)$/,
};
const STYLES = /(?:url\(\s*|@import\s+)["']?\s*(?:https?:)?\/\//i;
const NET = /^\s*(?:https?:)?\/\//i;

export function wantsOf(parts: Iterable<Part>): Wants {
  const wants = { scripts: false, internet: false, base: false };
  /** Paths count too, where the page says what they start from. */
  let fromNet = (value: string) => NET.test(value);
  let hasBase = false;
  for (const { localName: name, attributes, textContent } of parts) {
    const has = new Map([...attributes].map((a) => [a.name, a.value]));
    if (name === "base" && has.has("href") && !hasBase) {
      // Browsers take the first one, whatever is in it.
      hasBase = true;
      wants.base = NET.test(has.get("href") ?? "");
      if (wants.base)
        fromNet = (value) =>
          NET.test(value) || /^\s*[^\s#:]+(?:$|[?#\s])/.test(value);
    }
    if (name === "script" && ACTS.test(has.get("type")?.trim() ?? "")) {
      const text = textContent ?? "";
      wants.scripts ||= has.has("src") || text.trim() !== "";
      // A module brings its parts along by itself.
      wants.internet ||= /\b(?:from|import)\s*\(?\s*["']https?:\/\//.test(text);
    }
    // It does nothing by itself, but says where modules come from.
    if (name === "script" && /^\s*importmap\s*$/i.test(has.get("type") ?? ""))
      wants.internet ||= [
        ...(textContent ?? "").matchAll(/:\s*"((?:https?:|\.{0,2})\/[^"]*)"/gi),
      ].some(([, to]) => fromNet(to));
    if (name === "style") wants.internet ||= STYLES.test(textContent ?? "");
    if (
      name === "link" &&
      /\b(?:stylesheet|icon|preload|modulepreload)\b/i.test(
        has.get("rel") ?? "",
      )
    )
      wants.internet ||= fromNet(has.get("href") ?? "");
    for (const [attribute, value] of has) {
      const addresses =
        attribute === "srcset" ? value.split(/,\s|\s[\d.]+[wx],/) : [value];
      wants.scripts ||=
        attribute.startsWith("on") || /^\s*javascript:/i.test(value);
      wants.internet ||=
        (LOADS[name]?.test(attribute) && addresses.some(fromNet)) ||
        (attribute === "style" && STYLES.test(value));
    }
  }
  return wants;
}
