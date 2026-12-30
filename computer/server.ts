/** Asking Power Chat. The program only ever calls it, never the other way. */
import { asObject, asText, type Json, parsed, readText } from "./json.js";
import type { Link } from "./store.js";

/** Power Chat said no. */
export class Refused extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** It couldn't be asked, or its answer makes no sense. Later it may. */
export class NoConnection extends Error {}

export type Asked = {
  link?: Link;
  signal?: AbortSignal;
  timeoutMs?: number;
  mostBytes?: number;
};

const SMALL = 1024 * 1024;

export async function askPowerChat(
  address: string,
  path: string,
  body: Json,
  asked: Asked = {},
): Promise<Json> {
  const { link, signal } = asked;
  const stop = new AbortController();
  const end = () => stop.abort();
  const timer = setTimeout(end, asked.timeoutMs || 15_000);
  if (signal) {
    if (signal.aborted) end();
    signal.addEventListener("abort", end);
  }
  try {
    const response = await fetch(`${address}/${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(link
          ? { "x-power-chat-computer": `${link.computerId}.${link.secret}` }
          : {}),
      },
      body: JSON.stringify(body),
      // Else the secret would travel on to wherever it points.
      redirect: "error",
      signal: stop.signal,
    });
    const text = await readText(response, asked.mostBytes || SMALL);
    const answer = asObject(parsed(text));
    if (response.ok && answer) return answer;
    const error = asObject(answer && answer.error);
    if (response.status >= 400 && response.status < 500 && error) {
      throw new Refused(
        response.status,
        asText(error.code),
        asText(error.message),
      );
    }
    throw new NoConnection(`It answered with ${response.status}.`);
  } catch (error) {
    if (error instanceof Refused || error instanceof NoConnection) throw error;
    throw new NoConnection("It can't be reached.");
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener("abort", end);
  }
}

/** Its owner is no administrator just now. They may become one again. */
export const isOwnerOut = (error: unknown): error is Refused =>
  error instanceof Refused && error.code === "OWNER_OUT";

export const isUnlinked = (error: unknown): boolean =>
  error instanceof Refused && error.code === "NOT_LINKED";
