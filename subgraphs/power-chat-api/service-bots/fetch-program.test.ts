/**
 * The program to copy for a bot whose program fetches its messages: exactly
 * that text, against the server's own code, stopped at each point.
 */
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  FETCH_FILE,
  FETCH_PROGRAM,
} from "../../../editors/power-chat/lib/fetch-program.js";
import { ANN } from "../outgoing-stand-in.js";
import { callOn, withKey, type WithKey } from "./stand-in.js";

const cleanUp: Array<() => unknown> = [];
afterEach(async () => {
  for (const task of cleanUp.splice(0).reverse()) await task();
});

const node = /node[^/]*$/.test(process.execPath) ? process.execPath : "node";
const hasBun = spawnSync("bun", ["--version"]).status === 0;
/** Reads the text with a word for each run in front of the answer. */
const COUNTED = FETCH_PROGRAM.replace(
  'return "Done, "',
  'console.log("working");\n  return "Done, "',
);

type Call = { path: string; body: Record<string, unknown> };
/** Stops the program at a call: before the server does it, or after. */
type Stop = { at: string; when: "before" | "after" };

/** The routes of the server, for programs on this computer. */
async function door(world: WithKey) {
  const calls: Call[] = [];
  const now: { stop: Stop | null; kill: () => void } = {
    ...{ stop: null, kill: () => undefined },
  };
  const server = createServer((request, response) => {
    const gone = new AbortController();
    response.on("close", () => gone.abort());
    const answer = async () => {
      const parts: Buffer[] = [];
      for await (const part of request) parts.push(part as Buffer);
      const body = JSON.parse(Buffer.concat(parts).toString()) as Call["body"];
      const path = request.url!.slice(1);
      calls.push({ path, body });
      const isAt = (when: Stop["when"]) =>
        now.stop?.at === path && now.stop.when === when;
      if (isAt("before")) return now.kill();
      const key = request.headers.authorization!.slice("Bearer ".length);
      const sent = request.headers["idempotency-key"] as string | undefined;
      const reply = await callOn(world, key, ["POST", path], body, {
        ...{ signal: gone.signal },
        ...(sent && { headers: { "idempotency-key": sent } }),
      });
      const { events } = reply.body as { events?: unknown[] };
      const isEmpty = path === "events/take" && !events?.length;
      if (isAt("after") && !isEmpty) return now.kill();
      if (response.destroyed) return;
      const retry = reply.headers.get("retry-after");
      response
        .writeHead(reply.status, {
          "content-type": "application/json",
          ...(retry && { "retry-after": "0.05" }),
        })
        .end(JSON.stringify(reply.body));
    };
    void answer().catch(() => response.destroy());
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  cleanUp.push(() => {
    server.closeAllConnections();
    server.close();
  });
  const { port } = server.address() as AddressInfo;
  return { calls, now, url: `http://127.0.0.1:${port}` };
}

async function computer(world: WithKey, command = node, program = COUNTED) {
  const folder = mkdtempSync(join(tmpdir(), "fetch-program-"));
  cleanUp.push(() => rmSync(folder, { recursive: true, force: true }));
  writeFileSync(join(folder, FETCH_FILE), program);
  const { calls, now, url } = await door(world);
  let said = "";
  const start = (key = world.secret) => {
    const child: ChildProcess = spawn(command, [FETCH_FILE], {
      cwd: folder,
      env: { PATH: process.env.PATH, SERVER: url, KEY: key },
    });
    for (const from of [child.stdout, child.stderr]) {
      from?.on("data", (part: Buffer) => (said += part.toString()));
    }
    const over = new Promise<number | null>((done) => child.on("exit", done));
    const stop = () => {
      child.kill("SIGKILL");
      return over;
    };
    cleanUp.push(stop);
    now.kill = () => void stop();
    return { over, stop };
  };
  const jobs = () =>
    JSON.parse(readFileSync(join(folder, "jobs.json"), "utf8")) as Record<
      string,
      { doneAt?: number }
    >;
  const isDone = () =>
    vi.waitFor(
      () => {
        const all = Object.values(jobs());
        expect(all.length, said).toBeGreaterThan(0);
        expect(all.every(({ doneAt }) => doneAt)).toBe(true);
      },
      { timeout: 20_000 },
    );
  return { start, isDone, jobs, calls, now, said: () => said };
}

describe.each([
  { by: "Node", command: node, can: true },
  { by: "Bun", command: "bun", can: hasBun },
])("the program that fetches, with $by", ({ command, can }) => {
  it.skipIf(!can)("takes an order and answers it once", async () => {
    const world = await withKey();
    const { start, isDone } = await computer(world, command, FETCH_PROGRAM);
    start();
    const { id } = await world.order("fix it");
    await isDone();
    expect(world.under(id).map(({ content }) => content)).toEqual([
      "Done, Cleo. You wrote: fix it",
    ]);
    expect(await world.rows()).toMatchObject([{ result: "SENT" }]);
  });

  it.skipIf(!can).each<Stop & { runs: number }>([
    // Lent, and never saved: it comes again when the minute is over.
    { at: "events/take", when: "after", runs: 1 },
    // Saved, but the chat doesn't know.
    { at: "events/ack", when: "before", runs: 1 },
    // The chat knows, and nothing was done.
    { at: "events/ack", when: "after", runs: 1 },
    // Done, and not said.
    { at: "messages", when: "before", runs: 1 },
    // Said, and not noted.
    { at: "messages", when: "after", runs: 1 },
  ])("loses nothing when it is stopped $when $at", async (stop) => {
    const world = await withKey();
    const { start, isDone, now, said, calls } = await computer(world, command);
    now.stop = stop;
    const first = start();
    const { id } = await world.order("fix it");
    await first.over;
    expect(calls.map(({ path }) => path)).toContain(stop.at);
    now.stop = null;
    // Whatever it had, it has no more.
    await world.later(61_000);
    start();
    await isDone();
    // It asks on, and what comes again is acknowledged.
    await vi.waitFor(async () =>
      expect(await world.rows()).toMatchObject([{ result: "SENT" }]),
    );
    expect(world.under(id).map(({ content }) => content)).toEqual([
      "Done, Cleo. You wrote: fix it",
    ]);
    expect(said().match(/working/g)).toHaveLength(stop.runs);
  });
});

it("does nothing twice when an order comes again", async () => {
  const world = await withKey();
  const { start, isDone, now, said, calls } = await computer(world);
  // Saved and not acknowledged, and done after the start before it comes.
  now.stop = { at: "events/ack", when: "before" };
  const first = start();
  await world.order("fix it");
  await first.over;
  now.stop = null;
  start();
  await isDone();
  await world.later(61_000);
  await world.order("and this");
  await vi.waitFor(async () =>
    expect(await world.rows()).toMatchObject([
      { result: "SENT" },
      { result: "SENT" },
    ]),
  );
  await isDone();
  expect(said().match(/working/g)).toHaveLength(2);
  expect(calls.filter(({ path }) => path === "messages")).toHaveLength(2);
});

it("takes a test and does nothing for it", async () => {
  const world = await withKey();
  const { start, said, calls } = await computer(world);
  start();
  await vi.waitFor(() => expect(calls.length).toBeGreaterThan(0), 20_000);
  const test = await world.ask("powerChatTestOutgoingWebhook", ANN, {
    ...{ serverId: "team", userId: ANN, webhookId: world.id },
  });
  expect(test).toMatchObject({ result: "WAITING" });
  await vi.waitFor(async () =>
    expect(await world.rows()).toMatchObject([{ result: "SENT" }]),
  );
  expect(said()).not.toContain("working");
});

it("ends when its key was revoked", async () => {
  const world = await withKey();
  const { start, said } = await computer(world);
  const { over } = start(`pcb_${"x".repeat(43)}`);
  expect(await over).toBe(1);
  expect(said()).toContain("BAD_KEY");
});
