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
  while (value >= 1024 && unit < units.length - 1) {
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

// Files that run code when opened: programs, installers, scripts, shortcuts,
// disk images and Office files with macros.
const RISKY = new Set(
  (
    "exe msi msix msp bat cmd com scr pif cpl dll sys ps1 psm1 vbs vbe js jse " +
    "wsf wsh hta jar apk app dmg pkg deb rpm sh run bin lnk url reg iso img " +
    "vhd vhdx docm xlsm pptm dotm xltm potm"
  ).split(" "),
);

/** Whether opening the file could run code, so the app asks before downloading it. */
export function isRisky(fileName: string): boolean {
  return RISKY.has(extensionOf(fileName));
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

const MAX_URLS = 120;
const urls = new Map<string, Promise<string>>();
/** Files someone looks at right now, and in how many places. */
const held = new Map<string, number>();

function keep(ref: string, url: Promise<string>): Promise<string> {
  urls.delete(ref);
  urls.set(ref, url);
  for (const [oldest, promise] of urls) {
    if (urls.size <= MAX_URLS) break;
    if (held.has(oldest)) continue;
    urls.delete(oldest);
    void promise.then((u) => URL.revokeObjectURL(u)).catch(() => undefined);
  }
  return url;
}

/** Keeps a file's URL good until the returned call, whatever else loads. */
export function holdFile(ref: string): () => void {
  held.set(ref, (held.get(ref) ?? 0) + 1);
  return () => {
    const others = (held.get(ref) ?? 1) - 1;
    if (others) held.set(ref, others);
    else held.delete(ref);
  };
}

/** Uses a local copy for a file just sent, so it shows before any download. */
export function seedFileUrl(ref: string, objectUrl: string): void {
  void keep(ref, Promise.resolve(objectUrl));
}

/** The object URL of a file's bytes, loading them once per content. */
export function fileUrl(
  ref: string,
  load: () => Promise<Blob>,
): Promise<string> {
  const known = urls.get(ref);
  if (known) return keep(ref, known);
  const loading = load().then((blob) => URL.createObjectURL(blob));
  // A failed load is forgotten, so the next look tries again.
  loading.catch(() => urls.delete(ref));
  return keep(ref, loading);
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
