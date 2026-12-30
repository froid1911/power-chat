/** ChatGPT's sign-in and its answers, against a stand-in for OpenAI. */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chatGpt } from "./chatgpt.js";
import { type ChatGptLogin, chatGptLogin } from "./chatgpt-login.js";
import type { Json } from "./json.js";
import { events, helloEvents, json, openAi } from "./stand-in.js";
import { openStore } from "./store.js";
import type { Failure } from "./types.js";

let folder = "";
let close: () => Promise<void> = () => Promise.resolve();

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "power-chat-chatgpt-"));
});
afterEach(async () => {
  vi.unstubAllGlobals();
  await close();
  rmSync(folder, { recursive: true, force: true });
});

async function signedOut() {
  const ai = await openAi();
  ({ close } = ai);
  const real = globalThis.fetch;
  vi.stubGlobal("fetch", (input: string | URL, init?: RequestInit) => {
    const url = new URL(input);
    return /\.openai\.com$/.test(url.hostname)
      ? real(`${ai.address}${url.pathname}`, init)
      : real(url, init);
  });
  vi.spyOn(process.stdout, "write").mockReturnValue(true);
  const store = openStore(folder);
  let change: Record<string, string> = {};
  let page = { status: 0, html: "" };
  let address = "";
  const login = chatGptLogin(
    store,
    () => undefined,
    (url) => {
      address = url;
      ai.browse(url, change).then(
        (shown) => {
          page = shown;
        },
        () => undefined,
      );
    },
  );
  return {
    ai,
    store,
    login,
    address: () => new URL(address).searchParams,
    page: () => page,
    change: (next: Record<string, string>) => {
      change = next;
    },
  };
}

async function signedIn() {
  const all = await signedOut();
  await all.login.signIn({ another: false });
  const one = chatGpt(all.login);
  await one.refresh();
  const ask = async (body: Json = { model: "m", input: "Hi" }) => {
    let status = 0;
    let text = "";
    let failure: Failure | null = null;
    const out = {
      status: (given: number) => {
        status = given;
      },
      text: (given: string) => {
        text += given;
      },
    };
    await one
      .answer(body, out, new AbortController().signal)
      .catch((error: Failure) => {
        failure = error;
      });
    return { status, text, failure: failure as Failure | null };
  };
  const asked = () =>
    all.ai.seen
      .filter(({ path }) => path === "/v1/responses")
      .map(({ body, headers }) => ({ body, token: headers.authorization }));
  return { ...all, one, ask, asked };
}

const refusal = (code: string, more: Json = {}) => ({
  error: { code, message: "ada@example.com", ...more },
});

describe("the sign-in", () => {
  it("asks as OpenAI wants, without the e-mail address or a token", async () => {
    const { login, address, page, store } = await signedOut();
    await login.signIn({ another: false });
    const fields: unknown = Object.fromEntries(address());
    expect(fields).toMatchObject({
      response_type: "code",
      client_id: "dynamic_agent_client",
      agent_name_hint: "Power Chat",
      scope:
        "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct",
      resource: "https://api.openai.com/v1",
      code_challenge_method: "S256",
    });
    for (const [name, looks] of [
      ["ext_agent_host_id", /^urn:uuid:[0-9a-f-]{36}$/],
      ["redirect_uri", /^http:\/\/127\.0\.0\.1:\d+\/auth\/callback$/],
      ["state", /^[\w-]{43}$/],
      ["nonce", /^[\w-]{43}$/],
      ["code_challenge", /^[\w-]{43}$/],
    ] as const) {
      expect(address().get(name)).toMatch(looks);
    }
    // And nothing else: a hint would be the address or a token.
    expect([...address().keys()]).toHaveLength(11);
    await expect.poll(() => page().status).toBe(200);
    expect(login.state()).toBe("YES");
    const { hostId } = store.kept.chatgpt;

    // Again: with the name that ChatGPT gave this program.
    await login.signIn({ another: false });
    expect(address().get("client_id")).toBe("oaiapp_1");
    expect(address().get("ext_agent_host_id")).toBe(hostId);
    expect(address().has("agent_name_hint")).toBe(false);
    expect(readFileSync(join(folder, "computer.json"), "utf8")).not.toContain(
      "ada@example.com",
    );
  });

  it("changes nothing when it goes wrong", async () => {
    const { login, ai, store, change } = await signedOut();
    const fails = async (words: string) =>
      expect(login.signIn({ another: false })).rejects.toThrow(words);
    change({ error: "access_denied", code: "" });
    await fails("You didn't allow it");
    change({ code: "code-2" });
    await fails("invalid_grant");
    change({ client_id: "" });
    await fails("didn't finish");
    change({ iss: "https://evil.example" });
    await fails("wasn't from ChatGPT");
    expect(ai.revoked).toEqual([]);
    expect(login.state()).toBe("NO");

    change({});
    await login.signIn({ another: false });
    const { tokens } = store.kept.chatgpt;
    change({ client_id: "oaiapp_2" });
    await fails("another sign-in");
    change({});
    ai.lie({ sub: "user-2" });
    await fails("another ChatGPT account");
    expect(ai.revoked).toEqual(["rt-2"]);
    expect(store.kept.chatgpt.tokens).toEqual(tokens);
  });

  it("keeps the one before when the new one can't be saved", async () => {
    const { login, ai, store } = await signedOut();
    await login.signIn({ another: false });
    const before = structuredClone(store.kept.chatgpt);
    vi.spyOn(store, "save").mockImplementation(() => {
      throw new Error("ENOSPC");
    });
    await expect(login.signIn({ another: false })).rejects.toThrow(
      "couldn't be saved on this computer",
    );
    expect(store.kept.chatgpt).toEqual(before);
    expect(ai.revoked).toEqual(["rt-2"]);
  });

  it("notices when the plan may not be used, and asks again", async () => {
    const { login, ai, address } = await signedOut();
    ai.grant("openid email");
    await login.signIn({ another: false });
    expect(login.state()).toBe("NO_PLAN");
    await expect(login.accessToken()).rejects.toMatchObject({
      code: "NOT_SIGNED_IN",
    });
    await login.signIn({ another: false });
    expect(address().get("prompt")).toBe("consent");
  });

  it("is renewed once for two who need it", async () => {
    const { login, store } = await signedIn();
    const { tokens } = store.kept.chatgpt;
    if (tokens) tokens.endsAt = Date.now() + 60_000;
    expect(
      await Promise.all([login.accessToken(), login.accessToken()]),
    ).toEqual(["at-2", "at-2"]);
    expect(await login.renewed("at-1")).toBe("at-2");
  });
});

it("says when ChatGPT has answered, but has no model", async () => {
  const one = chatGpt({
    state: () => "YES",
    plan: () => "plus",
    models: () => Promise.resolve([]),
  } as unknown as ChatGptLogin);
  expect(one.offer().problem).toBe("ChatGPT hasn't answered yet.");
  await one.refresh();
  expect(one.offer()).toMatchObject({
    ready: false,
    problem: "ChatGPT has no model to choose right now.",
  });
});

describe("a question", () => {
  it("is asked again without what ChatGPT doesn't take", async () => {
    const { ai, ask, asked } = await signedIn();
    const list = [
      [
        400,
        refusal("subscription_sharing_unsupported_capability", {
          param: "reasoning.effort",
        }),
      ],
      [503, refusal("subscription_sharing_usage_unavailable")],
      [401, {}],
    ] as const;
    let turn = 0;
    ai.respond((_sent, response) => {
      const next = turn < list.length ? list[turn] : null;
      turn += 1;
      if (next) return json(response, next[0], next[1]);
      return response
        .writeHead(200, { "content-type": "text/event-stream" })
        .end(events(helloEvents));
    });
    const body = { model: "m", input: "Hi", reasoning: { effort: "low" } };
    expect(await ask(body)).toEqual({
      status: 200,
      text: events(helloEvents),
      failure: null,
    });
    expect(asked().map((one) => "reasoning" in one.body)).toEqual([
      true,
      false,
      false,
      false,
    ]);
    expect(asked()[3].token).toBe("Bearer at-2");
    // Known from now on.
    await ask(body);
    expect("reasoning" in asked()[4].body).toBe(false);
  });

  it("isn't asked again and again without end", async () => {
    const { ai, ask, asked } = await signedIn();
    for (const [status, body, code] of [
      [
        400,
        refusal("subscription_sharing_unsupported_capability", {
          param: "input[0]",
        }),
        "REFUSED",
      ],
      [401, {}, "NOT_SIGNED_IN"],
      [403, { detail: "Not here" }, "REFUSED"],
      [404, refusal("model_not_found"), "REFUSED"],
      [500, "<html>", "UNREACHABLE"],
    ] as const) {
      ai.respond((_sent, response) => json(response, status, body));
      const before = asked().length;
      const got = await ask();
      expect(got.failure).toMatchObject({ code });
      expect(got.status).toBe(status);
      expect(got.text).not.toContain("ada@example.com");
      expect(asked().length - before).toBe(status === 401 ? 2 : 1);
    }
  });

  it("leaves ChatGPT alone for a moment when the plan is used up", async () => {
    const { ai, ask, asked } = await signedIn();
    ai.respond((_sent, response) =>
      json(response, 429, refusal("subscription_sharing_usage_limit_exceeded")),
    );
    const { failure } = await ask();
    // OpenAI said no time, so none is made up.
    expect(failure).toMatchObject({ code: "PLAN_USED_UP", retryAt: null });
    expect((await ask()).failure).toMatchObject({ code: "PLAN_USED_UP" });
    expect(asked()).toHaveLength(1);
  });

  it("isn't answered by half an answer", async () => {
    const { ai, ask } = await signedIn();
    const half = events(helloEvents.slice(0, 2));
    ai.respond((_sent, response) => {
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.end(half);
    });
    expect(await ask()).toMatchObject({
      status: 200,
      text: half,
      failure: { code: "BROKEN_OFF" },
    });
  });

  it("is read right when its answer comes in crumbs", async () => {
    const { ai, ask } = await signedIn();
    const whole = events(helloEvents);
    const bytes = Buffer.from(whole.replaceAll("\n", "\r\n"));
    ai.respond((_sent, response) => {
      response.writeHead(200, { "content-type": "text/event-stream" });
      const next = (at: number) => {
        if (at >= bytes.length) {
          response.end();
          return;
        }
        response.write(bytes.subarray(at, at + 7));
        setImmediate(() => next(at + 7));
      };
      next(0);
    });
    expect(await ask()).toEqual({ status: 200, text: whole, failure: null });
  });
});
