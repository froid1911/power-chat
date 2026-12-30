import { expect, it } from "vitest";
import { liveKitRecorder } from "./recorder.js";

const VOICE = {
  ...{ url: "wss://voice.example", api: "https://voice.example" },
  ...{ key: "key", secret: "a secret of some length" },
};

const answering = (status: number, body: object) =>
  liveKitRecorder(VOICE, null, (() =>
    Promise.resolve(Response.json(body, { status }))) as typeof fetch);

it("finds nothing where the recorder has forgotten a file", async () => {
  // LiveKit's answer about a single one that it doesn't have.
  const gone = { code: "not_found", msg: "egress does not exist" };
  expect(await answering(404, gone).find("eg-1")).toBeNull();
  expect(await answering(200, { items: [] }).find("eg-1")).toBeNull();
});

it("doesn't take a recorder that is in trouble for one that forgot", async () => {
  const down = { code: "unavailable", msg: "try later" };
  await expect(answering(503, down).find("eg-1")).rejects.toThrow("503");
  // Such as a proxy that leads nowhere.
  await expect(answering(404, {}).find("eg-1")).rejects.toThrow("404");
});
