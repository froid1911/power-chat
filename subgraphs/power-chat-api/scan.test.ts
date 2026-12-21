import { createServer, type Server } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { clamavConfig, parseClamdReply, scanBytes } from "./scan.js";

let server: Server | undefined;
afterEach(() => {
  server?.close();
  server = undefined;
});

/** A stand-in clamd: reads one INSTREAM, then answers with `reply(bytes)`. */
function fakeClamd(reply: (bytes: Buffer) => string | null): Promise<number> {
  return new Promise((resolve) => {
    server = createServer((socket) => {
      let data = Buffer.alloc(0);
      socket.on("data", (chunk: Buffer) => {
        data = Buffer.concat([data, chunk]);
        const command = "zINSTREAM\0";
        if (data.length < command.length) return;
        expect(data.subarray(0, command.length).toString()).toBe(command);
        // Read the length-prefixed chunks until the zero-length one.
        let at = command.length;
        const body: Buffer[] = [];
        while (at + 4 <= data.length) {
          const size = data.readUInt32BE(at);
          if (size === 0) {
            const answer = reply(Buffer.concat(body));
            if (answer !== null) socket.end(`${answer}\0`);
            return;
          }
          if (at + 4 + size > data.length) return;
          body.push(data.subarray(at + 4, at + 4 + size));
          at += 4 + size;
        }
      });
    }).listen(0, "127.0.0.1", () => {
      resolve((server!.address() as { port: number }).port);
    });
  });
}

const config = (port: number, timeoutMs = 2000) => ({
  host: "127.0.0.1",
  port,
  timeoutMs,
});

describe("ClamAV scanning", () => {
  it("is off without CLAMAV_HOST, and defaults the port and timeout", () => {
    expect(clamavConfig({})).toBeNull();
    expect(clamavConfig({ CLAMAV_HOST: "clamav" })).toEqual({
      host: "clamav",
      port: 3310,
      timeoutMs: 30_000,
    });
  });

  it("streams every byte in chunks and reads a clean verdict", async () => {
    const bytes = new Uint8Array(200_000).map((_, i) => i % 251);
    let received = 0;
    const port = await fakeClamd((body) => {
      received = body.length;
      return body.equals(Buffer.from(bytes))
        ? "stream: OK"
        : "stream: Mismatch FOUND";
    });
    await expect(scanBytes(config(port), bytes)).resolves.toEqual({
      clean: true,
    });
    expect(received).toBe(bytes.length);
  });

  it("reports what it found in an infected file", async () => {
    const port = await fakeClamd(() => "stream: Eicar-Test-Signature FOUND");
    await expect(
      scanBytes(config(port), new TextEncoder().encode("X5O!P%@AP")),
    ).resolves.toEqual({ clean: false, signature: "Eicar-Test-Signature" });
  });

  it("fails on an error answer, a silent clamd and an unreachable one", async () => {
    const erring = await fakeClamd(() => "INSTREAM size limit exceeded. ERROR");
    await expect(scanBytes(config(erring), new Uint8Array(10))).rejects.toThrow(
      /size limit exceeded/,
    );
    server?.close();
    const silent = await fakeClamd(() => null);
    await expect(
      scanBytes(config(silent, 200), new Uint8Array(10)),
    ).rejects.toThrow(/in time/);
    server?.close();
    server = undefined;
    await expect(scanBytes(config(1), new Uint8Array(10))).rejects.toThrow();
  });

  it("reads clamd's answers", () => {
    expect(parseClamdReply("stream: OK\0")).toEqual({ clean: true });
    expect(() => parseClamdReply("")).toThrow(/nothing/);
  });
});
