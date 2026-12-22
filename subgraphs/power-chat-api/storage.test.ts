import { describe, expect, it } from "vitest";
import { objectStorage, signed, storageConfig } from "./storage.js";

const env = {
  RECORDING_S3_ENDPOINT: "https://fsn1.example.com/",
  RECORDING_S3_REGION: "fsn1",
  RECORDING_S3_BUCKET: "calls",
  RECORDING_S3_PREFIX: "/env-a/",
  RECORDING_S3_ACCESS_KEY: "id",
  RECORDING_S3_SECRET_KEY: "secret",
};
const config = storageConfig(env)!;

describe("the recording storage", () => {
  it("needs an address, a bucket and both keys", () => {
    expect(config).toMatchObject({
      endpoint: "https://fsn1.example.com",
      prefix: "env-a",
    });
    for (const name of ["ENDPOINT", "BUCKET", "ACCESS_KEY", "SECRET_KEY"]) {
      expect(
        storageConfig({ ...env, [`RECORDING_S3_${name}`]: " " }),
      ).toBeNull();
    }
    expect(storageConfig({ ...env, RECORDING_S3_ENDPOINT: "fsn1" })).toBeNull();
  });

  it("signs the path as it is sent, and never sends the secret", () => {
    const { url, headers } = signed(config, "GET", "env-a/a b(1).ogg");
    expect(url).toBe("https://fsn1.example.com/calls/env-a/a%20b%281%29.ogg");
    expect(headers.authorization).toMatch(/^AWS4-HMAC-SHA256 Credential=id\//);
    expect(JSON.stringify(headers)).not.toContain("secret");
  });

  it("tells a missing file from a missing bucket", async () => {
    const answer = (status: number, body: string) =>
      objectStorage(config, () =>
        Promise.resolve(new Response(body, { status })),
      );
    expect(await answer(404, "NoSuchKey").stream("x")).toBeNull();
    await answer(404, "NoSuchKey").remove("x");
    await expect(answer(404, "NoSuchBucket").stream("x")).rejects.toThrow(
      "404",
    );
    await expect(answer(403, "").remove("x")).rejects.toThrow("403");
    const chunks = [];
    for await (const chunk of (await answer(200, "abc").stream("x"))!) {
      chunks.push(chunk);
    }
    expect(Buffer.concat(chunks).toString()).toBe("abc");
  });

  it("reads a part, from a storage that ignores ranges too", async () => {
    const part = (status: number, body: string) =>
      objectStorage(config, () =>
        Promise.resolve(new Response(body, { status })),
      ).part("x", 1, 3);
    expect((await part(206, "bc"))?.toString()).toBe("bc");
    expect((await part(200, "abcd"))?.toString()).toBe("bc");
  });
});
