/** What the guide has people copy, against what the server really sends. */
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { readFileSync, rmSync, writeFileSync, mkdtempSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ANSWER_CURL,
  EXAMPLE_ARRIVED,
  EXAMPLE_BODY,
  EXAMPLE_MESSAGE,
  forOtherSide,
  GUIDE_IDS,
  GUIDES,
  markdownOf,
  PROGRAM,
  type Situation,
} from "../../editors/power-chat/lib/connect-guide.js";
import { EXAMPLES } from "./outgoing-examples.js";
import { deliver } from "./outgoing-request.js";
import { ANN, SECRET, setUp } from "./outgoing-stand-in.js";

const cleanUp: Array<() => void> = [];
afterEach(() => {
  for (const task of cleanUp.splice(0).reverse()) task();
});

const docs = readFileSync(
  new URL("../../docs/power-chat.md", import.meta.url),
  "utf8",
);
const inDocs: Situation = {
  ...{ word: "fleet", hasSecret: true, answers: true, at: "docs" },
};

it("shows the server's own example of a message", () => {
  expect(EXAMPLE_MESSAGE).toEqual(EXAMPLES.message);
  expect(JSON.parse(EXAMPLE_BODY)).toEqual(EXAMPLES.message);
  expect(EXAMPLE_ARRIVED).toEqual(EXAMPLES.trigger);
  expect(docs).toContain(JSON.stringify(EXAMPLES.trigger, null, 2));
});

it("names only fields that a message has", () => {
  const paths = GUIDE_IDS.flatMap((id) => [
    ...JSON.stringify(GUIDES[id].guide(inDocs)).matchAll(
      /\bbody\.([a-z][\w.]*)/gi,
    ),
  ]).map(([, path]) => path);
  expect(paths).toContain("answerUrl");
  for (const path of paths) {
    expect(EXAMPLES.message).toHaveProperty(path);
  }
});

it("is in the docs, word for word", () => {
  for (const id of ["any", "program", "fetching"] as const) {
    expect(docs).toContain(markdownOf(GUIDES[id].guide(inDocs)));
  }
});

it("says what each side has to do, and whose turn it is when it fails", () => {
  const { steps } = GUIDES.any.guide(inDocs);
  expect(steps.flatMap(({ part }) => part ?? [])).toEqual([
    "Here in Power Chat",
    "In your service",
    "Then try it",
    "If it doesn't work",
  ]);
  const said = steps.map(({ say }) => say).join("\n");
  for (const what of ["Word and channels", "Address", "Secret", "Answers"]) {
    expect(said).toContain(`**${what}`);
  }
  const from = steps.findIndex(({ part }) => part === "If it doesn't work");
  const problems = steps
    .slice(from)
    .map(({ say }) => say)
    .join("\n");
  for (const status of ["401", "404", "4xx", "5xx"]) {
    expect(problems).toContain(status);
  }
});

it("copies all for the other side, who doesn't see this chat", () => {
  const now = { ...inDocs, at: "form", word: "shop" } as const;
  const button = GUIDES.any.guide(now).steps.find(({ copy }) => copy)?.copy;
  const text = forOtherSide(now);
  expect(button?.text).toBe(text);
  expect(text).toContain("@shop");
  expect(text).toContain(EXAMPLE_BODY.split("\n")[1]);
  expect(text).toContain(ANSWER_CURL.split("\n")[0]);
  expect(text).toContain(PROGRAM.trimEnd());
  // What is only on these pages means nothing to them.
  expect(text).not.toMatch(
    /below|under \*\*Change|Here in Power Chat|Set one here/,
  );
  expect(text).toContain("ask whoever gave you this for it");
  expect(forOtherSide({ ...now, hasSecret: false })).not.toContain(
    "ask whoever gave you this for it",
  );
  expect(forOtherSide({ ...now, answers: false })).not.toContain(ANSWER_CURL);
  // The docs have no button.
  expect(GUIDES.any.guide(inDocs).steps.some(({ copy }) => copy)).toBe(false);
});

it("has a command whose answer the server takes", async () => {
  const { to, make, post, answer, messages } = await setUp();
  await make();
  await post("@fleet fix it");
  const [, type, text] = /-H '([^']*)'[^]*-d '([^']*)'/.exec(ANSWER_CURL) ?? [];
  const [name, value] = type.split(": ");
  const { answerUrl } = to.bodies()[0];
  const { status } = await answer(answerUrl, text, { [name]: value });
  expect(status).toBeLessThan(300);
  expect(messages().at(-1)?.content).toBe("The test is **fixed**.");
});

/** It shows what it reads along. */
const READING = PROGRAM.replace(
  "async function overheard(message, channel) {}",
  'async function overheard({ text }, { name }) { console.log(name + ": " + text); }',
).replace(
  "async function arrived(message, channel) {}",
  'async function arrived({ text, saidBy }) { console.log(saidBy + ": " + text); }',
);

const hasBun = spawnSync("bun", ["--version"]).status === 0;
const node = /node[^/]*$/.test(process.execPath) ? process.execPath : "node";

describe.each([
  { by: "Node", command: node, can: true },
  { by: "Bun", command: "bun", can: hasBun },
])("the program to copy, with $by", ({ command, can }) => {
  /** Runs exactly the text that is shown. */
  async function run(secret = SECRET, text = PROGRAM) {
    const folder = mkdtempSync(join(tmpdir(), "connect-guide-"));
    cleanUp.push(() => rmSync(folder, { recursive: true, force: true }));
    writeFileSync(join(folder, "bot.mjs"), text);
    const child: ChildProcess = spawn(command, ["bot.mjs"], {
      cwd: folder,
      env: { PATH: process.env.PATH, PORT: "0", SECRET: secret },
    });
    cleanUp.push(() => void child.kill());
    let said = "";
    for (const from of [child.stdout, child.stderr]) {
      from?.on("data", (part: Buffer) => (said += part.toString()));
    }
    const port = await vi.waitFor(
      () => {
        const [, found] = /Listening on port (\d+)/.exec(said) ?? [];
        expect(found, said).toBeTruthy();
        return found;
      },
      { timeout: 20_000 },
    );
    const host = `127.0.0.1:${port}`;
    return { host, address: `http://${host}/`, said: () => said };
  }

  /** Where the program's answers go: straight to the server's own code. */
  async function door() {
    const got: string[] = [];
    let take: (url: string, raw: string, type: string) => Promise<number>;
    const server = createServer((request, response) => {
      const parts: Buffer[] = [];
      request.on("data", (part: Buffer) => parts.push(part));
      request.on("end", () => {
        const raw = Buffer.concat(parts).toString();
        got.push(raw);
        void take(
          request.url ?? "",
          raw,
          request.headers["content-type"] ?? "",
        ).then((status) => response.writeHead(status).end());
      });
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    cleanUp.push(() => {
      server.closeAllConnections();
      server.close();
    });
    const { port } = server.address() as AddressInfo;
    return {
      got,
      baseUrl: `http://127.0.0.1:${port}`,
      opens: (how: typeof take) => (take = how),
    };
  }

  it.skipIf(!can)(
    "takes a test and an order from the server, and answers twice",
    async () => {
      const { host, address } = await run();
      const { baseUrl, opens } = await door();
      const world = await setUp({ baseUrl });
      opens(async (url, raw, type) => {
        const headers = { "content-type": type };
        return (await world.answer(url, raw, headers)).status;
      });
      vi.stubEnv("POWER_CHAT_WEBHOOK_HOSTS", host);
      // It is read as the server starts.
      await world.restart();
      const { id } = await world.make({ address });
      const test = await world.ask("powerChatTestOutgoingWebhook", ANN, {
        ...{ serverId: "team", userId: ANN, webhookId: id },
      });
      expect(test).toMatchObject({ result: "SENT", status: 200 });
      const asked = await world.post("@fleet fix it");
      expect((await world.deliveries(id))[0]).toMatchObject({
        ...{ result: "SENT", status: 202 },
      });
      await vi.waitFor(() => {
        const answers = world
          .messages()
          .filter(({ replyToId }) => replyToId === asked.id);
        expect(answers.map(({ content }) => content)).toEqual([
          "On it.",
          "Done, Ann. You wrote: fix it",
        ]);
      });
    },
  );

  it.skipIf(!can)(
    "does nothing twice, and nothing for a wrong signature",
    async () => {
      const { host, address } = await run();
      const { baseUrl, got, opens } = await door();
      opens(() => Promise.resolve(200));
      const send = async (secret: string | null, delivery: string) => {
        const body = JSON.stringify({
          ...EXAMPLES.message,
          ...{ delivery, answerUrl: `${baseUrl}/answers/x` },
        });
        const how = {
          named: new Set([host]),
        } as unknown as Parameters<typeof deliver>[3];
        return (await deliver(address, secret, { delivery, body }, how)) as {
          status: number;
        };
      };
      expect(await send("another secret", "a")).toMatchObject({ status: 401 });
      expect(await send(null, "a")).toMatchObject({ status: 401 });
      expect(await send(SECRET, "b")).toMatchObject({ status: 202 });
      await vi.waitFor(() => expect(got).toHaveLength(2));
      expect(await send(SECRET, "b")).toMatchObject({ status: 200 });
      // Nothing came of the second one by the time that a third is done.
      expect(await send(SECRET, "c")).toMatchObject({ status: 202 });
      await vi.waitFor(() => expect(got).toHaveLength(4));
    },
  );

  it.skipIf(!can)(
    "has a place for what a bot reads along, and for what arrives",
    async () => {
      const { address, said } = await run("", READING);
      const body = JSON.stringify(EXAMPLES.channel_message);
      const { status } = await fetch(address, { method: "POST", body });
      expect(status).toBe(200);
      const [{ text }] = EXAMPLES.channel_message.messages;
      await vi.waitFor(() => expect(said()).toContain(`general: ${text}`));
      // And one for what others send to its own address.
      const arrived = JSON.stringify(EXAMPLES.trigger);
      const taken = await fetch(address, { method: "POST", body: arrived });
      expect(taken.status).toBe(200);
      const [news] = EXAMPLES.trigger.messages;
      await vi.waitFor(() =>
        expect(said()).toContain(`stranger: ${news.text}`),
      );
      // It was no order.
      expect(said()).not.toContain("Done,");
    },
  );

  /** What the server gets from the program for one order. */
  async function answersOf(text: string, count: number) {
    const { address } = await run("", text);
    const { baseUrl, got, opens } = await door();
    opens(() => Promise.resolve(200));
    const order = { ...EXAMPLES.message, answerUrl: `${baseUrl}/answers/x` };
    const body = JSON.stringify(order);
    const { status } = await fetch(address, { method: "POST", body });
    expect(status).toBe(202);
    await vi.waitFor(() => expect(got).toHaveLength(count));
    return got.map((raw) => (JSON.parse(raw) as { text?: unknown }).text);
  }

  it.skipIf(!can)(
    "says that it is done when the work says nothing",
    async () => {
      for (const end of ["", 'return "";']) {
        const quiet = PROGRAM.replace(/return "Done, ".*/, end);
        expect(await answersOf(quiet, 2)).toEqual(["On it.", "Done."]);
      }
    },
  );

  it.skipIf(!can)("does the work even if its first word is lost", async () => {
    const lossy = `const real = globalThis.fetch;
globalThis.fetch = () => {
  globalThis.fetch = real;
  return Promise.reject(new TypeError("fetch failed"));
};
${PROGRAM}`;
    expect(await answersOf(lossy, 1)).toEqual([
      `Done, Tom. You wrote: ${EXAMPLES.message.text}`,
    ]);
  });

  it.skipIf(!can)("needs no secret, and stays up whatever comes", async () => {
    const { address, said } = await run("");
    await vi.waitFor(() => expect(said()).toContain("No SECRET"));
    const send = (body: string, more = {}) =>
      fetch(address, { method: "POST", body, ...more }).then(
        ({ status }) => status,
      );
    expect(await fetch(address).then(({ status }) => status)).toBe(405);
    expect(await send("no JSON")).toBe(400);
    expect(await send("null")).toBe(200);
    for (const other of [EXAMPLES.trigger, EXAMPLES.channel_message]) {
      expect(await send(JSON.stringify(other))).toBe(200);
    }
    const quiet = { ...EXAMPLES.message, answerUrl: null };
    expect(await send(JSON.stringify(quiet))).toBe(202);
    await vi.waitFor(() => expect(said()).toContain("Done, Tom."));
    const signature = `sha256=${createHmac("sha256", "x").update("{}").digest("hex")}`;
    expect(
      await send("{}", { headers: { "x-hub-signature-256": signature } }),
    ).toBe(200);
  });
});

it("starts the program that fetches with its key outside the file", () => {
  const { steps } = GUIDES.fetching.guide({ ...inDocs, fetches: true });
  const start = steps.find(({ code }) => code?.language === "sh");
  expect(start?.code?.text).toMatch(/ KEY='pcb_…' node /);
  expect(start?.more).toContain("$env:KEY='pcb_…'");
  expect(start?.more).not.toMatch(/write .* into the line/);
});

it.each([true, false])(
  "starts the program at an address with its secret outside the file",
  (hasSecret) => {
    const { steps } = GUIDES.program.guide({ ...inDocs, hasSecret });
    const start = steps.find(({ code }) => code?.language === "sh");
    const said = `${start?.code?.text}\n${start?.more}`;
    expect(said).toContain("SECRET='the same as here' node bot.mjs");
    expect(said).toContain("$env:SECRET='the same as here'; node bot.mjs");
    expect(said).not.toMatch(/write .* into the line/);
  },
);
