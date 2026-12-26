/**
 * A chat with bots, and a stand-in for the program on somebody's computer. It
 * speaks to the real routes, and asks an AI that says what a test wants.
 */
import { createHash, randomBytes } from "node:crypto";
import { onTestFinished } from "vitest";
import { askBot } from "../bot-ai/ask.js";
import { stream } from "../bot-ai/stand-in.js";
import { standIn } from "../bots/stand-in.js";
import type { Order } from "./line.js";
import { computerRoutes } from "./routes.js";

type Call = {
  status: number;
  body: Record<string, unknown> & { error?: { code: string } };
};
export type AskOrder = Extract<Order, { kind: "ASK" }>;
/** What it sends for a question, or an answer of the AI service. */
type Thought = Response | object[];
export type Think = (order: AskOrder) => Thought | Promise<Thought>;

export const PLAN = {
  id: "chatgpt",
  kind: "CHATGPT",
  title: "ChatGPT Plus",
  ready: true,
  models: [
    {
      id: "gpt-7-sol",
      name: "GPT-7 Sol",
      contextTokens: 400_000,
      pictures: true,
      tools: true,
    },
  ],
};
export const OLLAMA = {
  id: "local:11434",
  kind: "LOCAL",
  title: "Ollama",
  ready: true,
  models: [
    { id: "qwen4:14b", tools: true },
    { id: "gemma4:2b", tools: false },
  ],
};

/** An answer of ChatGPT, as its Responses come. */
export const planSays = (text: string) =>
  stream([
    { type: "response.output_text.delta", delta: text },
    {
      type: "response.completed",
      response: {
        status: "completed",
        output: [{ type: "message", content: [{ type: "output_text", text }] }],
        usage: { input_tokens: 1200, output_tokens: 30 },
      },
    },
  ]);

export async function withComputers() {
  const chat = await standIn();
  const { bots, by } = chat;
  Object.assign(bots.computers.times, { hold: 60 });
  // The real way to an AI, up to where the request leaves.
  chat.world.think = (options) =>
    askBot({
      ...options,
      fetch: () =>
        Promise.reject(new Error("nobody but the computer is asked")),
    });

  const routes = computerRoutes(() => bots.computers);
  const call = async (
    path: string,
    body: unknown = {},
    who = "",
    signal?: AbortSignal,
  ): Promise<Call> => {
    const [group, name, orderId = ""] = path.split("/");
    const route = routes.find(
      (one) =>
        one.path ===
        [group, name, orderId && ":orderId"].filter(Boolean).join("/"),
    );
    if (!route) throw new Error(`no route ${path}`);
    const request = new Request(`http://switchboard/${path}`, {
      method: "POST",
      headers: { "x-power-chat-computer": who },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });
    const answer = await route.handler(request, {
      params: { orderId },
      signal,
    });
    return {
      status: answer.status,
      // Empty for one that hung up.
      body: (answer.body ? await answer.json() : {}) as Call["body"],
    };
  };

  /** The program up to its yes in the terminal. */
  const claim = async (code: string, more: object = {}) => {
    const secret = randomBytes(32).toString("base64url");
    const secretHash = createHash("sha256").update(secret).digest("hex");
    const about = { name: "nuc", system: "Linux", version: "1.0.0" };
    const claimed = await call("computers/claim", {
      code,
      secretHash,
      ...about,
      ...more,
    });
    const id = String(claimed.body.computerId);
    return { ...claimed, id, who: `${id}.${secret}` };
  };

  /** The program at work, until it is stopped or sent away. */
  const run = (who: string, offers: unknown[], think: Think) => {
    const off = new AbortController();
    const working = new Set<string>();
    const seen: Order[] = [];
    const stopped: string[] = [];
    let last: Call | null = null;
    const work = async (order: AskOrder) => {
      const send = async (piece: object) => {
        const { body } = await call(
          `computers/answers/${order.id}`,
          piece,
          who,
        );
        return body.stop !== true;
      };
      const thought = await think(order);
      const pieces =
        thought instanceof Response
          ? [
              { status: thought.status, text: await thought.text() },
              { done: true },
            ]
          : thought;
      for (const [seq, piece] of pieces.entries()) {
        if (off.signal.aborted || !(await send({ seq, ...piece }))) break;
      }
      working.delete(order.id);
    };
    const loop = async () => {
      while (!off.signal.aborted) {
        const said = await call(
          "computers/wait",
          { version: "1.0.0", offers, working: [...working] },
          who,
          off.signal,
        );
        last = said;
        if (said.status !== 200) return;
        for (const order of said.body.do as Order[]) {
          seen.push(order);
          if (order.kind === "STOP") stopped.push(order.id);
          else {
            working.add(order.id);
            void work(order);
          }
        }
      }
    };
    const done = loop();
    const stop = async () => {
      off.abort();
      await done;
    };
    onTestFinished(stop);
    return { who, seen, stopped, stop, done, last: () => last };
  };

  /** A computer of someone's, allowed, and the program running on it. */
  const linked = async (
    person: string,
    botId: string,
    think: Think = () => planSays("From my own plan."),
    offers: unknown[] = [PLAN, OLLAMA],
  ) => {
    const { code } = await bots.linkComputer(by(person), botId);
    const { id, who } = await claim(code);
    await call("computers/join", {}, who);
    await bots.computers.allow(by(person), id, true);
    const program = run(who, offers, think);
    await until(() => bots.computers.isOn(id));
    return { id, who, program };
  };

  /** A bot of Ann's that thinks on her computer, in #general. */
  const lentBot = async (
    offer: { id: string; models: Array<{ id: string }> } = PLAN,
    think?: Think,
    channels?: Parameters<typeof chat.make>[1],
  ) => {
    const botId = await chat.make({}, channels);
    const computer = await linked("ann", botId, think);
    await bots.setComputer(by("ann"), botId, computer.id, offer.id);
    await saved(botId, { model: offer.models[0].id });
    return { botId, ...computer };
  };

  /** Saves its settings as they are, but for these. */
  const saved = async (botId: string, change: object, person = "ann") => {
    const bot = await shown(botId, person);
    return bots.save(by(person), botId, { ...bot, ...change });
  };
  const shown = async (botId: string, person = "ann") => {
    const all = await bots.list(by(person));
    const bot = all.find(({ id }) => id === botId);
    if (!bot) throw new Error("no such bot");
    return bot;
  };
  const face = async (person = "cleo") => (await bots.faces(by(person)))[0];

  /** Time goes by without a sign of anybody's computer. */
  const silence = (ms: number) => {
    chat.pass(ms);
    bots.computers.tick();
  };
  const contents = () => chat.posts.map(({ content }) => content);
  return {
    ...chat,
    call,
    claim,
    run,
    linked,
    lentBot,
    saved,
    shown,
    face,
    silence,
    contents,
  };
}

export async function until(isSo: () => boolean): Promise<void> {
  for (let tries = 0; !isSo(); tries += 1) {
    if (tries > 1000) throw new Error("It never happened");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

/** The code or the words of a refusal; null when it went well. */
export const failure = (work: Promise<unknown>) =>
  work.then(
    () => null,
    (error: Error) => error.message,
  );
