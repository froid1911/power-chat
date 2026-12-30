/**
 * A small reader for the XML inside Office files. It keeps the names of
 * elements without their prefix, attributes and text, and nothing else. It
 * doesn't check that the XML is valid: an element that is never closed just
 * ends where its parent ends. Entities a file defines itself aren't followed.
 */
import { TOO_LARGE, Unreadable } from "./unreadable.js";

export type XmlElement = {
  /** The name without its prefix: `w:p` is `p`. */
  name: string;
  /** By name, with its prefix and without: `w:val` is also `val`. */
  attributes: Partial<Record<string, string>>;
  children: (XmlElement | string)[];
};

/** Elements further down are put here instead, so that nothing goes too deep. */
const DEEPEST = 150;
const MOST_ELEMENTS = 2_000_000;

const NAMED: Partial<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};

const local = (name: string) => name.slice(name.indexOf(":") + 1);

function decode(text: string): string {
  if (!text.includes("&")) return text;
  return text.replace(
    /&(?:#x([\da-f]{1,6})|#(\d{1,7})|(\w{1,10}));/gi,
    (...found) => {
      const [whole, hex, decimal, name] = found as Array<string | undefined>;
      if (name) return (Object.hasOwn(NAMED, name) && NAMED[name]) || whole!;
      const code = hex ? Number.parseInt(hex, 16) : Number(decimal);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole!;
    },
  );
}

const isSpace = (letter: string) =>
  letter === " " || letter === "\n" || letter === "\t" || letter === "\r";

function attributesOf(source: string): XmlElement["attributes"] {
  const attributes: XmlElement["attributes"] = {};
  const plain = new Set<string>();
  let at = 0;
  for (;;) {
    const equals = source.indexOf("=", at);
    if (equals === -1) return attributes;
    let from = equals + 1;
    while (from < source.length && isSpace(source[from])) from++;
    const quote = source[from];
    const end =
      quote === '"' || quote === "'" ? source.indexOf(quote, from + 1) : -1;
    if (end === -1) return attributes;
    const name = source.slice(at, equals).trim();
    const value = decode(source.slice(from + 1, end));
    const short = local(name);
    attributes[name] = value;
    if (short === name) plain.add(name);
    else if (!plain.has(short)) attributes[short] = value;
    at = end + 1;
  }
}

/** Where the tag that begins at `from` ends. A > within quotes doesn't end it. */
function endOfTag(xml: string, from: number): number {
  let at = from;
  for (;;) {
    const end = xml.indexOf(">", at);
    if (end === -1) return -1;
    // As many quotes before it as there have to be.
    let quote = "";
    for (let i = at; i < end; i++) {
      const letter = xml[i];
      if (quote) {
        if (letter === quote) quote = "";
      } else if (letter === '"' || letter === "'") quote = letter;
    }
    if (!quote) return end;
    const close = xml.indexOf(quote, end);
    if (close === -1) return -1;
    at = close + 1;
  }
}

/**
 * Reads XML into a tree. The element returned is a wrapper named `#root`.
 * With `deepest` it fails for what is further down, and moves nothing.
 */
export function parseXml(xml: string, deepest?: number): XmlElement {
  const root: XmlElement = { name: "#root", attributes: {}, children: [] };
  const open: XmlElement[] = [root];
  let left = MOST_ELEMENTS;
  let at = 0;
  while (at < xml.length) {
    const into = open[open.length - 1];
    const next = xml.indexOf("<", at);
    const text = xml.slice(at, next === -1 ? xml.length : next);
    if (text) into.children.push(decode(text));
    if (next === -1) break;
    const until = (mark: string) => {
      const end = xml.indexOf(mark, next + 2);
      return end === -1 ? xml.length : end + mark.length;
    };
    const kind = xml[next + 1];
    if (kind === "!") {
      if (xml.startsWith("<!--", next)) at = until("-->");
      else if (xml.startsWith("<![CDATA[", next)) {
        at = until("]]>");
        into.children.push(xml.slice(next + 9, at - 3));
      } else at = until(">");
      continue;
    }
    if (kind === "?") {
      at = until("?>");
      continue;
    }
    const end = endOfTag(xml, next + 1);
    if (end === -1) break;
    at = end + 1;
    if (kind === "/") {
      const name = local(xml.slice(next + 2, end).trim());
      const index = open.findLastIndex((each) => each.name === name);
      // A closing tag that matches nothing open is skipped.
      if (index > 0) open.length = index;
      continue;
    }
    if (left-- === 0) throw new Unreadable(TOO_LARGE);
    const closed = xml[end - 1] === "/";
    const source = xml.slice(next + 1, closed ? end - 1 : end);
    const space = source.search(/\s/);
    const element: XmlElement = {
      name: local(space === -1 ? source : source.slice(0, space)),
      attributes: space === -1 ? {} : attributesOf(source.slice(space)),
      children: [],
    };
    into.children.push(element);
    if (closed) continue;
    if (open.length < (deepest ?? DEEPEST)) open.push(element);
    else if (deepest) throw new Unreadable(TOO_LARGE);
  }
  return root;
}

export const elementsOf = (parent: XmlElement): XmlElement[] =>
  parent.children.filter(
    (child): child is XmlElement => typeof child !== "string",
  );

/** The child elements with this name. */
export const childrenNamed = (parent: XmlElement, name: string): XmlElement[] =>
  parent.children.filter(
    (child): child is XmlElement =>
      typeof child !== "string" && child.name === name,
  );

/** The first child with this name, or null. */
export const childNamed = (
  parent: XmlElement | null | undefined,
  name: string,
): XmlElement | null =>
  (parent?.children.find(
    (child) => typeof child !== "string" && child.name === name,
  ) as XmlElement | undefined) ?? null;

/** The first element with this name, anywhere below `parent`, or null. */
export function firstNamed(
  parent: XmlElement,
  name: string,
): XmlElement | null {
  for (const child of parent.children) {
    if (typeof child === "string") continue;
    if (child.name === name) return child;
    const below = firstNamed(child, name);
    if (below) return below;
  }
  return null;
}

/** All the text below an element, leaving out the elements named in `skip`. */
export function textOf(element: XmlElement, skip?: Set<string>): string {
  let text = "";
  for (const child of element.children) {
    if (typeof child === "string") text += child;
    else if (!skip?.has(child.name)) text += textOf(child, skip);
  }
  return text;
}

/**
 * The elements of one name in a long list, one after another, without
 * reading the whole list at once: the rows of a sheet can be a million.
 */
export function* eachNamed(xml: string, name: string): Generator<XmlElement> {
  const prefix = new RegExp(`<([\\w.-]+:)?${name}[\\s/>]`).exec(xml)?.[1] ?? "";
  const start = `<${prefix}${name}`;
  const close = `</${prefix}${name}>`;
  let at = 0;
  for (;;) {
    at = xml.indexOf(start, at);
    if (at === -1) return;
    const after = xml[at + start.length];
    if (after !== ">" && after !== "/" && !isSpace(after ?? "")) {
      at += start.length;
      continue;
    }
    const tagEnd = endOfTag(xml, at + 1);
    if (tagEnd === -1) return;
    // Only where there has to be one: the next may be far away, or nowhere.
    const isWhole = xml[tagEnd - 1] === "/";
    const end = isWhole ? tagEnd : xml.indexOf(close, tagEnd);
    const till = isWhole
      ? tagEnd + 1
      : end === -1
        ? xml.length
        : end + close.length;
    const [element] = elementsOf(parseXml(xml.slice(at, till)));
    if (element) yield element;
    at = till;
  }
}

const utf8 = new TextDecoder();
/** The text of an XML file. Some are written in UTF-16, with a mark. */
export const xmlIn = (bytes: Uint8Array | undefined): string =>
  !bytes
    ? ""
    : bytes[0] === 0xff && bytes[1] === 0xfe
      ? new TextDecoder("utf-16le").decode(bytes)
      : bytes[0] === 0xfe && bytes[1] === 0xff
        ? new TextDecoder("utf-16be").decode(bytes)
        : utf8.decode(bytes);

function pathFrom(folder: string, target: string): string {
  const steps = folder.split("/").filter(Boolean);
  for (const step of target.split(/[/\\]/)) {
    if (step === "..") steps.pop();
    else if (step && step !== ".") steps.push(step);
  }
  return steps.join("/").toLowerCase();
}

/** What a part of an Office file refers to, by the name it uses for it. */
export function targetsOf(
  parts: Map<string, Uint8Array>,
  part: string,
): Map<string, { path: string; outside: string | null; type: string }> {
  const folder = part.slice(0, part.lastIndexOf("/") + 1);
  const file = part.slice(folder.length);
  const found = new Map<
    string,
    { path: string; outside: string | null; type: string }
  >();
  const list = parseXml(xmlIn(parts.get(`${folder}_rels/${file}.rels`)));
  for (const { attributes } of childrenNamed(
    firstNamed(list, "Relationships") ?? list,
    "Relationship",
  )) {
    const { Target = "", TargetMode, Type = "" } = attributes;
    const id = attributes.Id ?? attributes.id;
    if (!id) continue;
    const outside = TargetMode?.toLowerCase() === "external" ? Target : null;
    const path = pathFrom(Target.startsWith("/") ? "" : folder, Target);
    const asWritten = pathFrom("", Target);
    found.set(id, {
      // Some programs write every path from the top, without saying so.
      path: !parts.has(path) && parts.has(asWritten) ? asWritten : path,
      outside,
      type: Type.slice(Type.lastIndexOf("/") + 1),
    });
  }
  return found;
}
