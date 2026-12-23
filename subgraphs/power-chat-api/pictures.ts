/**
 * Profile pictures, fetched by the server so that nobody's browser contacts
 * the address a stranger typed. That address may be anything, so it is only
 * fetched over https from a public address on the standard port, checked
 * again on each redirect, and only a real picture comes back.
 */
import type { LookupAddress } from "node:dns";
import { lookup } from "node:dns/promises";
import { request } from "node:https";
import { BlockList, isIP } from "node:net";

export type PictureType =
  | "image/png"
  | "image/jpeg"
  | "image/gif"
  | "image/webp";
export type Picture = { type: PictureType; bytes: Buffer };
export type PictureAnswer = {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: AsyncIterable<Buffer>;
  close(): void;
};
/** The network, so that tests can stand in for it. */
export type PictureNet = {
  lookup(host: string): Promise<LookupAddress[]>;
  /** Asks for `url` at this very address, whatever its name leads to by now. */
  open(
    url: URL,
    address: LookupAddress,
    signal: AbortSignal,
  ): Promise<PictureAnswer>;
};

const MAX_BYTES = 4 * 1024 * 1024;
const MAX_REDIRECTS = 3;
const MAX_SIDE = 8192;
const TIMEOUT_MS = 8_000;

// ── where it may go ────────────────────────────────────────────────────────

const closed = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3],
] as const) {
  closed.addSubnet(net, bits, "ipv4");
}
// Tunnels into IPv4, documentation and other special uses.
for (const [net, bits] of [
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["3fff::", 20],
] as const) {
  closed.addSubnet(net, bits, "ipv6");
}
/** The only IPv6 range with public addresses. */
const global6 = new BlockList();
global6.addSubnet("2000::", 3, "ipv6");

/** Whether an IP address is on the public internet. */
export function isPublicAddress(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) return !closed.check(ip, "ipv4");
  if (family === 6) {
    return global6.check(ip, "ipv6") && !closed.check(ip, "ipv6");
  }
  return false;
}

const INSIDE =
  /(?:^|\.)(?:localhost|local|internal|intranet|lan|home|svc|arpa)$/;

async function checked(url: URL, net: PictureNet): Promise<LookupAddress> {
  if (url.protocol !== "https:" || url.port || url.username || url.password) {
    throw new Error("The picture isn't at a plain https address.");
  }
  const host = url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
  const family = isIP(host);
  if (!family && (!host.includes(".") || INSIDE.test(host))) {
    throw new Error("The picture isn't on the internet.");
  }
  const addresses = family
    ? [{ address: host, family }]
    : await net.lookup(host);
  if (
    addresses.length === 0 ||
    !addresses.every(({ address }) => isPublicAddress(address))
  ) {
    throw new Error("The picture isn't on the internet.");
  }
  return addresses[0];
}

const internet: PictureNet = {
  lookup: (host) => lookup(host, { all: true }),
  open: (url, pinned, signal) =>
    new Promise((resolve, reject) => {
      const asked = request(
        url,
        {
          agent: false,
          signal,
          headers: {
            accept: "image/png,image/jpeg,image/webp,image/gif",
            "accept-encoding": "identity",
            "user-agent": "PowerChat",
          },
          // The address that was checked; the name isn't looked up again.
          lookup: (_host, options, done) => {
            if (options.all) done(null, [pinned]);
            else done(null, pinned.address, pinned.family);
          },
        },
        (response) =>
          resolve({
            status: response.statusCode ?? 0,
            headers: response.headers,
            body: response,
            close: () => response.destroy(),
          }),
      );
      asked.on("error", reject);
      asked.end();
    }),
};

// ── what it may be ─────────────────────────────────────────────────────────

/** Where a JPEG says how big it is, behind blocks of any length. */
function jpegSize(bytes: Buffer): [number, number] | null {
  let at = 2;
  while (at + 9 < bytes.length) {
    if (bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1];
    if (marker === 0xff) {
      at++;
      continue;
    }
    const isFrame =
      marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
    if (isFrame)
      return [bytes.readUInt16BE(at + 7), bytes.readUInt16BE(at + 5)];
    at += 2 + bytes.readUInt16BE(at + 2);
  }
  return null;
}

function webpSize(bytes: Buffer): [number, number] | null {
  switch (bytes.toString("latin1", 12, 16)) {
    case "VP8X":
      return [bytes.readUIntLE(24, 3) + 1, bytes.readUIntLE(27, 3) + 1];
    case "VP8L": {
      const bits = bytes.readUInt32LE(21);
      return [(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1];
    }
    case "VP8 ":
      return [bytes.readUInt16LE(26) & 0x3fff, bytes.readUInt16LE(28) & 0x3fff];
    default:
      return null;
  }
}

/**
 * What kind of picture the bytes are, or null for anything else: other
 * files, SVG (it can hold scripts), and pictures that unpack to a giant.
 */
export function imageType(bytes: Buffer): PictureType | null {
  if (bytes.length < 30) return null;
  const text = (from: number, to: number) => bytes.toString("latin1", from, to);
  let type: PictureType;
  let size: [number, number] | null;
  if (text(0, 8) === "\x89PNG\r\n\x1a\n" && text(12, 16) === "IHDR") {
    type = "image/png";
    size = [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
  } else if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    type = "image/jpeg";
    size = jpegSize(bytes);
  } else if (/^GIF8[79]a$/.test(text(0, 6))) {
    type = "image/gif";
    size = [bytes.readUInt16LE(6), bytes.readUInt16LE(8)];
  } else if (text(0, 4) === "RIFF" && text(8, 12) === "WEBP") {
    type = "image/webp";
    size = webpSize(bytes);
  } else return null;
  return size?.every((side) => side > 0 && side <= MAX_SIDE) ? type : null;
}

// ── fetching ───────────────────────────────────────────────────────────────

const header = (value: string | string[] | undefined) =>
  (Array.isArray(value) ? value[0] : value) ?? "";

async function read(answer: PictureAnswer): Promise<Buffer> {
  const encoding = header(answer.headers["content-encoding"]);
  if (encoding && encoding !== "identity") {
    throw new Error("The picture is packed.");
  }
  if (Number(header(answer.headers["content-length"])) > MAX_BYTES) {
    throw new Error("The picture is too large.");
  }
  const parts: Buffer[] = [];
  let length = 0;
  for await (const part of answer.body) {
    length += part.length;
    if (length > MAX_BYTES) throw new Error("The picture is too large.");
    parts.push(part);
  }
  return Buffer.concat(parts);
}

async function follow(
  start: string,
  net: PictureNet,
  signal: AbortSignal,
): Promise<Picture> {
  let url = new URL(start);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const address = await checked(url, net);
    signal.throwIfAborted();
    const answer = await net.open(url, address, signal);
    try {
      if ([301, 302, 303, 307, 308].includes(answer.status)) {
        url = new URL(header(answer.headers.location), url);
        continue;
      }
      if (answer.status !== 200) {
        throw new Error(`The picture's server answered ${answer.status}.`);
      }
      const bytes = await read(answer);
      const type = imageType(bytes);
      if (!type) throw new Error("This isn't a picture.");
      return { type, bytes };
    } finally {
      answer.close();
    }
  }
  throw new Error("The picture keeps moving.");
}

/** Fetches one picture under the rules above, or fails. */
export async function loadPicture(
  url: string,
  net: PictureNet = internet,
  timeoutMs = TIMEOUT_MS,
): Promise<Picture> {
  const stop = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  // For all of it: names, redirects and a body that trickles in.
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const error = new Error("The picture took too much time.");
      stop.abort(error);
      reject(error);
    }, timeoutMs);
  });
  try {
    return await Promise.race([follow(url, net, stop.signal), late]);
  } finally {
    clearTimeout(timer);
  }
}

// ── keeping ────────────────────────────────────────────────────────────────

const KEEP_MS = 5 * 60_000;
const RETRY_MS = 60_000;
const CACHE_BYTES = 64 * 1024 * 1024;
const MAX_ENTRIES = 2_000;
const AT_ONCE = 6;

type Kept = { at: number; picture: Picture | null; failed: boolean };

/** Pictures in memory, each loaded once for everyone who asks. */
export class PictureCache {
  private readonly kept = new Map<string, Kept>();
  private readonly loading = new Map<string, Promise<Picture | null>>();
  private readonly queue: Array<() => void> = [];
  private running = 0;
  size = 0;

  constructor(
    private readonly load: (url: string) => Promise<Picture> = loadPicture,
    private readonly clock: () => number = Date.now,
    private readonly maxBytes = CACHE_BYTES,
  ) {}

  /** The picture there, or null. A failed reload keeps the last good one. */
  get(url: string): Promise<Picture | null> {
    const known = this.kept.get(url);
    if (
      known &&
      this.clock() - known.at < (known.failed ? RETRY_MS : KEEP_MS)
    ) {
      // Used last, dropped last.
      this.kept.delete(url);
      this.kept.set(url, known);
      return Promise.resolve(known.picture);
    }
    let loading = this.loading.get(url);
    if (!loading) {
      loading = this.fetch(url).finally(() => this.loading.delete(url));
      this.loading.set(url, loading);
    }
    return loading;
  }

  private async fetch(url: string): Promise<Picture | null> {
    if (this.running >= AT_ONCE) {
      await new Promise<void>((go) => this.queue.push(go));
    } else this.running++;
    try {
      return this.keep(url, await this.load(url), false);
    } catch {
      return this.keep(url, this.kept.get(url)?.picture ?? null, true);
    } finally {
      const next = this.queue.shift();
      if (next) next();
      else this.running--;
    }
  }

  private keep(url: string, picture: Picture | null, failed: boolean) {
    this.drop(url);
    this.kept.set(url, { at: this.clock(), picture, failed });
    this.size += picture?.bytes.length ?? 0;
    for (const oldest of this.kept.keys()) {
      if (this.size <= this.maxBytes && this.kept.size <= MAX_ENTRIES) break;
      this.drop(oldest);
    }
    return picture;
  }

  private drop(url: string): void {
    this.size -= this.kept.get(url)?.picture?.bytes.length ?? 0;
    this.kept.delete(url);
  }
}
