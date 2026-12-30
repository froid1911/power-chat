/**
 * Files and GIFs, the parts that need no Switchboard: checking the files a
 * client wants to send, the headers a file is served with, and turning a
 * Giphy answer into the GIFs the app shows.
 */

/** A file as a message carries it, in the API. */
export type AttachmentDto = {
  id: string;
  ref: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
};

/** A file to send, as the bucket's post operation takes it. */
export type AttachmentInput = {
  id: string;
  file: `attachment://v${number}:${string}`;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  width?: number;
  height?: number;
};

export const MAX_ATTACHMENTS = 10;

/** The largest whole number that GraphQL's Int takes. */
const MAX_INT = 2 ** 31 - 1;

/** The largest file a message may carry: `POWER_CHAT_MAX_FILE_MB`, 8 MB by default. */
export function maxFileBytes(
  env: Record<string, string | undefined> = process.env,
): number {
  const mb = Number(env.POWER_CHAT_MAX_FILE_MB);
  const bytes = (Number.isFinite(mb) && mb > 0 ? mb : 8) * 1024 * 1024;
  return Math.min(Math.floor(bytes), MAX_INT);
}

/** File extensions nobody may send: `POWER_CHAT_BLOCKED_FILE_TYPES`, such as "exe,msi,bat". None by default. */
export function blockedFileTypes(
  env: Record<string, string | undefined> = process.env,
): string[] {
  return (env.POWER_CHAT_BLOCKED_FILE_TYPES ?? "")
    .split(/[\s,]+/)
    .map((t) => t.trim().replace(/^\./, "").toLowerCase())
    .filter(Boolean);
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

const REF = /^attachment:\/\/v1:[0-9a-f]{64}$/;
const MIME = /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/i;
const ID = /^[\w-]{1,64}$/;

export class AttachmentInputError extends Error {}

function dimension(value: unknown): number | undefined {
  if (value === undefined || value === null) return undefined;
  if (
    !Number.isInteger(value) ||
    (value as number) < 1 ||
    (value as number) > 100_000
  )
    throw new AttachmentInputError(
      "A file's width and height are whole pixels.",
    );
  return value as number;
}

/**
 * The files of a post, from the JSON the app sends: at most ten, each with an
 * attachment reference, a name, a media type and a size within the limit.
 */
export function parseAttachments(
  json: string | null | undefined,
  limitBytes = maxFileBytes(),
  blocked: string[] = blockedFileTypes(),
): AttachmentInput[] {
  if (json === null || json === undefined || json === "") return [];
  let list: unknown;
  try {
    list = JSON.parse(json);
  } catch {
    throw new AttachmentInputError("The files aren't valid JSON.");
  }
  if (!Array.isArray(list))
    throw new AttachmentInputError("The files are a list.");
  if (list.length > MAX_ATTACHMENTS)
    throw new AttachmentInputError(
      `A message carries at most ${MAX_ATTACHMENTS} files.`,
    );
  const seen = new Set<string>();
  return list.map((raw): AttachmentInput => {
    const item = (raw ?? {}) as Record<string, unknown>;
    const { id, ref, fileName, mimeType, sizeBytes } = item;
    if (typeof id !== "string" || !ID.test(id) || seen.has(id))
      throw new AttachmentInputError("Each file needs its own id.");
    seen.add(id);
    if (typeof ref !== "string" || !REF.test(ref))
      throw new AttachmentInputError(
        `File ${id} has no valid attachment reference.`,
      );
    if (
      typeof fileName !== "string" ||
      !plainName(fileName).trim() ||
      fileName.length > 255
    )
      throw new AttachmentInputError(
        `File ${id} needs a name of 1 to 255 characters.`,
      );
    if (typeof mimeType !== "string" || !MIME.test(mimeType))
      throw new AttachmentInputError(`File ${id} needs a media type.`);
    if (
      typeof sizeBytes !== "number" ||
      !Number.isInteger(sizeBytes) ||
      sizeBytes < 0
    )
      throw new AttachmentInputError(`File ${id} needs its size in bytes.`);
    if (blocked.includes(blockedAs(fileName)))
      throw new AttachmentInputError(
        `.${blockedAs(fileName)} files can't be sent here.`,
      );
    if (sizeBytes > limitBytes)
      throw new AttachmentInputError(
        `${fileName} is larger than ${Math.round(limitBytes / 1024 / 1024)} MB.`,
      );
    const width = dimension(item.width);
    const height = dimension(item.height);
    return {
      id,
      file: ref as AttachmentInput["file"],
      fileName: plainName(fileName).trim(),
      mimeType: mimeType.toLowerCase(),
      sizeBytes,
      ...(width ? { width } : {}),
      ...(height ? { height } : {}),
    };
  });
}

/** The files the index keeps for a message, as the API returns them. */
export function attachmentsOf(
  json: string | null | undefined,
): AttachmentDto[] {
  if (!json) return [];
  try {
    const list = JSON.parse(json) as AttachmentDto[];
    if (!Array.isArray(list)) return [];
    return list.map((file) =>
      file.fileName ? { ...file, fileName: plainName(file.fileName) } : file,
    );
  } catch {
    return [];
  }
}

// Shown in the page; anything else is a download. SVG is left out: it can
// carry script.
const INLINE =
  /^(image\/(png|jpeg|gif|webp|avif|bmp)|video\/(mp4|webm|ogg|quicktime)|audio\/(mpeg|mp4|ogg|wav|webm|aac|flac|x-wav))$/;

export function isInline(mimeType: string): boolean {
  return INLINE.test(mimeType);
}

/**
 * The headers a file is served with. Only plain images, video and audio are
 * shown in the page, under their own type. Everything else, HTML and SVG
 * included, is a download of opaque bytes, so a file can never run as a page
 * on Switchboard's origin.
 */
export function fileHeaders(file: AttachmentDto): Record<string, string> {
  const inline = isInline(file.mimeType);
  const ascii = file.fileName
    .replace(/[^\x20-\x7e]/g, "_")
    .replace(/["\\]/g, "_");
  return {
    "content-type": inline ? file.mimeType : "application/octet-stream",
    "content-disposition": `${inline ? "inline" : "attachment"}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
    "content-length": String(file.sizeBytes),
    // The bytes behind a reference never change; the reader may.
    "cache-control": "private, max-age=86400, immutable",
    "x-content-type-options": "nosniff",
    "content-security-policy": "default-src 'none'; sandbox",
    "cross-origin-resource-policy": "cross-origin",
  };
}

// ── GIFs ──────────────────────────────────────────────────────────────────

export type GifDto = {
  id: string;
  title: string;
  /** What a message links to and shows. */
  url: string;
  /** A smaller rendition for the picker. */
  previewUrl: string;
  width: number;
  height: number;
};

type GiphyImage = { url?: string; width?: string; height?: string };
type GiphyGif = {
  id?: string;
  title?: string;
  images?: Record<string, GiphyImage | undefined>;
};

/** The GIFs of a Giphy search or trending answer that have the renditions the app shows. */
export function gifsOf(answer: unknown): GifDto[] {
  const data = (answer as { data?: GiphyGif[] } | null)?.data;
  if (!Array.isArray(data)) return [];
  const gifs: GifDto[] = [];
  for (const gif of data) {
    const full = gif.images?.downsized_medium ?? gif.images?.original;
    const preview = gif.images?.fixed_width ?? full;
    if (!gif.id || !full?.url || !preview?.url) continue;
    if (!isGiphyMedia(full.url) || !isGiphyMedia(preview.url)) continue;
    gifs.push({
      id: gif.id,
      title: gif.title?.trim() || "GIF",
      url: full.url,
      previewUrl: preview.url,
      width: Number(full.width) || 480,
      height: Number(full.height) || 270,
    });
  }
  return gifs;
}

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

const HOUR = 60 * 60_000;

/** The Giphy calls one Switchboard may make an hour: `GIPHY_MAX_CALLS_PER_HOUR`, 100 by default (what a beta key allows). */
export function gifCallsPerHour(
  env: Record<string, string | undefined> = process.env,
): number {
  const n = Number(env.GIPHY_MAX_CALLS_PER_HOUR);
  return Number.isInteger(n) && n > 0 ? n : 100;
}

/** A search as the cache keys it: "Cat  " and "cat" are one search. */
export function normalizeGifQuery(query: string): string {
  return query.trim().toLowerCase().replace(/\s+/g, " ").slice(0, 50);
}

/**
 * How many calls may still go to Giphy this hour, counted over a sliding
 * hour. When Giphy itself says no, nothing goes out until the hour is over.
 */
export class CallBudget {
  private calls: number[] = [];
  private blockedUntil = 0;

  constructor(
    private readonly perHour: number,
    private readonly now: () => number = Date.now,
  ) {}

  /** Records a call and says yes, or says no when the hour's calls are spent. */
  take(): boolean {
    const t = this.now();
    this.calls = this.calls.filter((at) => t - at < HOUR);
    if (t < this.blockedUntil || this.calls.length >= this.perHour)
      return false;
    this.calls.push(t);
    return true;
  }

  /** Milliseconds until a call may go out again. */
  waitMs(): number {
    const t = this.now();
    const full =
      this.calls.length >= this.perHour ? this.calls[0] + HOUR - t : 0;
    return Math.max(0, this.blockedUntil - t, full);
  }

  /** Giphy refused (429): wait out the hour. */
  block(ms = HOUR): void {
    this.blockedUntil = this.now() + ms;
  }
}
