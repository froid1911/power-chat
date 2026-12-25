/**
 * What a file can be shown as. Its name decides before its type: browsers
 * call a `.ts` file a video, and most source code nothing at all.
 */
import type { Attachment } from "./api.js";
import { extensionOf } from "./files.js";

/** `old` are the Office formats from before 2007, which nothing here reads. */
export type FileKind =
  | "markdown"
  | "text"
  | "table"
  | "pdf"
  | "word"
  | "sheets"
  | "slides"
  | "page"
  | "picture"
  | "video"
  | "audio"
  | "archive"
  | "old";

const EXTENSIONS: Record<FileKind, string> = {
  markdown: "md markdown mdown mkd mdx mdc",
  text:
    "txt text log out err nfo diff patch json jsonc json5 jsonl ndjson geojson " +
    "webmanifest har ipynb map lock yaml yml toml ini cfg conf config env " +
    "properties editorconfig xml xsd xsl xslt rss atom plist gpx kml svelte vue " +
    "astro js mjs cjs jsx ts mts cts tsx css scss sass less graphql gql prisma " +
    "sql py pyi ipy rb php java kt kts scala sc groovy gradle c h cc cpp cxx " +
    "hh hpp hxx ino cs vb fs fsx go rs swift m mm dart lua pl pm r jl ex exs " +
    "erl hrl hs lhs clj cljs cljc edn elm ml mli nim zig v sol vy move cairo " +
    "wat asm s sh bash zsh fish ksh ps1 psm1 psd1 bat cmd vbs vbe wsf jse reg " +
    "url nix tf tfvars hcl proto thrift cmake mk mak dockerfile containerfile " +
    "service timer rst adoc asciidoc org tex bib sty cls srt vtt ass ics vcf " +
    "eml pem crt cer csr key pub asc sig sha256 sha512 md5 ejs hbs liquid pug " +
    "http rest snap tmpl template example sample",
  table: "csv tsv tab",
  pdf: "pdf",
  word: "docx docm dotx dotm",
  sheets: "xlsx xlsm xltx xltm",
  slides: "pptx pptm ppsx ppsm potx potm",
  page: "html htm xhtml",
  picture:
    "svg png apng jpg jpeg jfif gif webp avif bmp ico heic heif tif tiff jxl",
  video: "mp4 m4v webm ogv mov mkv",
  audio: "mp3 m4a aac ogg oga opus wav flac weba",
  // Many files are ZIPs by another name; .phd is a document from Powerhouse.
  archive:
    "zip phd phdm jar war apk aar ipa xpi crx vsix whl nupkg cbz kmz 3mf " +
    "sketch tar tgz gz",
  old: "doc dot xls xlt xlsb ppt pps pot",
};

const BY_EXTENSION = new Map(
  Object.entries(EXTENSIONS).flatMap(([kind, names]) =>
    names.split(" ").map((name) => [name, kind as FileKind] as const),
  ),
);

/** Files that say by their whole name that they are text: .env.local, Dockerfile. */
const PLAIN_NAME =
  /^(?:\.(?!ds_store$)[\w-][\w.-]*|(?:docker|container|make|jenkins|proc|gem|rake|vagrant|brew|caddy|just|pod|pip)file(?:\.[\w-]+)?|readme|licen[cs]e|copying|notice|authors|contributors|codeowners|change(?:log|s)|todo|version|owners)$/i;

const BY_TYPE: Array<[RegExp, FileKind]> = [
  [/^text\/(x-)?markdown$/, "markdown"],
  [/^text\/(csv|tab-separated-values)$/, "table"],
  [/^(text\/html|application\/xhtml\+xml)$/, "page"],
  [/^application\/pdf$/, "pdf"],
  [/wordprocessingml\.document$/, "word"],
  [/spreadsheetml\.sheet$/, "sheets"],
  [/presentationml\.presentation$/, "slides"],
  [/^application\/(msword|vnd\.ms-(excel|powerpoint))$/, "old"],
  [/^application\/(x-)?(zip|zip-compressed|tar|gzip)$/, "archive"],
  [
    /^image\/(svg\+xml|png|apng|jpeg|gif|webp|avif|bmp|x-icon|heic|heif|tiff|jxl)$/,
    "picture",
  ],
  [/^video\/(mp4|webm|ogg|quicktime|x-matroska|x-m4v)$/, "video"],
  [/^audio\//, "audio"],
  [
    /^text\/|^application\/(.+\+)?(json|xml|yaml|toml|javascript|typescript|sql|graphql|x-sh|x-httpd-php)$/,
    "text",
  ],
];

export type Named = Pick<Attachment, "fileName" | "mimeType">;

/** What a file can be shown as, or null. */
export function kindOf({ fileName, mimeType }: Named): FileKind | null {
  const known = BY_EXTENSION.get(extensionOf(fileName));
  if (known) return known;
  if (PLAIN_NAME.test(fileName)) return "text";
  const type = mimeType.toLowerCase().split(";")[0].trim();
  return BY_TYPE.find(([types]) => types.test(type))?.[1] ?? null;
}

/** Larger files are only for downloading: a phone has no room for more. */
const MOST_BYTES = 64 * 1024 * 1024;

/** Whether a file can be shown over the whole window. */
export const canOpen = (file: Named & { sizeBytes: number }): boolean => {
  const kind = kindOf(file);
  return kind !== null && kind !== "old" && file.sizeBytes <= MOST_BYTES;
};

/** Up to this size a message shows the beginning of a text by itself. */
const MOST_BY_ITSELF = 512 * 1024;

/** Whether a message shows how a file begins, rather than a card. */
export function showsInside(file: Named & { sizeBytes: number }): boolean {
  const kind = kindOf(file);
  return (
    (kind === "markdown" ||
      kind === "text" ||
      kind === "table" ||
      kind === "page") &&
    file.sizeBytes > 0 &&
    file.sizeBytes <= MOST_BY_ITSELF
  );
}

/**
 * How high the beginning of a file is in a message. It follows from the size
 * alone, which is known before the file is there, so nothing moves when it is.
 */
export function heightInside(sizeBytes: number): number {
  if (sizeBytes <= 80) return 68;
  if (sizeBytes <= 320) return 128;
  if (sizeBytes <= 900) return 208;
  return 300;
}

const TYPES: Partial<Record<string, string>> = {
  svg: "image/svg+xml",
  jpg: "image/jpeg",
  jfif: "image/jpeg",
  ico: "image/x-icon",
  tif: "image/tiff",
  mov: "video/quicktime",
  mkv: "video/x-matroska",
  m4v: "video/mp4",
  ogv: "video/ogg",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  oga: "audio/ogg",
  opus: "audio/ogg",
  weba: "audio/webm",
};

/**
 * The type under which the browser shows a picture, a video or a sound. The
 * server hands out everything it doesn't know as plain bytes.
 */
export function typeToShow({ fileName, mimeType }: Named): string {
  const extension = extensionOf(fileName);
  const kind = BY_EXTENSION.get(extension);
  if (kind === "picture" || kind === "video" || kind === "audio") {
    const group = kind === "picture" ? "image" : kind;
    return TYPES[extension] ?? `${group}/${extension}`;
  }
  return mimeType;
}

/**
 * The type for an address that a picture, a video or a sound gets in the page.
 * The sender chooses the type of a file, and someone may open the address in a
 * tab of its own: as a web page, or as XML of any kind, it would run there as
 * if it were the app's. Browsers find out by themselves which picture it is.
 */
export function typeToDraw(file: Named): string {
  const type = typeToShow(file).toLowerCase().split(";")[0].trim();
  return type === "image/svg+xml" || /^(image|video|audio)\/[\w.-]+$/.test(type)
    ? type
    : "application/octet-stream";
}
