/** The parts that need no running program. */
import { generateKeyPairSync } from "node:crypto";
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { modelAddress, powerChatAddress } from "./address.js";
import { chatGptBody, localBody, partNamed } from "./bodies.js";
import type { ChatGptLogin } from "./chatgpt-login.js";
import { chooseAi } from "./choose.js";
import {
  findModels,
  portsInLsof,
  portsInNetstat,
  portsInProc,
} from "./discovery.js";
import { checkIdToken } from "./id-token.js";
import type { Json } from "./json.js";
import { localModel } from "./local.js";
import { NoConnection, Refused } from "./server.js";
import {
  chatEvents,
  idToken,
  json,
  listen,
  publishedKeys,
  until,
} from "./stand-in.js";
import { beTheOnlyOne, isRunning, openStore, usualFolder } from "./store.js";
import { NobodyThere, openTerminal, type Terminal } from "./terminal.js";
import { type Ai, Failure } from "./types.js";
import { clean, howLong } from "./words.js";
import { createWork } from "./work.js";

let folder = "";
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "power-chat-parts-"));
});
afterEach(() => rmSync(folder, { recursive: true, force: true }));

describe("addresses", () => {
  it("is Power Chat's: https, or http on this computer", () => {
    expect(powerChatAddress("https://a.example/api/@x/y/")).toBe(
      "https://a.example/api/@x/y",
    );
    expect(powerChatAddress("http://localhost:4001/api")).toBe(
      "http://localhost:4001/api",
    );
    for (const bad of [
      "http://a.example",
      "http://localhost.a.example",
      "http://127.0.0.1.a.example",
      "https://me:secret@a.example",
      "https://a.example/?x=1",
      "ftp://a.example",
      "a.example",
      "",
    ]) {
      expect(powerChatAddress(bad)).toBeNull();
    }
  });

  it("is a model's: on this computer only", () => {
    for (const typed of ["8084", "localhost:8084", "http://127.0.0.1:8084/"]) {
      expect(modelAddress(typed)).toBe("http://127.0.0.1:8084");
    }
    expect(modelAddress("[::1]:8084/v1")).toBe("http://[::1]:8084/v1");
    for (const bad of [
      "192.168.1.5:8084",
      "0.0.0.0:8084",
      "a.example",
      "http://127.0.0.1@a.example",
      "https://127.0.0.1",
      "file:///etc/passwd",
      "",
    ]) {
      expect(modelAddress(bad)).toBeNull();
    }
  });
});

describe("what goes on to the AI", () => {
  it("keeps what a bot's question needs, for ChatGPT", () => {
    const inside = "data:image/png;base64,AAAA";
    expect(
      chatGptBody({
        model: "m",
        max_output_tokens: 5,
        temperature: 1,
        metadata: { a: "b" },
        prompt_cache_key: "k",
        reasoning: { effort: "low", other: 1 },
        tool_choice: "auto",
        tools: [{ type: "function", name: "look", strict: false }],
        input: [
          { type: "message", role: "system", content: "Be kind" },
          {
            role: "user",
            content: [{ type: "input_image", image_url: inside, x: 1 }],
          },
          { type: "reasoning", id: "rs_1", summary: [] },
          { type: "reasoning", id: "rs_2", encrypted_content: "sealed" },
          {
            type: "message",
            id: "msg_1",
            status: "completed",
            role: "assistant",
            content: [{ type: "output_text", text: "Hm", annotations: [] }],
          },
          {
            type: "function_call",
            id: "fc_1",
            call_id: "c1",
            name: "look",
            arguments: "{}",
          },
          { type: "function_call_output", call_id: "c1", output: "Seen" },
        ],
      }),
    ).toEqual({
      model: "m",
      prompt_cache_key: "k",
      reasoning: { effort: "low" },
      tool_choice: "auto",
      tools: [
        {
          type: "namespace",
          name: "power_chat",
          description: "The tools of this chat.",
          tools: [
            {
              type: "function",
              name: "look",
              parameters: { type: "object", properties: {} },
              strict: false,
            },
          ],
        },
      ],
      input: [
        { role: "developer", content: "Be kind" },
        { role: "user", content: [{ type: "input_image", image_url: inside }] },
        { type: "reasoning", id: "rs_2", encrypted_content: "sealed" },
        { role: "assistant", content: [{ type: "output_text", text: "Hm" }] },
        {
          type: "function_call",
          call_id: "c1",
          name: "look",
          arguments: "{}",
          namespace: "power_chat",
        },
        { type: "function_call_output", call_id: "c1", output: "Seen" },
      ],
      store: false,
      stream: true,
    });
  });

  it("keeps what a bot's question needs, for a model here", () => {
    expect(
      localBody({
        model: "m",
        stream: false,
        max_completion_tokens: 9,
        stream_options: { include_usage: true, x: 1 },
        provider: { order: ["a"] },
        tools: [
          { type: "function", function: { name: "look", parameters: {} } },
          { type: "mcp", server_url: "http://evil.example" },
        ],
        messages: [
          { role: "system", content: "Be kind" },
          {
            role: "user",
            content: [
              { type: "text", text: "See" },
              { type: "image_url", image_url: { url: "file:///etc/passwd" } },
              { type: "image_url", image_url: { url: "http://10.0.0.1/x" } },
            ],
          },
          {
            role: "assistant",
            content: null,
            tool_calls: [
              { id: "c1", function: { name: "look", arguments: "{}" } },
            ],
          },
          { role: "tool", tool_call_id: "c1", content: "Seen" },
        ],
      }),
    ).toEqual({
      model: "m",
      stream: true,
      max_tokens: 9,
      stream_options: { include_usage: true },
      tools: [{ type: "function", function: { name: "look", parameters: {} } }],
      messages: [
        { role: "system", content: "Be kind" },
        { role: "user", content: [{ type: "text", text: "See" }] },
        {
          role: "assistant",
          content: null,
          tool_calls: [
            {
              id: "c1",
              type: "function",
              function: { name: "look", arguments: "{}" },
            },
          ],
        },
        { role: "tool", tool_call_id: "c1", content: "Seen" },
      ],
    });
  });

  it("keeps a call beside its result, whatever name the model gave it", () => {
    for (const [name, sent, toChatGpt = sent] of [
      ["read file", "read_file"],
      // ChatGPT gets the name of the group beside it.
      ["power_chat/look", "power_chat_look", "look"],
      ["", "unknown"],
      ["x".repeat(200), "x".repeat(128)],
    ]) {
      const { messages } = localBody({
        messages: [
          { role: "assistant", tool_calls: [{ id: "c1", function: { name } }] },
          { role: "tool", tool_call_id: "c1", content: "There is no tool." },
        ],
      });
      expect(messages).toMatchObject([
        { tool_calls: [{ id: "c1", function: { name: sent } }] },
        { role: "tool", tool_call_id: "c1" },
      ]);
      const { input } = chatGptBody({
        input: [
          { type: "function_call", call_id: "c1", name, arguments: "{}" },
          { type: "function_call_output", call_id: "c1", output: "None." },
        ],
      });
      expect(input).toMatchObject([
        { type: "function_call", call_id: "c1", name: toChatGpt },
        { type: "function_call_output", call_id: "c1" },
      ]);
    }
  });

  it("knows which part ChatGPT means", () => {
    expect(partNamed("reasoning.effort")).toBe("reasoning");
    expect(partNamed("include[0]")).toBe("include");
    expect(partNamed("tool_choice")).toBe("tool_choice");
    expect(partNamed("tools[0].type")).toBeNull();
    expect(partNamed("input[1].content")).toBeNull();
    expect(partNamed("")).toBeNull();
  });
});

describe("the proof of who signed in", () => {
  const expected = {
    issuer: "https://auth.openai.com",
    clientId: "oaiapp_1",
    nonce: "n",
  };
  const good = { aud: "oaiapp_1", nonce: "n" };
  const check = (token: string) => checkIdToken(token, expected, publishedKeys);

  it("takes a good one", () => {
    expect(check(idToken(good))).toEqual({ subject: "user-1", plan: "plus" });
    expect(check(idToken({ ...good, aud: ["x", "oaiapp_1"] }))).toBeTruthy();
  });

  it("refuses any other", () => {
    const stranger = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const [head, , signature] = idToken(good).split(".");
    const forged = Buffer.from(JSON.stringify(good)).toString("base64url");
    for (const [token, why] of [
      [idToken({ ...good, nonce: "m" }), "another sign-in"],
      [idToken({ ...good, nonce: undefined }), "another sign-in"],
      [idToken({ ...good, aud: "other" }), "another program"],
      [idToken({ ...good, iss: "https://evil.example" }), "isn't from OpenAI"],
      [idToken({ ...good, exp: 1 }), "has ended"],
      [idToken({ ...good, sub: "" }), "names no account"],
      [idToken(good, stranger.privateKey), "OpenAI didn't sign it"],
      [
        idToken(good, undefined, { alg: "RS256", kid: "k2" }),
        "OpenAI didn't sign it",
      ],
      [idToken(good, undefined, { alg: "none" }), "in another way"],
      [`${head}.${forged}.${signature}`, "OpenAI didn't sign it"],
      [`${head}.${forged}.`, "isn't signed"],
      ["nonsense", "isn't signed"],
    ]) {
      expect(() => check(token)).toThrow(why);
    }
  });
});

describe("who listens on this computer", () => {
  it("is read on Linux", () => {
    const line = (local: string, state: string) =>
      `   0: ${local} 00000000:0000 ${state} 00000000:00000000 00:00000000`;
    expect(
      portsInProc(
        [
          "  sl  local_address rem_address   st tx_queue rx_queue",
          line("0100007F:1F94", "0A"),
          line("00000000:2CAA", "0A"),
          line("00000000000000000000000001000000:04D2", "0A"),
          // 127.0.0.1 on a socket for both kinds of address, as Java does it.
          line("0000000000000000FFFF00000100007F:270F", "0A"),
          line("0000000000000000FFFF00000F02000A:0050", "0A"),
          line("0100007F:1F90", "01"),
          line("0A00020F:0016", "0A"),
        ].join("\n"),
      ),
    ).toEqual([8084, 11434, 1234, 9999]);
  });

  it("is read on a Mac", () => {
    expect(
      portsInLsof("p1\nn127.0.0.1:1234\nn*:11434\nn10.0.0.4:22\nn[::1]:8080\n"),
    ).toEqual([1234, 11434, 8080]);
  });

  it("is read on Windows, in any language", () => {
    expect(
      portsInNetstat(
        [
          "  TCP    0.0.0.0:11434     0.0.0.0:0          ABHÖREN      4242",
          "  TCP    [::1]:1234        [::]:0             ABHÖREN      77",
          "  TCP    127.0.0.1:50000   127.0.0.1:50001    HERGESTELLT  9",
          "  TCP    10.0.0.4:445      0.0.0.0:0          ABHÖREN      4",
        ].join("\r\n"),
      ),
    ).toEqual([11434, 1234]);
  });
});

describe("a model server on this computer's IPv6 address", () => {
  /** Who answers, and with which models. */
  function answering(servers: Record<string, string[]>) {
    vi.stubGlobal("fetch", (address: string) => {
      const { origin, pathname } = new URL(address);
      return origin in servers && pathname === "/v1/models"
        ? Promise.resolve(
            Response.json({ data: servers[origin].map((id) => ({ id })) }),
          )
        : Promise.reject(new TypeError("nobody there"));
    });
  }
  /** Chooses by what is typed: the number of "Another model", or text. */
  async function choosing(chosen: string | null, ...typed: string[]) {
    const store = openStore(folder);
    if (chosen) store.kept.local = [{ address: chosen, title: "Mine" }];
    store.save();
    let printed = "";
    vi.spyOn(process.stdout, "write").mockImplementation((text) => {
      printed += String(text);
      return true;
    });
    const terminal: Terminal = {
      ask: () => {
        const next = typed.shift();
        if (next === undefined) return Promise.reject(new NobodyThere());
        const other = / (\d+) {2}Another model/.exec(printed);
        return Promise.resolve(next === "other" && other ? other[1] : next);
      },
      yes: () => Promise.resolve(false),
      close: () => undefined,
    };
    const login = { state: () => "NO" } as ChatGptLogin;
    const isChosen = await chooseAi(store, login, terminal, "Ada").catch(
      () => false,
    );
    return { isChosen, printed, local: openStore(folder).kept.local };
  }
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("is found if it listens only there", async () => {
    answering({ "http://[::1]:11434": ["llama3.3"] });
    expect(await findModels()).toMatchObject([
      { address: "http://[::1]:11434/v1", models: [{ id: "llama3.3" }] },
    ]);
  });

  it("stays chosen after it moved there", async () => {
    answering({ "http://[::1]:11434": ["llama3.3"] });
    const { isChosen, printed, local } = await choosing(
      "http://127.0.0.1:11434/v1",
      "",
    );
    expect(printed).toMatch(/llama3\.3 {2}\(chosen\)/);
    expect(isChosen).toBe(true);
    expect(local).toMatchObject([{ address: "http://[::1]:11434/v1" }]);
  });

  it("is there without a model, too", async () => {
    answering({ "http://[::1]:11434": [] });
    const { printed } = await choosing("http://127.0.0.1:11434/v1", "");
    expect(printed).toMatch(/no model yet {2}\(chosen\)/);
  });

  it("isn't changed for another one on the same port", async () => {
    answering({
      "http://127.0.0.1:11434": ["qwen4"],
      "http://[::1]:11434": ["llama3.3"],
    });
    const kept = "http://[::1]:11434/v1";
    const { printed, local } = await choosing(kept, "");
    expect(printed).toMatch(/llama3\.3 {2}\(chosen\)/);
    expect(local).toMatchObject([{ address: kept }]);
  });

  it("is found by its port, or as localhost", async () => {
    answering({ "http://[::1]:59001": ["llama3.3"] });
    for (const typed of ["59001", "localhost:59001/v1"]) {
      const { local } = await choosing(null, "other", typed);
      expect(local).toMatchObject([{ address: "http://[::1]:59001/v1" }]);
      rmSync(join(folder, "computer.json"));
    }
    answering({ "http://[::1]:59001": [] });
    const { printed } = await choosing(null, "other", "59001");
    expect(printed).toContain("is there, but it has no model yet.");
  });
});

it("asks a model where it was found, if that has changed", async () => {
  const server = await listen(({ path }, response) => {
    if (path === "/v1/models") json(response, 200, { data: [{ id: "m" }] });
    else if (path === "/v1/chat/completions") {
      response
        .writeHead(200, { "content-type": "text/event-stream" })
        .end(chatEvents);
    } else json(response, 404, {});
  });
  try {
    const kept = { address: `${server.address}/api/v1`, title: "Mine" };
    let text = "";
    const out = {
      status: () => undefined,
      text: (piece: string) => {
        text += piece;
      },
    };
    const { signal } = new AbortController();
    await localModel(kept).answer({ model: "m", messages: [] }, out, signal);
    expect(text).toBe(chatEvents);
  } finally {
    await server.close();
  }
});

it("says on a line of its own that nobody answers any more", async () => {
  const stdin = Object.assign(new PassThrough(), { isTTY: true });
  const real = Object.getOwnPropertyDescriptor(process, "stdin");
  let printed = "";
  const write = vi.spyOn(process.stdout, "write").mockImplementation((text) => {
    printed += String(text);
    return true;
  });
  Object.defineProperty(process, "stdin", { value: stdin, configurable: true });
  const terminal = openTerminal(() => undefined);
  try {
    const first = terminal.ask("Yours?");
    stdin.write("y\n");
    expect(await first).toBe("y");
    stdin.end();
    await new Promise((resolve) => setTimeout(resolve, 20));
    await expect(terminal.ask("Which?")).rejects.toThrow(NobodyThere);
  } finally {
    terminal.close();
    if (real) Object.defineProperty(process, "stdin", real);
    write.mockRestore();
  }
  expect(printed).toMatch(/Which\? \n$/);
});

it("keeps every line of a script, also when they come at once", async () => {
  const stdin = new PassThrough();
  const real = Object.getOwnPropertyDescriptor(process, "stdin");
  const write = vi.spyOn(process.stdout, "write").mockReturnValue(true);
  Object.defineProperty(process, "stdin", { value: stdin, configurable: true });
  const terminal = openTerminal(() => undefined);
  try {
    const first = terminal.ask("Yours?");
    stdin.end("y\n2\nn\n");
    expect(await first).toBe("y");
    expect(await terminal.ask("Which?")).toBe("2");
    expect(await terminal.ask("Again?")).toBe("n");
    await expect(terminal.ask("More?")).rejects.toThrow(NobodyThere);
  } finally {
    terminal.close();
    if (real) Object.defineProperty(process, "stdin", real);
    write.mockRestore();
  }
});

describe("what is kept", () => {
  it("lies where each system wants it", () => {
    expect(usualFolder("linux", {}, "/home/ada")).toBe(
      "/home/ada/.config/power-chat",
    );
    expect(usualFolder("linux", { XDG_CONFIG_HOME: "/c" }, "/home/ada")).toBe(
      "/c/power-chat",
    );
    expect(usualFolder("darwin", {}, "/Users/ada")).toBe(
      "/Users/ada/Library/Application Support/Power Chat",
    );
    expect(usualFolder("win32", { APPDATA: "/roaming" }, "/u")).toBe(
      "/roaming/Power Chat",
    );
  });

  it("doesn't trust a file that somebody changed", () => {
    writeFileSync(
      join(folder, "computer.json"),
      JSON.stringify({
        link: { address: "http://evil.example", computerId: "c", secret: "s" },
        local: [{ address: "http://evil.example/v1", title: "x" }],
      }),
    );
    const { kept } = openStore(folder);
    expect(kept.link).toBeNull();
    expect(kept.local).toEqual([]);
  });

  it("belongs to one program at a time", () => {
    const path = join(folder, "running");
    // The parent process is alive for sure.
    writeFileSync(path, `${process.ppid} x`);
    expect(isRunning(folder)).toBe(true);
    expect(beTheOnlyOne(folder, () => undefined)).toBeNull();
    // Without a beat for long: that number belongs to somebody else by now.
    utimesSync(path, new Date(0), new Date(0));
    const release = beTheOnlyOne(folder, () => undefined);
    expect(readFileSync(path, "utf8")).toMatch(new RegExp(`^${process.pid} `));
    if (release) release();
    expect(isRunning(folder)).toBe(false);
  });
});

it("prints nothing that could rewrite the terminal", () => {
  expect(clean("A\u001b]0;x\u0007d\u009b31ma\r\n\u202e\u200b!")).toBe(
    "A ]0;x d 31ma !",
  );
  expect(clean("x".repeat(99), 10)).toBe("xxxxxxxxx…");
  expect([howLong(20), howLong(4_400), howLong(125_000)]).toEqual([
    "1 s",
    "4 s",
    "2 min 5 s",
  ]);
});

describe("an answer on its way", () => {
  function work(answer: Ai["answer"], post: (body: Json) => Json) {
    const posted: Json[] = [];
    const said: string[] = [];
    let isUnlinked = false;
    const offer = {
      id: "a",
      kind: "LOCAL" as const,
      title: "Ollama",
      ready: true,
      models: [],
    };
    const made = createWork({
      aiFor: (id) =>
        id === "a"
          ? { offer: () => offer, refresh: () => Promise.resolve(), answer }
          : null,
      post: (_path, body) => {
        posted.push(body);
        return new Promise((resolve) => resolve(post(body)));
      },
      say: (line = "") => said.push(line),
      onUnlinked: () => {
        isUnlinked = true;
      },
    });
    const take = (id = "1") =>
      made.take({ kind: "ASK", id, offer: "a", body: { model: "m" } });
    const isOver = () => until(() => made.running().length === 0, "the end");
    return {
      ...made,
      give: made.take,
      take,
      isOver,
      posted,
      said,
      unlinked: () => isUnlinked,
    };
  }

  it("goes in pieces that aren't cut through a letter", async () => {
    const long = "ä€😀".repeat(20_000);
    const one = work(
      (_body, out) => {
        out.status(200);
        out.text("x");
        out.text(long);
        return Promise.resolve();
      },
      () => ({ stop: false }),
    );
    one.take();
    await one.isOver();
    expect(one.posted.map(({ seq }) => seq)).toEqual([0, 1, 2]);
    expect(one.posted.map(({ text }) => text).join("")).toBe(`x${long}`);
    expect(one.posted.map(({ done }) => done === true)).toEqual([
      false,
      false,
      true,
    ]);
    for (const { text } of one.posted) {
      expect(Buffer.byteLength(String(text))).toBeLessThanOrEqual(64 * 1024);
    }
  });

  it("ends when Power Chat says stop, or doesn't know it", async () => {
    for (const reply of [
      () => ({ stop: true }),
      () => {
        throw new Refused(404, "NOT_FOUND", "");
      },
      () => {
        throw new Refused(401, "NOT_LINKED", "");
      },
    ]) {
      const one = work(async (_body, out, signal) => {
        out.text("x");
        await new Promise((resolve) => {
          signal.addEventListener("abort", resolve);
        });
      }, reply);
      one.take();
      await one.isOver();
      expect(one.posted).toHaveLength(1);
      expect(one.said[0]).toMatch(/Ollama {2}stopped$/);
      expect(one.unlinked()).toBe(reply.toString().includes("401"));
    }
  });

  it("is posted again until it arrives, and too long a one is cut", async () => {
    let isThere = false;
    const one = work(
      (_body, out) => {
        out.text("x".repeat(9 * 1024 * 1024));
        return Promise.resolve();
      },
      () => {
        if (isThere) return {};
        isThere = true;
        throw new NoConnection();
      },
    );
    one.take();
    await one.isOver();
    expect(one.posted).toHaveLength(2);
    expect(one.posted[1]).toEqual(one.posted[0]);
    expect(one.posted[0]).toMatchObject({
      seq: 0,
      done: true,
      failure: { code: "BROKEN_OFF" },
    });
  });

  it("is over at once when it is stopped while a piece can't be posted", async () => {
    let stop: () => void = () => undefined;
    const one = work(
      () => Promise.resolve(),
      () => {
        stop();
        throw new NoConnection();
      },
    );
    stop = () => one.give({ kind: "STOP", id: "1" });
    one.take();
    // Far less than the pause before the next try.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(one.running()).toEqual([]);
    expect(one.posted).toHaveLength(1);
    expect(one.said[0]).toMatch(/Ollama {2}stopped$/);
  });

  it("isn't begun beside four others", async () => {
    let finish: () => void = () => undefined;
    const isOver = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const one = work(
      () => isOver,
      () => ({}),
    );
    for (const id of ["1", "2", "3", "4", "5"]) one.take(id);
    await until(() => one.posted.length === 1, "the refusal");
    expect(one.posted[0]).toMatchObject({ failure: { code: "REFUSED" } });
    finish();
    await one.isOver();
    expect(one.posted).toHaveLength(5);
  });

  it("is begun in the place of one that was stopped or has ended", async () => {
    const begun: string[] = [];
    let arrives: () => void = () => undefined;
    const one = work(
      async (body, _out, signal) => {
        begun.push(String(body.model));
        if (body.model === "quick") return;
        await new Promise((resolve) => {
          signal.addEventListener("abort", resolve);
        });
      },
      // Power Chat has the last piece, but its reply is still on the way.
      () =>
        new Promise<void>((resolve) => {
          arrives = resolve;
        }) as unknown as Json,
    );
    const ask = (id: string, model = "slow") =>
      one.give({ kind: "ASK", id, offer: "a", body: { model } });
    for (const id of ["1", "2", "3"]) ask(id);
    ask("4", "quick");
    await until(() => one.posted.length === 1, "the last piece");
    ask("5");
    one.give({ kind: "STOP", id: "1" });
    ask("6");
    expect(begun).toEqual(["slow", "slow", "slow", "quick", "slow", "slow"]);
    // Until the reply is there, Power Chat hears that it is at work on it.
    expect(one.running()).toContain("4");
    arrives();
    await one.stop(false);
    await one.isOver();
    expect(one.posted).toHaveLength(1);
  });

  it("says why there is none", async () => {
    const one = work(
      () => Promise.reject(new Failure("UNREACHABLE", "It is off.")),
      () => ({}),
    );
    one.take();
    await one.isOver();
    expect(one.said[0]).toMatch(/Ollama {2}no answer: It is off\.$/);
  });
});
