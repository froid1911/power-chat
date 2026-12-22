/**
 * Where recordings are kept: any S3-compatible object storage. Only what is
 * needed of it, signed with Node's own crypto (AWS Signature Version 4).
 */
import { createHash, createHmac } from "node:crypto";

export type StorageConfig = {
  endpoint: string;
  region: string;
  bucket: string;
  /** Before every name, without slashes around it; may be empty. */
  prefix: string;
  accessKey: string;
  secretKey: string;
};

export function storageConfig(
  env: Record<string, string | undefined> = process.env,
): StorageConfig | null {
  const of = (name: string) => env[`RECORDING_S3_${name}`]?.trim() ?? "";
  const config = {
    endpoint: of("ENDPOINT").replace(/\/+$/, ""),
    region: of("REGION") || "us-east-1",
    bucket: of("BUCKET"),
    prefix: of("PREFIX").replace(/^\/+|\/+$/g, ""),
    accessKey: of("ACCESS_KEY"),
    secretKey: of("SECRET_KEY"),
  };
  if (!/^https?:\/\/[^/]+$/i.test(config.endpoint)) return null;
  return config.bucket && config.accessKey && config.secretKey ? config : null;
}

const sha = (data: string) => createHash("sha256").update(data).digest("hex");
const hmac = (key: string | Buffer, data: string) =>
  createHmac("sha256", key).update(data).digest();
/** As the signature wants it: also what encodeURIComponent leaves alone. */
const encode = (text: string) =>
  encodeURIComponent(text).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );

/** The headers that sign a request without a body. */
export function signed(
  config: StorageConfig,
  method: "GET" | "DELETE",
  key: string,
  now = new Date(),
): { url: string; headers: Record<string, string> } {
  const host = new URL(config.endpoint).host;
  const path = `/${encode(config.bucket)}/${key.split("/").map(encode).join("/")}`;
  const time = now.toISOString().replace(/[-:]|\.\d{3}/g, "");
  const day = time.slice(0, 8);
  const body = sha("");
  const names = "host;x-amz-content-sha256;x-amz-date";
  const request = [
    method,
    path,
    "",
    `host:${host}`,
    `x-amz-content-sha256:${body}`,
    `x-amz-date:${time}`,
    "",
    names,
    body,
  ].join("\n");
  const scope = `${day}/${config.region}/s3/aws4_request`;
  const signing = ["AWS4-HMAC-SHA256", time, scope, sha(request)].join("\n");
  const signer = [config.region, "s3", "aws4_request"].reduce(
    (k, part) => hmac(k, part),
    hmac(`AWS4${config.secretKey}`, day),
  );
  const signature = createHmac("sha256", signer).update(signing).digest("hex");
  return {
    url: `${config.endpoint}${path}`,
    headers: {
      "x-amz-content-sha256": body,
      "x-amz-date": time,
      authorization: `AWS4-HMAC-SHA256 Credential=${config.accessKey}/${scope}, SignedHeaders=${names}, Signature=${signature}`,
    },
  };
}

export interface RecordingStorage {
  /** The file, or null when there is none. */
  read(key: string): Promise<Buffer | null>;
  /** Fine when it is gone already. */
  remove(key: string): Promise<void>;
}

export function objectStorage(
  config: StorageConfig,
  request: typeof fetch = fetch,
): RecordingStorage {
  const ask = async (method: "GET" | "DELETE", key: string) => {
    const { url, headers } = signed(config, method, key);
    const response = await request(url, {
      method,
      headers,
      signal: AbortSignal.timeout(60_000),
    });
    if (response.ok) return response;
    const said = await response.text().catch(() => "");
    // A missing bucket is a wrong setting, not a missing file.
    if (response.status === 404 && !said.includes("NoSuchBucket")) return null;
    throw new Error(`The recording storage answered ${response.status}.`);
  };
  return {
    async read(key) {
      const response = await ask("GET", key);
      return response && Buffer.from(await response.arrayBuffer());
    },
    async remove(key) {
      await ask("DELETE", key);
    },
  };
}
