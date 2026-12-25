import type { LookupAddress } from "node:dns";
import { createServer, type RequestListener, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { gzipSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import {
  type Asked,
  checkUrl,
  fetchPublic,
  isPublicAddress,
  lookupAllowed,
  NotAllowed,
} from "./public-fetch.js";

describe("public addresses", () => {
  it("are all but those of a machine, its network and its cloud", () => {
    for (const address of [
      "8.8.8.8",
      "172.32.0.1",
      "100.128.0.1",
      "2606:4700::1111",
      "2001:4860:4860::8888",
    ]) {
      expect(isPublicAddress(address), address).toBe(true);
    }
    for (const address of [
      "127.0.0.1",
      "0.0.0.0",
      "10.1.2.3",
      "172.16.0.1",
      "172.31.255.255",
      "192.168.1.1",
      "100.64.0.1",
      "169.254.169.254",
      "224.0.0.1",
      "255.255.255.255",
      "::",
      "::1",
      "fe80::1",
      "fd00::1",
      "ff02::1",
      // The same private address in other clothes.
      "::ffff:10.0.0.1",
      "::ffff:a00:1",
      "64:ff9b::a00:1",
      "2002:a00:1::",
      "2001::a00:1",
      "not an address",
    ]) {
      expect(isPublicAddress(address), address).toBe(false);
    }
  });

  it("are the only ones asked, however they are written", () => {
    const check = (url: string) => () =>
      checkUrl(new URL(url), isPublicAddress);
    for (const url of [
      "http://127.0.0.1/",
      "http://2130706433/",
      "http://0x7f.1/",
      "http://0177.0.0.1/",
      "http://[::1]/",
      "http://[::ffff:127.0.0.1]/",
      "http://169.254.169.254/latest/meta-data/",
      "http://user:secret@example.com/",
      "https://example.com:8443/",
      "file:///etc/passwd",
      "ftp://example.com/",
    ]) {
      expect(check(url), url).toThrow(NotAllowed);
    }
    expect(check("https://example.com/a?b")).not.toThrow();
    expect(check("http://example.com:80/")).not.toThrow();
  });

  it("are what a name must lead to", async () => {
    const inside = { address: "10.0.0.1", family: 4 };
    const outside = { address: "2606:4700::1111", family: 6 };
    const look = (all: boolean, find: () => Promise<LookupAddress[]>) =>
      new Promise((resolve) =>
        lookupAllowed(isPublicAddress, find)("a.example", { all }, (...told) =>
          resolve(told),
        ),
      );
    const refused = [expect.any(NotAllowed), []];
    expect(await look(true, async () => [inside])).toEqual(refused);
    expect(await look(false, async () => [inside])).toEqual(refused);
    expect(await look(true, async () => [])).toEqual(refused);
    // Only the public ones of several.
    const both = async () => [inside, outside];
    expect(await look(true, both)).toEqual([null, [outside]]);
    expect(await look(false, both)).toEqual([null, "2606:4700::1111", 6]);
    const unknown = new Error("no such name");
    expect(await look(true, () => Promise.reject(unknown))).toEqual([
      unknown,
      [],
    ]);
  });
});

describe("fetching", () => {
  let server: Server | undefined;
  const serve = async (listener: RequestListener) => {
    server = createServer(listener);
    await new Promise<void>((done) => server!.listen(0, "127.0.0.1", done));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  };
  afterEach(() => {
    server?.closeAllConnections();
    server?.close();
  });
  const ask = (url: string, more: Partial<Asked> = {}) =>
    fetchPublic(url, {
      accept: "text/html",
      most: () => 1000,
      signal: AbortSignal.timeout(2000),
      allows: () => true,
      anyPort: true,
      ...more,
    });

  it("reads a page, also a packed one, and says where it was", async () => {
    const base = await serve((request, response) => {
      if (request.url === "/old") {
        response.writeHead(302, { location: "/new" }).end();
        return;
      }
      response.writeHead(200, {
        "content-type": 'Text/HTML; charset="iso-8859-1"',
        "content-encoding": "gzip",
      });
      response.end(gzipSync(`hello ${request.headers["user-agent"]}`));
    });
    const page = await ask(`${base}/old`);
    expect(page).toMatchObject({
      status: 200,
      url: `${base}/new`,
      type: "text/html",
      charset: "iso-8859-1",
      cut: false,
    });
    expect(page.body.toString()).toMatch(/^hello .*PowerChatBot/);
  });

  it("checks every hop", async () => {
    const base = await serve((_request, response) => {
      response.writeHead(302, { location: "http://10.0.0.1/" }).end();
    });
    const allows = (address: string) => address === "127.0.0.1";
    await expect(ask(base, { allows })).rejects.toThrow(NotAllowed);
  });

  it("doesn't go round in circles", async () => {
    let asked = 0;
    const base = await serve((_request, response) => {
      asked++;
      response.writeHead(302, { location: "/again" }).end();
    });
    await expect(ask(base)).rejects.toThrow(/too many/);
    expect(asked).toBe(6);
  });

  it("reads no more than it should, also of what unpacks to a lot", async () => {
    const base = await serve((request, response) => {
      const packed = request.url === "/packed";
      response.writeHead(200, {
        "content-type": "text/html",
        ...(packed && { "content-encoding": "gzip" }),
      });
      const much = Buffer.alloc(5_000_000, "a");
      response.end(packed ? gzipSync(much) : much);
    });
    for (const path of ["/", "/packed"]) {
      const page = await ask(base + path);
      expect(page.body.length).toBe(1000);
      expect(page.cut).toBe(true);
    }
    const none = await ask(base, { most: () => 0 });
    expect(none.body.length).toBe(0);
  });

  it("puts together what comes in many pieces", async () => {
    const words = "0123456789".repeat(20_000);
    const base = await serve((_request, response) => {
      response.writeHead(200, { "content-type": "text/html" });
      for (let at = 0; at < words.length; at += 977) {
        response.write(words.slice(at, at + 977));
      }
      response.end();
    });
    const whole = await ask(base, { most: () => 300_000 });
    expect(whole.body.toString()).toBe(words);
    expect(whole.cut).toBe(false);
    const part = await ask(base, { most: () => 150_000 });
    expect(part.body.toString()).toBe(words.slice(0, 150_000));
    expect(part.cut).toBe(true);
    const exact = await ask(base, { most: () => words.length });
    expect(exact).toMatchObject({ cut: false });
    expect(exact.body.length).toBe(words.length);
  });

  it("isn't kept waiting by an answer in another protocol", async () => {
    const base = await serve((_request, response) => {
      response.socket?.write(
        "HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: x\r\n\r\n",
      );
    });
    // Nothing else would end it.
    const never = new AbortController().signal;
    await expect(ask(base, { signal: never })).rejects.toThrow("no answer");
  });

  it("stops once it has what it wants", async () => {
    const base = await serve((_request, response) => {
      response.writeHead(200, { "content-type": "text/html" });
      response.write("<title>x</title></he");
      // The rest never comes.
      setTimeout(() => response.write("ad><body>"), 20);
    });
    const page = await ask(base, { enough: (tail) => tail.includes("</head") });
    expect(page.body.toString()).toBe("<title>x</title></head><body>");
  });

  it("gives up in time, and reads nothing of a page that isn't there", async () => {
    const slow = await serve(() => undefined);
    await expect(
      ask(slow, { signal: AbortSignal.timeout(50) }),
    ).rejects.toThrow();
    server?.closeAllConnections();
    server?.close();
    const gone = await serve((_request, response) => {
      response.writeHead(404, { "content-type": "text/html" }).end("gone");
    });
    expect(await ask(gone)).toMatchObject({ status: 404, cut: true });
  });
});
