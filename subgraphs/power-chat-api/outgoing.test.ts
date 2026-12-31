import type { LookupAddress } from "node:dns";
import { describe, expect, it } from "vitest";
import manifest from "../../powerhouse.manifest.json" with { type: "json" };
import {
  ANSWER_FOR_MS,
  answerToken,
  isGenuine,
  newAnswerKey,
  readToken,
} from "./outgoing-answers.js";
import { checkedAddress, namedHosts } from "./outgoing-input.js";
import { hostsNamed, isKnownAddress } from "./outgoing-place.js";
import { afterWord, deliver } from "./outgoing-request.js";

const { named, left } = namedHosts(
  " localhost:3773, Box.Lan:3773 ,[::1]:80,nowhere,http://a.example:80,",
);
const outside = (): Promise<LookupAddress[]> =>
  Promise.resolve([{ address: "93.184.215.14", family: 4 }]);
const inside = (): Promise<LookupAddress[]> =>
  Promise.resolve([{ address: "10.0.0.1", family: 4 }]);
const code = async (task: Promise<unknown>) =>
  task.then(
    () => null,
    (error: { extensions?: { code?: string } }) => error.extensions?.code,
  );

describe("the addresses of services", () => {
  it("are public and encrypted, with a port that no system service has", async () => {
    const check = (address: string, find = outside) =>
      code(checkedAddress(address, named, find));
    for (const fine of [
      "https://hooks.example/a?b=c",
      "https://hooks.example:8443/a",
      "https://hooks.example:1024/a",
    ]) {
      expect([fine, await check(fine)]).toEqual([fine, null]);
    }
    for (const bad of [
      "http://hooks.example/a",
      "https://hooks.example:22/a",
      "https://hooks.example:1023/a",
      "https://user:pass@hooks.example/a",
      "https://user@hooks.example/a",
      "https://127.0.0.1/a",
      "https://2130706433/a",
      "https://0x7f.1/a",
      "https://10.1.2.3:8443/a",
      "https://169.254.169.254/latest",
      "https://[::1]/a",
      "https://[::ffff:10.0.0.1]/a",
      "https://[fd00::1]/a",
      "ftp://hooks.example/a",
      "file:///etc/passwd",
      "javascript:alert(1)",
      "hooks.example/a",
      "",
    ]) {
      expect([bad, await check(bad)]).toEqual([bad, "INVALID_ADDRESS"]);
    }
    expect(await check("https://hooks.example/a", inside)).toBe(
      "INVALID_ADDRESS",
    );
    const gone = () => Promise.reject(new Error("ENOTFOUND"));
    expect(await check("https://hooks.example/a", gone)).toBe(
      "INVALID_ADDRESS",
    );
  });

  it("may be private where whoever runs the server says so, and only there", async () => {
    expect(left).toEqual(["nowhere", "http://a.example:80"]);
    const never = () => Promise.reject(new Error("asked a name server"));
    const check = (address: string) =>
      code(checkedAddress(address, named, never));
    for (const fine of [
      "http://localhost:3773/a",
      "https://localhost:3773/a",
      "http://box.lan:3773/a",
      "http://[::1]/a",
    ]) {
      expect([fine, await check(fine)]).toEqual([fine, null]);
    }
    for (const bad of [
      "http://localhost:3774/a",
      "http://localhost/a",
      "http://127.0.0.1:3773/a",
      "http://box.lan.evil.example:3773/a",
      "http://user:pass@localhost:3773/a",
      "http://nowhere/a",
      "http://[::1]:81/a",
    ]) {
      expect([bad, await check(bad)]).toEqual([bad, "INVALID_ADDRESS"]);
    }
  });

  it("are looked up again when something is sent", async () => {
    const message = { delivery: "1", body: "{}" };
    // It led outside when it was entered.
    const outcome = await deliver("https://hooks.example/a", null, message, {
      named,
      find: inside,
    });
    expect(outcome).toMatchObject({ is: "refused", status: null });
    const direct = await deliver("https://10.0.0.1/a", null, message, {
      named,
    });
    expect(direct).toMatchObject({ is: "refused", status: null });
    // No longer named: closed again.
    const closed = await deliver("http://localhost:3773/a", null, message, {
      named: new Set(),
    });
    expect(closed).toMatchObject({ is: "refused", status: null });
  });

  it("are known to the server once somebody said so", () => {
    const local = "http://localhost:4001/x";
    expect(isKnownAddress(local, {})).toBe(false);
    expect(isKnownAddress(local, { PUBLIC_URL: "http://localhost:4001" })).toBe(
      true,
    );
    expect(isKnownAddress("https://chat.example/x", {})).toBe(true);
    const warned: string[] = [];
    const env = { POWER_CHAT_WEBHOOK_HOSTS: "a.example" };
    expect(hostsNamed(env, (text) => warned.push(text)).size).toBe(0);
    expect(warned).toHaveLength(1);
  });

  it("are refused in words, and a host can offer the setting", async () => {
    const refusal = await checkedAddress("http://localhost:1/a", named, inside)
      .then(() => "")
      .catch((error: Error) => error.message);
    expect(refusal).toContain("Whoever looks after your workspace can allow");
    expect(manifest.config.map(({ name }) => name)).toContain(
      "POWER_CHAT_WEBHOOK_HOSTS",
    );
  });
});

describe("the word", () => {
  it("stands at the start, alone", () => {
    expect(afterWord("@FLEET  do it", "fleet")).toBe("do it");
    expect(afterWord("@fleet\ndo it", "fleet")).toBe("do it");
    expect(afterWord("@fleet", "fleet")).toBe("");
    for (const text of ["@fleet: do it", "@fleet-2 do it", " @fleet a", "@a"]) {
      expect(afterWord(text, "fleet")).toBeUndefined();
    }
  });
});

describe("an address for answers", () => {
  it("belongs to one webhook, message and time", () => {
    const key = newAnswerKey();
    const to = { webhookId: "w1", messageId: "m_1", until: ANSWER_FOR_MS };
    const read = readToken(answerToken(key, to))!;
    expect(read).toMatchObject(to);
    expect(isGenuine(key, read)).toBe(true);
    expect(isGenuine(newAnswerKey(), read)).toBe(false);
    for (const other of [
      { webhookId: "w2" },
      { messageId: "m_2" },
      { until: to.until + 1 },
    ]) {
      expect(isGenuine(key, { ...read, ...other })).toBe(false);
    }
    expect(readToken("a.b.c")).toBeUndefined();
  });
});
