import type { LookupAddress } from "node:dns";
import { describe, expect, it, vi } from "vitest";
import {
  imageType,
  isPublicAddress,
  loadPicture,
  PictureCache,
  type PictureAnswer,
  type PictureNet,
} from "./pictures.js";

/** A PNG's signature and header, with the size it claims. */
function png(width = 64, height = 64, more = 0): Buffer {
  const head = Buffer.alloc(33 + more);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(head);
  head.writeUInt32BE(13, 8);
  head.write("IHDR", 12, "latin1");
  head.writeUInt32BE(width, 16);
  head.writeUInt32BE(height, 20);
  return head;
}
function jpeg(width: number, height: number): Buffer {
  const app = Buffer.from([0xff, 0xe0, 0x00, 0x04, 0x00, 0x00]);
  const sof = Buffer.from([
    0xff, 0xc0, 0x00, 0x0b, 0x08, 0, 0, 0, 0, 1, 0, 0, 0,
  ]);
  sof.writeUInt16BE(height, 5);
  sof.writeUInt16BE(width, 7);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app, sof, Buffer.alloc(16)]);
}
const gif = Buffer.concat([
  Buffer.from("GIF89a", "latin1"),
  Buffer.from([10, 0, 10, 0]),
  Buffer.alloc(20),
]);
const webp = (() => {
  const b = Buffer.alloc(40);
  b.write("RIFF", 0, "latin1");
  b.write("WEBPVP8X", 8, "latin1");
  b.writeUIntLE(99, 24, 3);
  b.writeUIntLE(49, 27, 3);
  return b;
})();

async function* bytes(...parts: Buffer[]) {
  for (const part of parts) yield await Promise.resolve(part);
}
const ok = (...parts: Buffer[]): PictureAnswer => ({
  status: 200,
  headers: {},
  body: bytes(...parts),
  close: () => undefined,
});
const moved = (location: string): PictureAnswer => ({
  status: 302,
  headers: { location },
  body: bytes(),
  close: () => undefined,
});
/** A network where every name leads to `addresses`, and `open` answers. */
function net(
  open: (url: URL) => PictureAnswer,
  addresses: Record<string, string[]> = {},
) {
  const opened: Array<[string, string]> = [];
  const fake: PictureNet = {
    lookup: (host) =>
      Promise.resolve(
        (addresses[host] ?? ["93.184.216.34"]).map(
          (address): LookupAddress => ({
            address,
            family: address.includes(":") ? 6 : 4,
          }),
        ),
      ),
    open: (url, address) => {
      opened.push([url.href, address.address]);
      return Promise.resolve(open(url));
    },
  };
  return { fake, opened };
}

describe("addresses the server may fetch from", () => {
  it.each(["93.184.216.34", "1.1.1.1", "2606:4700:4700::1111"])(
    "%s is public",
    (ip) => expect(isPublicAddress(ip)).toBe(true),
  );
  it.each([
    "0.0.0.0",
    "10.0.0.1",
    "100.64.0.1",
    "127.0.0.1",
    "127.9.9.9",
    "169.254.169.254",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.1.1",
    "192.0.0.1",
    "198.18.0.1",
    "224.0.0.1",
    "255.255.255.255",
    "::",
    "::1",
    "::ffff:127.0.0.1",
    "::ffff:10.0.0.1",
    "::ffff:7f00:1",
    "fe80::1",
    "fc00::1",
    "fd12:3456::1",
    "ff02::1",
    "64:ff9b::a00:1",
    "2002:7f00:1::",
    "2001:db8::1",
    "2001::1",
    "not an address",
    "",
  ])("%s is not", (ip) => expect(isPublicAddress(ip)).toBe(false));
});

describe("fetching a picture", () => {
  it.each([
    "http://a.example/x.png",
    "ftp://a.example/x.png",
    "file:///etc/passwd",
    "data:image/png;base64,AAAA",
    "https://a.example:8443/x.png",
    "https://me:pw@a.example/x.png",
    "https://localhost/x.png",
    "https://127.0.0.1/x.png",
    "https://2130706433/x.png",
    "https://0x7f.1/x.png",
    "https://[::1]/x.png",
    "https://[::ffff:10.0.0.1]/x.png",
    "https://169.254.169.254/latest/meta-data",
    "https://kubernetes.default.svc/x",
    "https://postgres/x",
    "https://printer.local/x",
    "https://api.cluster.local./x",
    "not a url",
  ])("never contacts %s", async (url) => {
    const { fake, opened } = net(() => ok(png()));
    await expect(loadPicture(url, fake)).rejects.toThrow();
    expect(opened).toEqual([]);
  });

  it("refuses a name that leads to a private address, even as one of several", async () => {
    const { fake, opened } = net(() => ok(png()), {
      "a.example": ["93.184.216.34", "10.0.0.7"],
      "b.example": ["::ffff:127.0.0.1"],
      "c.example": [],
    });
    for (const host of ["a", "b", "c"]) {
      await expect(
        loadPicture(`https://${host}.example/x`, fake),
      ).rejects.toThrow();
    }
    expect(opened).toEqual([]);
  });

  it("connects to the very address it checked", async () => {
    let asked = 0;
    const { fake, opened } = net(() => ok(png()));
    // Looks public the first time, and private from then on.
    fake.lookup = () =>
      Promise.resolve([
        { address: asked++ ? "127.0.0.1" : "93.184.216.34", family: 4 },
      ]);
    await loadPicture("https://a.example/x", fake);
    expect(asked).toBe(1);
    expect(opened).toEqual([["https://a.example/x", "93.184.216.34"]]);
  });

  it("follows redirects, checking each, and not for ever", async () => {
    const good = net((url) =>
      url.pathname === "/a" ? moved("/b") : ok(png()),
    );
    expect((await loadPicture("https://a.example/a", good.fake)).type).toBe(
      "image/png",
    );
    for (const to of [
      "http://a.example/b",
      "https://127.0.0.1/",
      "https://in.example/",
      "https://a.example:6379/",
    ]) {
      const bad = net(() => moved(to), { "in.example": ["192.168.0.4"] });
      await expect(
        loadPicture("https://a.example/a", bad.fake),
      ).rejects.toThrow();
      expect(bad.opened).toHaveLength(1);
    }
    const loop = net(() => moved("/again"));
    await expect(
      loadPicture("https://a.example/a", loop.fake),
    ).rejects.toThrow();
    expect(loop.opened.length).toBeLessThanOrEqual(4);
  });

  it("stops at the size limit, whatever the server says about the size", async () => {
    let sent = 0;
    async function* endless() {
      yield png();
      for (;;) {
        sent++;
        yield await Promise.resolve(Buffer.alloc(1024 * 1024));
      }
    }
    const { fake } = net(() => ({ ...ok(), body: endless() }));
    await expect(loadPicture("https://a.example/x", fake)).rejects.toThrow(
      /large/,
    );
    expect(sent).toBeLessThan(10);
    const said = net(() => ({
      ...ok(png()),
      headers: { "content-length": "99999999" },
    }));
    await expect(loadPicture("https://a.example/x", said.fake)).rejects.toThrow(
      /large/,
    );
  });

  it("gives up on a slow server", async () => {
    async function* never() {
      yield png();
      await new Promise(() => undefined);
    }
    const { fake } = net(() => ({ ...ok(), body: never() }));
    await expect(loadPicture("https://a.example/x", fake, 50)).rejects.toThrow(
      /time/,
    );
  });

  it("takes only pictures, whatever the server calls them", async () => {
    const answer = (body: string, type: string) =>
      net(() => ({
        ...ok(Buffer.from(body)),
        headers: { "content-type": type },
      })).fake;
    for (const [body, type] of [
      ["<svg xmlns='http://www.w3.org/2000/svg'/>", "image/png"],
      ["<html><script>1</script></html>", "image/jpeg"],
      ["", "image/png"],
    ]) {
      await expect(
        loadPicture("https://a.example/x", answer(body, type)),
      ).rejects.toThrow(/picture/);
    }
    const failed = net(() => ({ ...ok(png()), status: 404 }));
    await expect(
      loadPicture("https://a.example/x", failed.fake),
    ).rejects.toThrow();
    const packed = net(() => ({
      ...ok(png()),
      headers: { "content-encoding": "gzip" },
    }));
    await expect(
      loadPicture("https://a.example/x", packed.fake),
    ).rejects.toThrow();
  });
});

describe("what counts as a picture", () => {
  it("is told by its bytes", () => {
    expect(imageType(png())).toBe("image/png");
    expect(imageType(jpeg(640, 480))).toBe("image/jpeg");
    expect(imageType(gif)).toBe("image/gif");
    expect(imageType(webp)).toBe("image/webp");
    expect(
      imageType(Buffer.from("BM000000000000000000000000000000")),
    ).toBeNull();
  });
  it("isn't one that unpacks to a giant", () => {
    expect(imageType(png(50_000, 50_000))).toBeNull();
    expect(imageType(jpeg(60_000, 60_000))).toBeNull();
    expect(imageType(png(0, 10))).toBeNull();
  });
});

describe("the picture cache", () => {
  const picture = { type: "image/png" as const, bytes: png() };
  it("loads once for everyone who asks, and again after a while", async () => {
    let time = 0;
    const load = vi.fn(() => Promise.resolve(picture));
    const cache = new PictureCache(load, () => time);
    const all = await Promise.all(
      [1, 2, 3].map(() => cache.get("https://a.example/x")),
    );
    expect(all.every((p) => p === picture)).toBe(true);
    expect(load).toHaveBeenCalledTimes(1);
    time = 10 * 60_000;
    await cache.get("https://a.example/x");
    expect(load).toHaveBeenCalledTimes(2);
  });
  it("remembers a failure for a moment, and keeps the last good picture", async () => {
    let time = 0;
    const load = vi.fn(() => Promise.reject(new Error("down")));
    const cache = new PictureCache(load, () => time);
    expect(await cache.get("https://a.example/x")).toBeNull();
    expect(await cache.get("https://a.example/x")).toBeNull();
    expect(load).toHaveBeenCalledTimes(1);
    load.mockResolvedValueOnce(picture as never);
    time = 10 * 60_000;
    expect(await cache.get("https://a.example/x")).toBe(picture);
    time = 20 * 60_000;
    expect(await cache.get("https://a.example/x")).toBe(picture);
  });
  it("stays within its memory", async () => {
    const big = { type: "image/png" as const, bytes: png(1, 1, 1024 * 1024) };
    const cache = new PictureCache(
      () => Promise.resolve(big),
      () => 0,
      3 * 1024 * 1024,
    );
    for (let i = 0; i < 9; i++) await cache.get(`https://a.example/${i}`);
    expect(cache.size).toBeLessThanOrEqual(3 * 1024 * 1024);
  });
});
