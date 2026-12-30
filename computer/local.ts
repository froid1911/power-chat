/** Asking a model that runs on this computer. */
import { type IncomingMessage, request } from "node:http";
import { portOf } from "./address.js";
import { localBody } from "./bodies.js";
import { lookAt } from "./discovery.js";
import { asObject, type Json, parsed } from "./json.js";
import type { LocalKept } from "./store.js";
import {
  type Ai,
  Failure,
  type Model,
  MOST_ANSWER,
  type Offer,
  type Out,
} from "./types.js";

export const localId = (address: string): string => `local:${portOf(address)}`;

export function localModel({ address, title }: LocalKept): Ai {
  let models: Model[] = [];
  let isThere = false;
  /** With "/v1" or "/api/v1", as it was found last. */
  let foundAt = address;

  async function refresh(): Promise<void> {
    const found = await lookAt(address);
    isThere = found !== null;
    if (found) ({ models, address: foundAt } = found);
  }

  const notThere = () =>
    new Failure("UNREACHABLE", `${title} isn't running on the computer.`);

  return {
    offer(): Offer {
      const problem = !isThere
        ? notThere().message
        : models.length === 0
          ? `${title} has no model yet.`
          : "";
      return {
        id: localId(address),
        kind: "LOCAL",
        title,
        ready: problem === "",
        ...(problem ? { problem } : {}),
        models,
      };
    },

    refresh,

    async answer(body: Json, out: Out, signal: AbortSignal) {
      const isOurs = () => models.some(({ id }) => id === body.model);
      // It may be new, or it was off.
      if (!isThere || !isOurs()) await refresh();
      if (!isThere) throw notThere();
      if (!isOurs()) {
        throw new Failure(
          "REFUSED",
          `${title} on the computer doesn't have this model. Choose another one.`,
        );
      }
      const response = await send(foundAt, localBody(body), signal).catch(
        () => {
          throw notThere();
        },
      );
      const status = response.statusCode || 502;
      out.status(status);
      response.setEncoding("utf8");
      if (status !== 200) {
        out.text(await textOf(response, 8 * 1024).catch(() => ""));
        throw new Failure("REFUSED", `${title} couldn't answer (${status}).`);
      }
      try {
        const type = response.headers["content-type"] || "";
        if (/event-stream/i.test(type)) {
          for await (const piece of response) out.text(String(piece));
        } else {
          // One that doesn't write bit by bit: its answer as a single event.
          const whole = asObject(parsed(await textOf(response, MOST_ANSWER)));
          if (!whole) throw new Error("not an answer");
          out.text(`data: ${JSON.stringify(whole)}\n\ndata: [DONE]\n\n`);
        }
      } catch (error) {
        if (error instanceof Failure) throw error;
        throw new Failure(
          "BROKEN_OFF",
          `${title} stopped in the middle of the answer.`,
        );
      }
    },
  };
}

/**
 * Not with `fetch`: that gives up after five minutes without a word, and a
 * large model on a small computer can think for longer.
 */
const send = (address: string, body: Json, signal: AbortSignal) =>
  new Promise<IncomingMessage>((resolve, reject) => {
    const text = JSON.stringify(body);
    const asking = request(
      `${address}/chat/completions`,
      {
        method: "POST",
        agent: false,
        signal,
        headers: {
          "content-type": "application/json",
          "content-length": Buffer.byteLength(text),
          accept: "text/event-stream",
        },
      },
      resolve,
    );
    asking.on("error", reject);
    asking.end(text);
  });

async function textOf(response: IncomingMessage, most: number) {
  let text = "";
  for await (const piece of response) {
    text += String(piece);
    if (text.length > most) return text.slice(0, most);
  }
  return text;
}
