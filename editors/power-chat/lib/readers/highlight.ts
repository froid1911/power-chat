/**
 * Colours for source code, by highlight.js. It says which piece of a text is
 * what, and the app draws the pieces: no HTML is made of a file.
 */
import hljs from "@highlightjs/cdn-assets/es/core.min.js";
import bash from "@highlightjs/cdn-assets/es/languages/bash.min.js";
import c from "@highlightjs/cdn-assets/es/languages/c.min.js";
import clojure from "@highlightjs/cdn-assets/es/languages/clojure.min.js";
import cmake from "@highlightjs/cdn-assets/es/languages/cmake.min.js";
import cpp from "@highlightjs/cdn-assets/es/languages/cpp.min.js";
import csharp from "@highlightjs/cdn-assets/es/languages/csharp.min.js";
import css from "@highlightjs/cdn-assets/es/languages/css.min.js";
import dart from "@highlightjs/cdn-assets/es/languages/dart.min.js";
import diff from "@highlightjs/cdn-assets/es/languages/diff.min.js";
import dockerfile from "@highlightjs/cdn-assets/es/languages/dockerfile.min.js";
import elixir from "@highlightjs/cdn-assets/es/languages/elixir.min.js";
import go from "@highlightjs/cdn-assets/es/languages/go.min.js";
import graphql from "@highlightjs/cdn-assets/es/languages/graphql.min.js";
import haskell from "@highlightjs/cdn-assets/es/languages/haskell.min.js";
import http from "@highlightjs/cdn-assets/es/languages/http.min.js";
import ini from "@highlightjs/cdn-assets/es/languages/ini.min.js";
import java from "@highlightjs/cdn-assets/es/languages/java.min.js";
import javascript from "@highlightjs/cdn-assets/es/languages/javascript.min.js";
import json from "@highlightjs/cdn-assets/es/languages/json.min.js";
import kotlin from "@highlightjs/cdn-assets/es/languages/kotlin.min.js";
import latex from "@highlightjs/cdn-assets/es/languages/latex.min.js";
import lua from "@highlightjs/cdn-assets/es/languages/lua.min.js";
import makefile from "@highlightjs/cdn-assets/es/languages/makefile.min.js";
import markdown from "@highlightjs/cdn-assets/es/languages/markdown.min.js";
import nginx from "@highlightjs/cdn-assets/es/languages/nginx.min.js";
import nix from "@highlightjs/cdn-assets/es/languages/nix.min.js";
import perl from "@highlightjs/cdn-assets/es/languages/perl.min.js";
import php from "@highlightjs/cdn-assets/es/languages/php.min.js";
import powershell from "@highlightjs/cdn-assets/es/languages/powershell.min.js";
import protobuf from "@highlightjs/cdn-assets/es/languages/protobuf.min.js";
import python from "@highlightjs/cdn-assets/es/languages/python.min.js";
import r from "@highlightjs/cdn-assets/es/languages/r.min.js";
import ruby from "@highlightjs/cdn-assets/es/languages/ruby.min.js";
import rust from "@highlightjs/cdn-assets/es/languages/rust.min.js";
import scala from "@highlightjs/cdn-assets/es/languages/scala.min.js";
import sql from "@highlightjs/cdn-assets/es/languages/sql.min.js";
import swift from "@highlightjs/cdn-assets/es/languages/swift.min.js";
import typescript from "@highlightjs/cdn-assets/es/languages/typescript.min.js";
import xml from "@highlightjs/cdn-assets/es/languages/xml.min.js";
import yaml from "@highlightjs/cdn-assets/es/languages/yaml.min.js";

/** What a piece of code is, for its colour; plain where nothing is said. */
export type Tone =
  | "comment"
  | "string"
  | "number"
  | "keyword"
  | "name"
  | "type"
  | "key"
  | "tag"
  | "added"
  | "removed"
  | "part"
  | "strong"
  | "soft"
  | "link";
export type Piece = string | [Tone, string];

const TONES: Partial<Record<string, Tone>> = {
  comment: "comment",
  quote: "comment",
  doctag: "keyword",
  string: "string",
  regexp: "string",
  char: "string",
  code: "string",
  number: "number",
  literal: "number",
  symbol: "number",
  bullet: "number",
  keyword: "keyword",
  "template-tag": "keyword",
  operator: "keyword",
  title: "name",
  section: "strong",
  strong: "strong",
  emphasis: "soft",
  type: "type",
  built_in: "type",
  class: "type",
  attr: "key",
  attribute: "key",
  property: "key",
  variable: "key",
  "template-variable": "key",
  params: undefined,
  name: "tag",
  tag: "tag",
  selector: "tag",
  meta: "part",
  addition: "added",
  deletion: "removed",
  link: "link",
};

/** `title.class.inherited` has the colour of `title.class`, or of `title`. */
function toneOf(scope: string | undefined): Tone | undefined {
  if (!scope) return undefined;
  if (scope.startsWith("title.class")) return "type";
  const [first] = scope.split(/[.-]/);
  return TONES[scope] ?? TONES[first];
}

/** Collects the pieces, where highlight.js would write HTML. */
class Pieces {
  pieces: Piece[] = [];
  private open: string[] = [];

  addText(text: string) {
    if (!text) return;
    const tone = toneOf(this.open.at(-1));
    const last = this.pieces.at(-1);
    if (
      last === undefined ||
      (typeof last === "string" ? undefined : last[0]) !== tone
    )
      this.pieces.push(tone ? [tone, text] : text);
    else if (typeof last === "string")
      this.pieces[this.pieces.length - 1] = last + text;
    else last[1] += text;
  }
  openNode(scope: string) {
    this.open.push(scope);
  }
  closeNode() {
    this.open.pop();
  }
  startScope(scope: string) {
    this.openNode(scope);
  }
  endScope() {
    this.closeNode();
  }
  __addSublanguage({ pieces }: Pieces) {
    this.pieces.push(...pieces);
  }
  closeAllNodes() {}
  finalize() {}
  toHTML() {
    return "";
  }
}

const own = hljs.newInstance();
own.configure({ __emitter: Pieces });
const languages = {
  ...{ bash, c, clojure, cmake, cpp, csharp, css, dart, diff, dockerfile },
  ...{ elixir, go, graphql, haskell, http, ini, java, javascript, json },
  ...{ kotlin, latex, lua, makefile, markdown, nginx, nix, perl, php },
  ...{ powershell, protobuf, python, r, ruby, rust, scala, sql },
  ...{ swift, typescript, xml, yaml },
};
for (const [name, language] of Object.entries(languages))
  own.registerLanguage(name, language);

own.registerLanguage("solidity", (h) => ({
  keywords: {
    keyword:
      "pragma import contract interface library abstract is using for function " +
      "modifier event error struct enum mapping constructor fallback receive " +
      "public private internal external pure view payable virtual override " +
      "constant immutable indexed anonymous memory storage calldata returns " +
      "return if else while do break continue try catch revert require assert " +
      "emit new delete unchecked assembly as from type",
    type: "address bool string bytes byte uint int fixed ufixed var",
    literal: "true false wei gwei ether seconds minutes hours days weeks years",
    built_in: "msg block tx abi this super keccak256 sha256 ecrecover",
  },
  contains: [
    h.C_LINE_COMMENT_MODE,
    h.C_BLOCK_COMMENT_MODE,
    h.QUOTE_STRING_MODE,
    h.APOS_STRING_MODE,
    { scope: "type", begin: /\b(?:u?int|bytes)\d+\b/ },
    {
      scope: "number",
      begin: /\b(?:0x[\da-fA-F_]+|\d[\d_]*(?:\.\d+)?(?:e\d+)?)\b/,
    },
    {
      begin: [/\b(?:contract|interface|library|struct|enum)/, /\s+/, /\w+/],
      beginScope: { 1: "keyword", 3: "title.class" },
    },
    {
      begin: [/\b(?:function|modifier|event|error)/, /\s+/, /\w+/],
      beginScope: { 1: "keyword", 3: "title.function" },
    },
  ],
}));

/** Every piece is an element on the page, so a long file isn't coloured to its end. */
export const MOST_COLOURED = 120_000;

/** The text in pieces. Together they are the text, letter for letter. */
export function highlight(text: string, language: string | null): Piece[] {
  if (!language || text.length === 0) return [text];
  // Up to the end of a line.
  const end =
    text.length <= MOST_COLOURED
      ? text.length
      : text.lastIndexOf("\n", MOST_COLOURED) + 1 || MOST_COLOURED;
  const { _emitter } = own.highlight(text.slice(0, end), {
    language,
    ignoreIllegals: true,
  }) as unknown as { _emitter: Pieces };
  const { pieces } = _emitter;
  return end < text.length ? [...pieces, text.slice(end)] : pieces;
}
