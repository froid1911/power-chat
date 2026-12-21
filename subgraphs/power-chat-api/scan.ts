/**
 * Virus scanning with ClamAV, when `CLAMAV_HOST` is set: a file's bytes go
 * to clamd over its INSTREAM protocol before anyone may download them.
 */
import { connect } from "node:net";

export type ScanResult = { clean: true } | { clean: false; signature: string };
export type ClamavConfig = { host: string; port: number; timeoutMs: number };

export function clamavConfig(
  env: Record<string, string | undefined> = process.env,
): ClamavConfig | null {
  const host = env.CLAMAV_HOST?.trim();
  if (!host) return null;
  const port = Number(env.CLAMAV_PORT);
  const timeout = Number(env.CLAMAV_TIMEOUT_MS);
  return {
    host,
    port: Number.isInteger(port) && port > 0 ? port : 3310,
    timeoutMs: Number.isFinite(timeout) && timeout > 0 ? timeout : 30_000,
  };
}

/** Reads clamd's answer: "stream: OK", or "stream: <signature> FOUND". */
export function parseClamdReply(reply: string): ScanResult {
  const text = reply.replace(/\0/g, "").trim();
  if (/^stream: OK$/.test(text)) return { clean: true };
  const found = /^stream: (.+) FOUND$/.exec(text);
  if (found) return { clean: false, signature: found[1] };
  throw new Error(`ClamAV answered: ${text || "nothing"}`);
}

const CHUNK = 64 * 1024;

/** Sends bytes to clamd and returns its verdict. Throws when clamd can't be reached or fails. */
export function scanBytes(
  config: ClamavConfig,
  bytes: Uint8Array,
): Promise<ScanResult> {
  return new Promise((resolve, reject) => {
    const socket = connect(config.port, config.host);
    let reply = "";
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      fn();
    };
    socket.setTimeout(config.timeoutMs, () =>
      finish(() => reject(new Error("ClamAV didn't answer in time."))),
    );
    socket.on("error", (error) => finish(() => reject(error)));
    socket.on("data", (data: Buffer) => {
      reply += data.toString("utf8");
      if (reply.includes("\0")) {
        finish(() => {
          try {
            resolve(parseClamdReply(reply));
          } catch (error) {
            reject(error instanceof Error ? error : new Error(String(error)));
          }
        });
      }
    });
    socket.on("end", () =>
      finish(() => {
        try {
          resolve(parseClamdReply(reply));
        } catch (error) {
          reject(error instanceof Error ? error : new Error(String(error)));
        }
      }),
    );
    socket.on("connect", () => {
      socket.write("zINSTREAM\0");
      for (let at = 0; at < bytes.length; at += CHUNK) {
        const chunk = bytes.subarray(at, at + CHUNK);
        const size = Buffer.alloc(4);
        size.writeUInt32BE(chunk.length);
        socket.write(size);
        socket.write(chunk);
      }
      socket.write(Buffer.alloc(4));
    });
  });
}
