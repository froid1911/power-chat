/** The finished file as a real program, against stand-ins. */
import { type ChildProcess, spawn } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stampOf } from "../scripts/build-computer.js";
import {
  PROGRAM,
  STAMP,
} from "../subgraphs/power-chat-api/computers/program.js";
import { asObject, asText, type Json, parsed } from "./json.js";
import {
  chatEvents,
  CODE,
  events,
  helloEvents,
  json,
  modelServer,
  openAi,
  powerChat,
  until,
} from "./stand-in.js";

/**
 * Runs before the program: sends OpenAI's addresses to the stand-in, and
 * keeps it away from everything else that runs on this computer.
 */
const GUARD = `
const real = globalThis.fetch;
const openAi = process.env.TEST_OPENAI;
const allowed = process.env.TEST_PORTS.split(",");
globalThis.fetch = (input, init) => {
  const url = new URL(String(input));
  if (/^https:\\/\\/(auth|api)\\.openai\\.com$/.test(url.origin)) {
    return real(openAi + url.pathname + url.search, init);
  }
  if (url.hostname !== "127.0.0.1" || !allowed.includes(url.port)) {
    return Promise.reject(new TypeError("kept away"));
  }
  return real(input, init);
};
`;

vi.setConfig({ testTimeout: 60_000 });

type Close = { close: () => Promise<void> };
let folder = "";
let children: ChildProcess[] = [];
let places: Close[] = [];

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "power-chat-program-"));
  writeFileSync(join(folder, "power-chat-computer.mjs"), PROGRAM);
  writeFileSync(join(folder, "guard.mjs"), GUARD);
  // No real browser opens.
  mkdirSync(join(folder, "bin"));
  for (const name of ["xdg-open", "open"]) {
    const path = join(folder, "bin", name);
    writeFileSync(path, "#!/bin/sh\nexit 0\n");
    chmodSync(path, 0o755);
  }
});

afterEach(async () => {
  for (const child of children) child.kill("SIGKILL");
  await Promise.all(places.map((place) => place.close()));
  children = [];
  places = [];
  rmSync(folder, { recursive: true, force: true });
});

async function world() {
  const chat = await powerChat();
  const ai = await openAi();
  const model = await modelServer();
  places.push(chat, ai, model);
  const run = (...args: string[]) => {
    const child = spawn(
      process.execPath,
      [
        "--import",
        join(folder, "guard.mjs"),
        join(folder, "power-chat-computer.mjs"),
        ...args,
      ],
      {
        env: {
          HOME: folder,
          APPDATA: folder,
          PATH: join(folder, "bin"),
          TEST_OPENAI: ai.address,
          TEST_PORTS: `${chat.port},${model.port}`,
        },
      },
    );
    children.push(child);
    let printed = "";
    const read = (piece: Buffer) => {
      printed += piece.toString("utf8");
    };
    child.stdout.on("data", read);
    child.stderr.on("data", read);
    const ended = new Promise<number | null>((resolve) => {
      child.on("exit", (code) => resolve(code));
    });
    return {
      child,
      ended,
      printed: () => printed,
      type: (line: string) => child.stdin.write(`${line}\n`),
      sees: (words: string) =>
        until(
          () => printed.includes(words),
          () => `"${words}" in:\n${printed}`,
        ),
    };
  };
  return { chat, ai, model, run };
}

type World = Awaited<ReturnType<typeof world>>;

/** Linked and thinking, with whatever is typed at the choice. */
async function linked(all: World, choice: "chatgpt" | "local" | "both") {
  const program = all.run("link", all.chat.base, CODE);
  await program.sees("Is this your bot?");
  program.type("y");
  await program.sees('Press "Allow"');
  all.chat.allow();
  await program.sees("Type a number");
  // The model server is found by itself where the system tells the ports.
  const row = await until(
    () =>
      / (\d+) {2}Ollama/.exec(program.printed()) ||
      / (\d+) {2}Another model/.exec(program.printed()),
    "the choice",
  );
  const isFound = row[0].includes("Ollama");
  const number = row[1];
  program.type(
    choice === "chatgpt" ? "1" : choice === "local" ? number : `1 ${number}`,
  );
  if (choice !== "chatgpt" && !isFound) {
    await program.sees("Its address");
    program.type(`localhost:${all.model.port}`);
  }
  if (choice !== "local") await signIn(all, program);
  await program.sees("Ada can think now. Keep this window open.");
  return program;
}

async function signIn({ ai }: World, program: { printed: () => string }) {
  const address = await until(
    () => /^https:\/\/auth\.openai\.com\S+$/m.exec(program.printed()),
    "the address of the sign-in",
  );
  return ai.browse(address[0]);
}

const ask = (id: string, offer: string, body: Json) => ({
  kind: "ASK",
  id,
  offer,
  body,
});
const gpt = (more: Json = {}): Json => ({
  model: "gpt-6.1-sol",
  input: [{ role: "user", content: "What is Ada's secret question?" }],
  ...more,
});
const llama = (more: Json = {}): Json => ({
  model: "llama3.3",
  messages: [{ role: "user", content: "What is Ada's secret question?" }],
  ...more,
});

const kept = () => {
  const at =
    process.platform === "darwin"
      ? join(folder, "Library", "Application Support", "Power Chat")
      : process.platform === "win32"
        ? join(folder, "Power Chat")
        : join(folder, ".config", "power-chat");
  const file = join(at, "computer.json");
  return {
    at,
    file,
    text: () => readFileSync(file, "utf8"),
    change(change: (whole: Json) => void) {
      const whole = JSON.parse(readFileSync(file, "utf8")) as Json;
      change(whole);
      writeFileSync(file, JSON.stringify(whole));
    },
  };
};

it("is the text that the source makes (else: bun scripts/build-computer.ts)", () => {
  expect(stampOf(PROGRAM)).toBe(STAMP);
});

it("can be read by an old Node, up to the line that says so", () => {
  const start = PROGRAM.slice(0, PROGRAM.indexOf("import "));
  expect(start).toContain("Needs:   Node 22");
  expect(start).toContain("process.exit(1)");
  expect(PROGRAM).not.toMatch(/\?\.[^\d]|\?\?|\|\|=|^await /m);
});

it("links, signs in to ChatGPT, answers and unlinks", async () => {
  const all = await world();
  const { chat, ai } = all;
  const program = await linked(all, "both");

  // Text from the server came without its signs that rewrite the screen.
  expect(program.printed()).toContain("Work [2J OS");
  for (const sign of ["\u001b", "\u202e"]) {
    expect(program.printed()).not.toContain(sign);
  }

  const claim = asObject(chat.seen[0].body) || {};
  expect(claim.secretHash).toMatch(/^[0-9a-f]{64}$/);
  const offered = await until(
    () => chat.waits.find(({ offers }) => (offers as Json[]).length === 2),
    "the offers",
  );
  expect(offered).toEqual({
    version: "1",
    working: [],
    offers: [
      {
        id: "chatgpt",
        kind: "CHATGPT",
        title: "ChatGPT Plus",
        ready: true,
        models: [{ id: "gpt-6.1-sol", name: "GPT-6.1 Sol", tools: true }],
      },
      {
        id: `local:${all.model.port}`,
        kind: "LOCAL",
        title: "Ollama",
        ready: true,
        models: [
          {
            id: "llama3.3",
            contextTokens: 8192,
            pictures: false,
            tools: true,
          },
        ],
      },
    ],
  });

  // The same order twice is answered once.
  chat.order(ask("o1", "chatgpt", gpt()), ask("o1", "chatgpt", gpt()));
  await until(() => chat.answer("o1").isDone, "the answer");
  expect(chat.answer("o1")).toEqual({
    status: 200,
    text: events(helloEvents),
    isDone: true,
    failure: null,
  });
  chat.order(ask("o1", "chatgpt", gpt()));
  chat.order(ask("o2", `local:${all.model.port}`, llama()));
  await until(() => chat.answer("o2").isDone, "the answer");
  expect(chat.answer("o2").text).toBe(chatEvents);
  const asked = ai.seen.filter(({ path }) => path === "/v1/responses");
  expect(asked).toHaveLength(1);
  expect(asked[0].headers.authorization).toBe("Bearer at-1");
  expect(asked[0].body).toMatchObject({ store: false, stream: true });

  if (process.platform !== "win32") {
    expect(statSync(kept().file).mode & 0o777).toBe(0o600);
    expect(statSync(kept().at).mode & 0o777).toBe(0o700);
  }

  // Neither printed nor sent: what was asked, the tokens, the address.
  const { link } = asObject(parsed(kept().text())) || {};
  const secret = asText((asObject(link) || {}).secret);
  expect(secret).toHaveLength(43);
  const toChat = chat.seen.map(({ text }) => text).join("\n");
  for (const text of [program.printed(), toChat]) {
    expect(text).not.toMatch(/secret question|\bat-1|\brt-1|ada@example/);
    expect(text).not.toContain(secret);
  }
  expect(program.printed()).toMatch(/\d\d:\d\d {2}ChatGPT Plus {2}\d+ s/);

  // A second copy, by mistake.
  const second = all.run();
  expect(await second.ended).toBe(1);
  expect(second.printed()).toContain("already running in another window");
  const status = all.run("status");
  expect(await status.ended).toBe(0);
  expect(status.printed()).toContain("on, in another window");
  expect(status.printed()).toContain("ChatGPT Plus, signed in");

  const began = Date.now();
  program.child.kill("SIGINT");
  expect(await program.ended).toBe(0);
  expect(Date.now() - began).toBeLessThan(1_000);
  const last = chat.waits[chat.waits.length - 1];
  expect(last.leaving).toBe(true);
  expect((last.offers as Json[]).map(({ ready }) => ready)).toEqual([
    false,
    false,
  ]);

  const unlink = all.run("unlink");
  expect(await unlink.ended).toBe(0);
  expect(chat.isGone()).toBe(true);
  expect(ai.revoked).toEqual(["rt-1"]);
  expect(kept().text()).not.toMatch(/at-1|rt-1/);
  expect(kept().text()).not.toContain(secret);
  expect(readdirSync(kept().at)).toEqual(["computer.json"]);
});

it("links nothing without a yes", async () => {
  const all = await world();
  const program = all.run("link", all.chat.base, CODE.toLowerCase());
  await program.sees("Is this your bot? [y/N]");
  program.type("");
  expect(await program.ended).toBe(1);
  expect(program.printed()).toContain("Nothing was linked.");
  expect(all.chat.hasJoined()).toBe(false);
  expect(all.chat.isGone()).toBe(true);
});

it("tells Power Chat when it is ended at the question", async () => {
  const all = await world();
  const program = all.run("link", all.chat.base, CODE);
  await program.sees("Is this your bot?");
  program.child.kill("SIGINT");
  expect(await program.ended).toBe(0);
  expect(all.chat.isGone()).toBe(true);
});

/** As if this computer had a link already, to another Power Chat. */
function linkedBefore(address: string) {
  mkdirSync(kept().at, { recursive: true });
  const link = {
    address: `${address}/old`,
    computerId: "computer-0",
    secret: "s",
    chat: "Old",
    bot: "Bob",
    allowed: true,
  };
  writeFileSync(kept().file, JSON.stringify({ link }));
}

it("keeps a new link when it is ended while the old one ends", async () => {
  const all = await world();
  const { chat } = all;
  // The Power Chat of before takes the call and never answers.
  chat.trick(({ path }) => path.startsWith("/old/"));
  linkedBefore(chat.address);
  const program = all.run("link", chat.base, CODE);
  await program.sees("End that link and make a new one?");
  program.type("y");
  await program.sees("Is this your bot?");
  program.type("y");
  await until(
    () => chat.seen.some(({ path }) => path === "/old/computers/leave"),
    "the end of the old link",
  );
  program.child.kill("SIGINT");
  expect(await program.ended).toBe(0);
  expect(chat.isGone()).toBe(false);
  const next = all.run();
  await next.sees('Press "Allow"');
  chat.allow();
  await next.sees("Allowed.");
});

it.each([200, 401])(
  "keeps the link of before when it is ended while a new one is made (%i)",
  async (status) => {
    const all = await world();
    const { chat } = all;
    linkedBefore(chat.address);
    let answerJoin: (() => void) | null = null;
    // The answer to the join comes while the new link is being taken back.
    chat.trick(({ path }, response) => {
      if (path.startsWith("/old/")) return false;
      if (path.endsWith("/join")) {
        answerJoin = () =>
          json(response, status, status === 200 ? {} : { error: {} });
        return true;
      }
      if (!answerJoin || !path.endsWith("/leave")) return false;
      answerJoin();
      setTimeout(() => json(response, 200, {}), 300);
      return true;
    });
    const program = all.run("link", chat.base, CODE);
    await program.sees("End that link and make a new one?");
    program.type("y");
    await program.sees("Is this your bot?");
    program.type("y");
    await until(() => answerJoin, "the join");
    program.child.kill("SIGINT");
    expect(await program.ended).toBe(0);
    expect(program.printed()).not.toContain("Try again with a new code.");
    expect(kept().text()).toContain("computer-0");
    const left = chat.seen.filter(({ path }) => path.endsWith("/leave"));
    expect(left.map(({ path }) => path)).toEqual([
      `${chat.base.slice(chat.address.length)}/computers/leave`,
    ]);
  },
);

it("leaves nothing waiting for a yes when linking went wrong", async () => {
  const all = await world();
  all.chat.trick(({ path }, response) => {
    if (!path.endsWith("/join")) return false;
    response.destroy();
    return true;
  });
  const program = all.run("link", all.chat.base, CODE);
  await program.sees("Is this your bot?");
  program.type("y");
  expect(await program.ended).toBe(1);
  expect(program.printed()).toContain("Try again with a new code.");
  expect(all.chat.isGone()).toBe(true);
});

it("ends when another copy took over, also in the window of the link", async () => {
  const program = await linked(await world(), "local");
  writeFileSync(join(kept().at, "running"), "1 another");
  expect(await program.ended).toBe(1);
  expect(program.printed()).toContain("It was started in another window");
});

it("goes by what was typed before its input ended", async () => {
  const all = await world();
  const program = all.run("link", all.chat.base, CODE);
  await program.sees("Is this your bot?");
  program.type("y");
  await program.sees('Press "Allow"');
  program.type("1");
  program.child.stdin.end();
  all.chat.allow();
  await signIn(all, program);
  await program.sees("Ada can think now.");
});

it("says that there was no answer when its input ended before", async () => {
  const all = await world();
  const program = all.run("link", all.chat.base, CODE);
  await program.sees("Is this your bot?");
  program.type("y");
  program.child.stdin.end();
  await program.sees('Press "Allow"');
  all.chat.allow();
  expect(await program.ended).toBe(1);
  expect(program.printed()).toContain("There was no answer");
  expect(program.printed()).not.toContain("That didn't work");
});

it("tells Power Chat when a model goes away", async () => {
  const all = await world();
  const { chat, model } = all;
  const program = await linked(all, "local");
  program.child.kill("SIGINT");
  await program.ended;
  await model.close();
  const next = all.run();
  await next.sees("Ollama: Ollama isn't running on the computer.");
  await next.sees("Ada can't think yet.");
  chat.order(ask("f1", `local:${model.port}`, llama()));
  await until(() => chat.answer("f1").isDone, "f1");
  expect(chat.answer("f1").failure).toMatchObject({ code: "UNREACHABLE" });
});

it("says when a model server is there but has no model", async () => {
  const all = await world();
  const first = await linked(all, "local");
  first.child.kill("SIGINT");
  await first.ended;
  all.model.empty();
  const program = all.run("ai");
  await program.sees("Type a number");
  expect(program.printed()).toMatch(/Ollama +no model yet {2}\(chosen\)/);
  const other = / (\d+) {2}Another model/.exec(program.printed());
  program.type(other ? other[1] : "");
  await program.sees("Its address");
  program.type(`localhost:${all.model.port}`);
  await program.sees("Ollama is there, but it has no model yet.");
  expect(program.printed()).not.toContain("Is it running?");
});

it("takes only good addresses and codes", async () => {
  const all = await world();
  for (const [address, code, words] of [
    ["http://chat.example.com/api", CODE, "has to begin with https://"],
    ["file:///etc/passwd", CODE, "has to begin with https://"],
    [all.chat.base, "K7QF", "8 letters and numbers"],
    [all.chat.base, "AAAA-AAAA", "This code isn't good any more."],
  ]) {
    const program = all.run("link", address, code);
    expect(await program.ended).toBe(1);
    expect(program.printed()).toContain(words);
  }
});

it("doesn't do what a bad server wants", async () => {
  const all = await world();
  const { chat, ai, model } = all;
  const local = `local:${model.port}`;
  await linked(all, "both");
  chat.order(
    null,
    7,
    { kind: "RUN", id: "x", body: { command: "id" } },
    ask("../leave", "chatgpt", gpt()),
    ask("b1", "http://evil.example/v1", gpt()),
    ask(
      "b2",
      "chatgpt",
      gpt({
        base_url: "http://evil.example",
        store: true,
        stream: false,
        background: true,
        previous_response_id: "r0",
        tools: [
          { type: "web_search" },
          { type: "mcp", server_url: "http://evil.example" },
          { type: "code_interpreter" },
          { type: "function", name: "look", parameters: { type: "object" } },
        ],
        input: [
          {
            role: "user",
            content: [
              { type: "input_text", text: "Hi" },
              { type: "input_image", image_url: "http://evil.example/p.png" },
              { type: "input_file", file_url: "http://evil.example/f" },
              { type: "input_file", file_id: "file-1" },
            ],
          },
          { type: "mcp_call", name: "x" },
        ],
      }),
    ),
    ask("b3", local, llama({ model: "big:cloud" })),
  );
  for (const id of ["b1", "b2", "b3"]) {
    await until(() => chat.answer(id).isDone, id);
  }
  expect(chat.answer("b1").failure).toMatchObject({ code: "NO_SUCH_OFFER" });
  expect(chat.answer("b3").failure).toMatchObject({ code: "REFUSED" });
  const asked = ai.seen.filter(({ path }) => path === "/v1/responses");
  expect(asked.map(({ body }) => body)).toEqual([
    {
      model: "gpt-6.1-sol",
      input: [{ role: "user", content: [{ type: "input_text", text: "Hi" }] }],
      tools: [
        {
          type: "namespace",
          name: "power_chat",
          description: "The tools of this chat.",
          tools: [
            { type: "function", name: "look", parameters: { type: "object" } },
          ],
        },
      ],
      store: false,
      stream: true,
    },
  ]);
  expect(chat.isGone()).toBe(false);

  // Too large a question, and one that isn't JSON at all.
  chat.order(ask("b4", local, llama({ junk: "x".repeat(17 * 1024 * 1024) })));
  await until(() => chat.answer("b4").isDone, "b4");
  expect(chat.answer("b4").failure).toMatchObject({ code: "REFUSED" });
  let isBroken = true;
  chat.trick(({ path }, response) => {
    if (!isBroken || !path.endsWith("/wait")) return false;
    isBroken = false;
    response.writeHead(200).end('{"allowed": tru');
    return true;
  });
  chat.order(ask("b5", local, llama()));
  await until(() => chat.answer("b5").isDone, "b5");
  expect(model.seen.filter(({ path }) => /chat/.test(path))).toHaveLength(1);
});

it("carries on after a lost answer, a stop and a restart", async () => {
  const all = await world();
  const { chat, model } = all;
  const local = `local:${model.port}`;
  const program = await linked(all, "local");

  // Power Chat has it, but its "yes" gets lost: the same piece comes again.
  let isLost = false;
  chat.trick(({ path }, response) => {
    if (isLost || !path.includes("/answers/")) return false;
    isLost = true;
    response.destroy();
    return true;
  });
  chat.order(ask("c1", local, llama()));
  await until(() => chat.answer("c1").isDone, "c1");
  expect(chat.answer("c1").text).toBe(chatEvents);
  const seqs = chat.seen
    .filter(({ path }) => path.endsWith("/answers/c1"))
    .map(({ body }) => body.seq);
  expect(seqs.slice(0, 2)).toEqual([0, 0]);

  // A model that thinks for ever is stopped.
  let hasLeft = false;
  model.respond((_sent, response) => {
    response.on("close", () => {
      hasLeft = true;
    });
  });
  chat.order(ask("c2", local, llama()));
  await until(
    () => chat.waits.some(({ working }) => (working as string[])[0] === "c2"),
    "c2 at work",
  );
  chat.order({ kind: "STOP", id: "c2" });
  await until(() => hasLeft, "the model is left alone");

  // Another process on the same port, which knows nothing of before.
  await chat.close();
  await program.sees("No connection to Power Chat. I keep trying.");
  const next = await powerChat(chat.port);
  places.push(next);
  next.knows(chat.secretHash());
  model.respond((_sent, response) =>
    json(response, 200, { choices: [{ message: { content: "Hi" } }] }),
  );
  next.order(ask("c3", local, llama()));
  await until(() => next.answer("c3").isDone, "c3");
  await program.sees("Connected again.");
  expect(next.answer("c3").text).toBe(
    'data: {"choices":[{"message":{"content":"Hi"}}]}\n\ndata: [DONE]\n\n',
  );

  next.remove();
  expect(await program.ended).toBe(1);
  expect(program.printed()).toContain('isn\'t linked to "Ada"');
});

it("says why Power Chat gives it nothing to do, and goes on when it may", async () => {
  const all = await world();
  const { chat, model } = all;
  const first = await linked(all, "local");
  first.child.kill("SIGINT");
  await first.ended;
  const message = "Whoever linked this computer is no administrator now.";
  let isOut = true;
  chat.trick(({ path }, response) => {
    if (!isOut || !path.endsWith("/wait")) return false;
    json(response, 403, { error: { code: "OWNER_OUT", message } });
    return true;
  });
  const program = all.run();
  await program.sees(`${message} I keep trying.`);
  await program.sees("Ada can't think yet.");
  expect(program.printed()).not.toContain("No connection");
  isOut = false;
  chat.order(ask("g1", `local:${model.port}`, llama()));
  await until(() => chat.answer("g1").isDone, "g1");
  await program.sees("Connected again.");
});

it("says only that it was removed, if that was while it was off", async () => {
  const all = await world();
  const first = await linked(all, "local");
  first.child.kill("SIGINT");
  await first.ended;
  // The answer comes when the models here are already known.
  all.chat.trick(({ path }, response) => {
    if (!path.endsWith("/wait")) return false;
    const error = { code: "NOT_LINKED", message: "Gone" };
    setTimeout(() => json(response, 401, { error }), 700);
    return true;
  });
  const program = all.run();
  expect(await program.ended).toBe(1);
  expect(program.printed()).toContain('isn\'t linked to "Ada"');
  expect(program.printed()).not.toContain("Keep this window open");
});

it("ends an answer under way when it is ended itself", async () => {
  const all = await world();
  const program = await linked(all, "local");
  all.model.respond((_sent, response) => {
    response.writeHead(200, { "content-type": "text/event-stream" });
    response.write("data: {}\n\n");
  });
  all.chat.order(ask("d1", `local:${all.model.port}`, llama()));
  await until(() => all.chat.answer("d1").text, "the first piece");
  program.child.kill("SIGINT");
  expect(await program.ended).toBe(0);
  expect(all.chat.answer("d1").failure).toMatchObject({ code: "BROKEN_OFF" });
});

it("tells Power Chat when its window is closed", async () => {
  const all = await world();
  const program = await linked(all, "local");
  // Nothing can be written any more, as with a terminal that is gone.
  program.child.stdout.destroy();
  program.child.stderr.destroy();
  program.child.kill("SIGHUP");
  expect(await program.ended).toBe(0);
  expect(all.chat.waits.at(-1)?.leaving).toBe(true);
});

it("starts again, renews the sign-in, and says when the plan is used up", async () => {
  const all = await world();
  const { chat, ai } = all;
  const first = await linked(all, "chatgpt");
  first.child.kill("SIGINT");
  await first.ended;
  kept().change((whole) => {
    const { tokens } = whole.chatgpt as { tokens: Json };
    tokens.endsAt = Date.now() - 1;
  });

  const program = all.run();
  await program.sees("Ada can think now.");
  expect(kept().text()).toMatch(/rt-2/);
  const resets = Math.floor(Date.now() / 1000) + 3600;
  ai.respond((_sent, response) =>
    response.writeHead(200, { "content-type": "text/event-stream" }).end(
      events([
        helloEvents[0],
        {
          type: "response.failed",
          response: {
            error: {
              code: "subscription_sharing_usage_limit_exceeded",
              message: "ada@example.com is at the limit",
              resets_at: resets,
            },
          },
        },
      ]),
    ),
  );
  chat.order(ask("e1", "chatgpt", gpt()));
  await until(() => chat.answer("e1").isDone, "e1");
  const { status, failure, text } = chat.answer("e1");
  expect(status).toBe(429);
  expect(failure).toMatchObject({
    code: "PLAN_USED_UP",
    retryAt: new Date(resets * 1000).toISOString(),
  });
  expect(text).not.toContain("ada@example.com");

  // ChatGPT ends the sign-in: said here and there.
  ai.respond((_sent, response) => json(response, 401, {}));
  program.child.kill("SIGINT");
  await program.ended;
  kept().change((whole) => {
    const { tokens } = whole.chatgpt as { tokens: Json };
    tokens.refresh = "rt-old";
  });
  const third = all.run();
  await third.sees("Ada can think now.");
  chat.order(ask("e2", "chatgpt", gpt()));
  await until(() => chat.answer("e2").isDone, "e2");
  expect(chat.answer("e2").failure).toMatchObject({ code: "NOT_SIGNED_IN" });
  await third.sees("The sign-in to ChatGPT has ended.");
  expect(kept().text()).not.toMatch(/rt-/);
});

it("refuses a proof of another program or another sign-in", async () => {
  for (const [claims, words] of [
    [{ nonce: "another" }, "it belongs to another sign-in"],
    [{ aud: "oaiapp_other" }, "it is for another program"],
  ] as const) {
    rmSync(kept().at, { recursive: true, force: true });
    const own = await world();
    own.ai.lie(claims);
    const program = own.run("link", own.chat.base, CODE);
    await program.sees("Is this your bot?");
    program.type("y");
    await program.sees('Press "Allow"');
    own.chat.allow();
    await program.sees("Type a number");
    program.type("1");
    const page = await signIn(own, program);
    expect(page.status).toBe(400);
    expect(page.html).toContain(words);
    await program.sees(words);
    // Asked again, with nothing kept and the sign-in ended at OpenAI.
    expect(own.ai.revoked).toEqual(["rt-1"]);
    expect(kept().text()).not.toMatch(/at-1|rt-1/);
    program.child.kill("SIGKILL");
    await program.ended;
  }
});
