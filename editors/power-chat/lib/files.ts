/**
 * Files in the app: what a file is, how big to show it, and the object URLs
 * of files already loaded, kept by content so the same bytes load once.
 */
import type { Attachment } from "./api.js";

/**
 * A file name in two parts, for a line that may be too short for it: the
 * first is cut where the room ends, the second stays whole, so that the
 * name's ending shows.
 */
export function nameParts(name: string, kept = 10): [string, string] {
  const letters = [...name];
  if (letters.length <= 2 * kept) return [name, ""];
  return [letters.slice(0, -kept).join(""), letters.slice(-kept).join("")];
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let unit = 0;
  while (Math.round(value) >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}

// The types the Power Chat API serves for display; the rest are downloads.
export const isImage = (mime: string) =>
  /^image\/(png|jpeg|gif|webp|avif|bmp)$/.test(mime);
export const isVideo = (mime: string) =>
  /^video\/(mp4|webm|ogg|quicktime)$/.test(mime);
export const isAudio = (mime: string) =>
  /^audio\/(mpeg|mp4|ogg|wav|webm|aac|flac|x-wav)$/.test(mime);

/** Whether a URL is a GIF on Giphy's media hosts, the only images a message embeds. */
export function isGiphyMedia(url: string): boolean {
  try {
    const { protocol, hostname } = new URL(url);
    return (
      protocol === "https:" &&
      (/^media\d*\.giphy\.com$/.test(hostname) || hostname === "i.giphy.com")
    );
  } catch {
    return false;
  }
}

/** Letters that nobody sees and that turn others around: `exe.fdp` reads as `pdf.exe`. */
const TURNING = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

/** A name as it is written, whatever is in it to make it look like another one. */
export const plainName = (name: string): string => name.replace(TURNING, "");

/** A file name's extension, lower case, without the dot. */
export function extensionOf(fileName: string): string {
  // Windows drops dots and spaces at the end: `setup.exe.` is a program there.
  const name = plainName(fileName).replace(/[.\s]+$/, "");
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

/** The type a file counts as where types are refused: Windows runs one called just `.exe`. */
export const blockedAs = (fileName: string): string =>
  extensionOf(`_${plainName(fileName).trim()}`);

// Files that run code when opened: programs, installers, scripts, shortcuts,
// disk images and Office files with macros.
const RISKY = new Set(
  (
    "exe msi msix msp bat cmd com scr pif cpl dll sys ps1 psm1 vbs vbe js jse " +
    "wsf wsh hta jar apk app dmg pkg deb rpm sh run bin lnk url reg iso img " +
    "vhd vhdx docm xlsm pptm dotm xltm potm ppsm ppam xlam sldm msc command"
  ).split(" "),
);

/** Whether opening the file could run code, so the app asks before downloading it. */
export function isRisky(fileName: string): boolean {
  return RISKY.has(blockedAs(fileName));
}

/** The GIF a message is made of, when its whole text is one Giphy link. */
export function gifOf(content: string): string | null {
  const text = content.trim();
  return !/\s/.test(text) && isGiphyMedia(text) ? text : null;
}

/** The size to show a picture at: its own, scaled down to fit the box. */
export function fitBox(
  width: number | null,
  height: number | null,
  maxWidth: number,
  maxHeight: number,
): { width: number; height: number } {
  if (!width || !height)
    return { width: maxWidth, height: Math.round(maxWidth * 0.6) };
  const scale = Math.min(1, maxWidth / width, maxHeight / height);
  return {
    width: Math.round(width * scale),
    height: Math.round(height * scale),
  };
}

/** A short line for a message that is only files: "photo.png" or "3 files". */
export function filesLabel(files: Pick<Attachment, "fileName">[]): string {
  return files.length === 1 ? files[0].fileName : `${files.length} files`;
}

// ── loaded files ───────────────────────────────────────────────────────────

/** Of what nobody looks at, the latest are kept, up to so many bytes. */
const MAX_BYTES = 96 * 1024 * 1024;
const MAX_URLS = 120;
export type Still = { url: string; seconds: number };
type Download = {
  controller: AbortController;
  listeners: Set<(percent: number) => void>;
  percent?: number;
};
type Loaded = {
  download?: Download;
  url: Promise<string>;
  bytes: number;
  still?: Still;
  /** The copy to use since someone here sent the same bytes. */
  own?: Promise<string>;
};
const urls = new Map<string, Loaded>();
/** Files someone looks at right now, and in how many places. */
const held = new Map<string, number>();

/** Lets go of the oldest while there is too much, but of none on show. */
function tidy(): void {
  let bytes = 0;
  for (const file of urls.values()) bytes += file.bytes;
  for (const [ref, file] of urls) {
    if (urls.size <= MAX_URLS && bytes <= MAX_BYTES) return;
    if (held.has(ref)) continue;
    urls.delete(ref);
    bytes -= file.bytes;
    if (!file.still)
      void file.url.then((u) => URL.revokeObjectURL(u)).catch(() => undefined);
  }
}

function keep(ref: string, file: Loaded): Promise<string> {
  urls.delete(ref);
  urls.set(ref, file);
  tidy();
  return file.url;
}

/** Stills share the files' limits. Their data URLs need no revocation. */
export function cachedStill(key: string) {
  const file = urls.get(key);
  if (file?.still) void keep(key, file);
  return file?.still;
}

export function keepStill(key: string, still: Still) {
  void keep(key, {
    url: Promise.resolve(still.url),
    bytes: still.url.length,
    still,
  });
}

export function clearStills() {
  for (const [key, file] of urls) if (file.still) urls.delete(key);
}

/** Whether a file is here already, or on its way. */
export const hasFile = (ref: string): boolean => urls.has(ref);

/** Keeps a file's URL good until the returned call, whatever else loads. */
export function holdFile(ref: string): () => void {
  held.set(ref, (held.get(ref) ?? 0) + 1);
  return () => {
    const others = (held.get(ref) ?? 1) - 1;
    if (others) held.set(ref, others);
    else {
      held.delete(ref);
      tidy();
    }
  };
}

/**
 * Uses a local copy for a file just sent, so it shows before any download.
 * False where the same bytes are here already: their URL may be on show.
 */
export function seedFileUrl(ref: string, objectUrl: string): boolean {
  const known = urls.get(ref);
  const here = known && (known.own || known.bytes);
  const url = here ? known.url : Promise.resolve(objectUrl);
  // Whoever is still loading it gets this copy too.
  if (known) known.own = url;
  // Not counted: it would be let go while it waits to be sent, and the server
  // has no other for its message yet.
  void keep(ref, { url, bytes: 0, own: url });
  return !here;
}

type Watch = { signal: AbortSignal; progress: (percent: number) => void };

/** A second view can join a video download. The last to leave cancels it. */
function listen(
  ref: string,
  file: Loaded,
  download: Download,
  { signal, progress }: Watch,
) {
  download.listeners.add(progress);
  if (download.percent !== undefined) progress(download.percent);
  signal.addEventListener(
    "abort",
    () => {
      download.listeners.delete(progress);
      if (!download.listeners.size && file.download && urls.get(ref) === file) {
        urls.delete(ref);
        download.controller.abort();
      }
    },
    { once: true },
  );
}

/** The object URL of a file's bytes, loading them once per content. */
export function fileUrl(
  ref: string,
  load: (
    signal?: AbortSignal,
    report?: (percent: number) => void,
  ) => Promise<Blob>,
  display: (blob: Blob) => string | Promise<string> = (blob) =>
    URL.createObjectURL(blob),
  watch?: Watch,
): Promise<string> {
  const known = urls.get(ref);
  if (known) {
    if (watch && known.download) listen(ref, known, known.download, watch);
    return keep(ref, known);
  }
  const download: Download | undefined = watch && {
    controller: new AbortController(),
    listeners: new Set(),
  };
  const file: Loaded = {
    bytes: 0,
    download,
    url: (download
      ? load(download.controller.signal, (percent) => {
          download.percent = percent;
          for (const listener of download.listeners) listener(percent);
        })
      : load()
    ).then((blob) => {
      file.download = undefined;
      file.bytes = blob.size;
      return file.own ?? display(blob);
    }),
  };
  // A failed load is forgotten, so the next look tries again.
  file.url.then(tidy, () => {
    if (urls.get(ref) === file) urls.delete(ref);
  });
  if (watch && download) listen(ref, file, download, watch);
  return keep(ref, file);
}

/** Hands a file to the browser as a download under its name. */
export function saveBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.rel = "noopener";
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
