/**
 * Fetches what anyone on the internet could fetch, and nothing else.
 *
 * Whoever writes in a chat decides where this goes, and Switchboard can reach
 * places they can't: the database and the machines next to it, or the address
 * where a cloud hands out its keys. So names are looked up here, only public
 * addresses are connected to, and every redirect goes through the same again.
 */
import type { LookupAddress } from "node:dns";
import { Resolver } from "node:dns/promises";
import { request as overHttp } from "node:http";
import { request as overHttps } from "node:https";
import type { IncomingMessage } from "node:http";
import { BlockList, isIP, type LookupFunction } from "node:net";
import { pipeline, type Readable } from "node:stream";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";

const PRIVATE = new BlockList();
for (const net of [
  "0.0.0.0/8",
  "10.0.0.0/8",
  "100.64.0.0/10",
  "127.0.0.0/8",
  // What every machine at Azure can ask about itself.
  "168.63.129.16/32",
  "169.254.0.0/16",
  "172.16.0.0/12",
  "192.0.0.0/24",
  "192.0.2.0/24",
  "192.88.99.0/24",
  "192.168.0.0/16",
  "198.18.0.0/15",
  "198.51.100.0/24",
  "203.0.113.0/24",
  "224.0.0.0/4",
  "240.0.0.0/4",
  // Within what is public in IPv6: tunnels, which may lead back inside, and
  // addresses for documentation.
  "2001::/23",
  "2001:db8::/32",
  "2002::/16",
  "3fff::/20",
]) {
  const [address, bits] = net.split("/");
  PRIVATE.addSubnet(
    address,
    Number(bits),
    isIP(address) === 4 ? "ipv4" : "ipv6",
  );
}
const PUBLIC_V6 = new BlockList();
PUBLIC_V6.addSubnet("2000::", 3, "ipv6");

export function isPublicAddress(address: string): boolean {
  switch (isIP(address)) {
    case 4:
      return !PRIVATE.check(address, "ipv4");
    case 6:
      return (
        PUBLIC_V6.check(address, "ipv6") && !PRIVATE.check(address, "ipv6")
      );
    default:
      return false;
  }
}

export class NotAllowed extends Error {}

type Allows = (address: string) => boolean;

/**
 * The addresses of a name, asked of the name servers themselves. The system
 * looks up two names at a time for the whole process: a few whose servers
 * never answer would keep everything waiting that connects by name, such as
 * the database.
 */
async function addressesOf(name: string): Promise<LookupAddress[]> {
  const names = new Resolver({ timeout: 2000, tries: 2 });
  const [four, six] = await Promise.allSettled([
    names.resolve4(name),
    names.resolve6(name),
  ]);
  const found = [four, six].flatMap((answer, i) =>
    answer.status === "fulfilled"
      ? answer.value.map((address) => ({ address, family: i === 0 ? 4 : 6 }))
      : [],
  );
  if (found.length === 0 && four.status === "rejected") throw four.reason;
  return found;
}

/** Looks a name up and gives only addresses that may be connected to. */
export const lookupAllowed =
  (allows: Allows, find = addressesOf): LookupFunction =>
  (hostname, options, callback) => {
    find(hostname).then(
      (found) => {
        const allowed = found.filter(({ address }) => allows(address));
        if (allowed.length === 0) {
          return callback(new NotAllowed(`${hostname} isn't public`), []);
        }
        if (options.all) callback(null, allowed);
        else callback(null, allowed[0].address, allowed[0].family);
      },
      (error: Error) => callback(error, []),
    );
  };

export type Fetched = {
  status: number;
  /** Where it came from in the end. */
  url: string;
  /** The media type, in lower case and without its parameters. */
  type: string;
  charset: string | null;
  body: Buffer;
  /** There was more than was asked for. */
  cut: boolean;
};

export type Asked = {
  accept: string;
  /** How much to read of such a type; 0 for nothing but the type itself. */
  most: (type: string) => number;
  /** Whether what was read last, of such a type, is all that's needed. */
  enough?: (tail: string, type: string) => boolean;
  signal: AbortSignal;
  /** Which addresses may be connected to; public ones, outside tests. */
  allows?: Allows;
  /** Any port, in tests. */
  anyPort?: boolean;
};

const MAX_HOPS = 5;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);
/** Says honestly who asks, so that a site can say no. */
const USER_AGENT =
  "Mozilla/5.0 (compatible; PowerChatBot/1.0; +https://github.com/froid1911/power-chat)";

/** The address, if it may be asked for at all. */
export function checkUrl(url: URL, allows: Allows, anyPort = false): void {
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new NotAllowed(`${url.protocol} isn't fetched`);
  }
  if (url.username || url.password) {
    throw new NotAllowed("an address with a password isn't fetched");
  }
  if (url.port && !anyPort) throw new NotAllowed("another port isn't fetched");
  // No name to look up, so the lookup never sees it.
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host) && !allows(host)) throw new NotAllowed(`${host} isn't public`);
}

function decoded(answer: IncomingMessage): Readable {
  const encoding = answer.headers["content-encoding"]?.trim().toLowerCase();
  if (!encoding || encoding === "identity") return answer;
  const decoder =
    encoding === "gzip" || encoding === "x-gzip"
      ? createGunzip()
      : encoding === "br"
        ? createBrotliDecompress()
        : encoding === "deflate"
          ? createInflate()
          : null;
  if (!decoder) throw new Error(`can't read ${encoding}`);
  // An answer that is cut short ends here too; its reader notices.
  return pipeline(answer, decoder, () => undefined);
}

function open(
  url: URL,
  asked: Asked,
  allows: Allows,
): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const send = url.protocol === "https:" ? overHttps : overHttp;
    const request = send(url, {
      // A connection of its own: none that was opened for something else.
      agent: false,
      lookup: lookupAllowed(allows),
      signal: asked.signal,
      headers: {
        accept: asked.accept,
        "accept-encoding": "gzip, br",
        "accept-language": "en",
        "user-agent": USER_AGENT,
      },
    });
    request.on("response", resolve);
    request.on("error", reject);
    // Without either, after an answer that wants to go on in another protocol.
    request.on("close", () => reject(new Error("no answer")));
    request.end();
  });
}

export async function fetchPublic(
  from: string,
  asked: Asked,
): Promise<Fetched> {
  const allows = asked.allows ?? isPublicAddress;
  let url = new URL(from);
  for (let hop = 0; hop <= MAX_HOPS; hop++) {
    checkUrl(url, allows, asked.anyPort);
    const answer = await open(url, asked, allows);
    try {
      const { statusCode: status = 0, headers } = answer;
      if (REDIRECTS.has(status) && headers.location) {
        url = new URL(headers.location, url);
        continue;
      }
      const [type, ...parameters] = (headers["content-type"] ?? "").split(";");
      const known = type.trim().toLowerCase();
      const charset = parameters
        .map((p) => /^\s*charset\s*=\s*"?([^\s"]+)/i.exec(p)?.[1])
        .find(Boolean);
      const most = status === 200 ? asked.most(known) : 0;
      return {
        status,
        url: url.href,
        type: known,
        charset: charset ?? null,
        ...(await read(answer, most, (tail) => !!asked.enough?.(tail, known))),
      };
    } finally {
      answer.destroy();
    }
  }
  throw new Error("too many redirects");
}

async function read(
  answer: IncomingMessage,
  most: number,
  enough: (tail: string) => boolean,
): Promise<{ body: Buffer; cut: boolean }> {
  if (most === 0) return { body: Buffer.alloc(0), cut: true };
  // Copied together as it comes: kept as they are, chunks of a byte each
  // would take 200 times what they hold.
  let body = Buffer.allocUnsafe(Math.min(most, 65_536));
  let size = 0;
  let tail = "";
  const all = () => Buffer.from(body.subarray(0, size));
  // Counted after unpacking, so that a small answer can't become a huge one.
  for await (const chunk of decoded(answer) as AsyncIterable<Buffer>) {
    const needed = size + chunk.length;
    if (needed > body.length && body.length < most) {
      const larger = Math.min(most, Math.max(needed, 2 * body.length));
      const before = body;
      body = Buffer.allocUnsafe(larger);
      before.copy(body, 0, 0, size);
    }
    // No more than there is room for.
    size += chunk.copy(body, size);
    if (needed > most) return { body: all(), cut: true };
    tail = tail.slice(-16) + chunk.toString("latin1");
    if (enough(tail)) return { body: all(), cut: true };
  }
  return { body: all(), cut: false };
}

/** Which address a service has: its name and its port, as `localhost:3773`. */
export const hostAndPort = (url: URL) =>
  `${url.hostname}:${url.port || (url.protocol === "https:" ? "443" : "80")}`;

/**
 * Whether something may be sent to this address. Those that whoever runs the
 * server named may be private and without encryption; all others are public,
 * encrypted, and on a port that no service of the system has.
 */
export function checkTarget(url: URL, named: ReadonlySet<string>): void {
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new NotAllowed("such an address isn't sent to");
  }
  if (url.username || url.password) {
    throw new NotAllowed("an address with a password isn't sent to");
  }
  if (named.has(hostAndPort(url))) return;
  if (url.protocol !== "https:") throw new NotAllowed("it isn't encrypted");
  if (url.port && Number(url.port) < 1024) {
    throw new NotAllowed("this port isn't sent to");
  }
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host) && !isPublicAddress(host)) {
    throw new NotAllowed("it isn't public");
  }
}

type Find = typeof addressesOf;

/** The same, and that its name leads to a public address right now. */
export async function checkReach(
  url: URL,
  named: ReadonlySet<string>,
  find?: Find,
): Promise<void> {
  checkTarget(url, named);
  const isName = !isIP(url.hostname.replace(/^\[|\]$/g, ""));
  if (named.has(hostAndPort(url)) || !isName) return;
  await new Promise<void>((resolve, reject) => {
    lookupAllowed(isPublicAddress, find)(
      url.hostname,
      { all: true },
      (error) => (error ? reject(error) : resolve()),
    );
  });
}

export type Sending = {
  body: Buffer;
  headers: Record<string, string>;
  signal: AbortSignal;
  /** `host:port` of those that may be private: see {@link checkTarget}. */
  named: ReadonlySet<string>;
  find?: Find;
};

/**
 * Posts something to one address and gives the status of the answer, whose
 * text nobody reads. A redirect is an answer like any other: not followed.
 */
export async function postPublic(
  to: string,
  sending: Sending,
): Promise<number> {
  const { body, headers, signal, named, find } = sending;
  const url = new URL(to);
  checkTarget(url, named);
  // The system knows names of this network that name servers don't.
  const isNamed = named.has(hostAndPort(url));
  return new Promise((resolve, reject) => {
    const send = url.protocol === "https:" ? overHttps : overHttp;
    const request = send(url, {
      method: "POST",
      agent: false,
      ...(isNamed ? {} : { lookup: lookupAllowed(isPublicAddress, find) }),
      signal,
      headers: { ...headers, "content-length": String(body.byteLength) },
    });
    request.on("response", (answer) => {
      resolve(answer.statusCode ?? 0);
      answer.destroy();
    });
    request.on("error", reject);
    request.on("close", () => reject(new Error("no answer")));
    request.end(body);
  });
}
