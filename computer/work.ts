/** The questions under way, and their answers on the way back. */
import { asObject, asText, type Json } from "./json.js";
import { isUnlinked, Refused } from "./server.js";
import {
  type Ai,
  Failure,
  MOST_ANSWER,
  MOST_ORDERS,
  MOST_QUESTION,
  type Out,
} from "./types.js";
import { clock, howLong, type Say } from "./words.js";

const GATHER_MS = 500;
const GATHER_BYTES = 64 * 1024;
/** So long an answer is posted again if nobody takes it. */
const KEEP_TRYING_MS = 3 * 60_000;
const LONGEST_MS = 30 * 60_000;

export type Post = (
  path: string,
  body: Json,
  options: { signal?: AbortSignal; timeoutMs: number },
) => Promise<Json>;

export type Work = {
  take(order: unknown): void;
  /** The ids under way. */
  running(): string[];
  /** Ends all. `tell`: Power Chat hears of it. */
  stop(tell: boolean): Promise<void>;
};

type Given = {
  /** Gives the AI for an offer, if there is one. */
  aiFor(offer: string): Ai | null;
  post: Post;
  say: Say;
  /** Power Chat doesn't know this computer any more. */
  onUnlinked: () => void;
};

type Running = {
  stop: AbortController;
  mail: Mail;
  /** Its last piece may still be on the way. */
  hasEnded: boolean;
};

export function createWork(given: Given): Work {
  const under = new Map<string, Running>();
  /** Also those done: an order can come twice if an answer got lost. */
  const seen = new Set<string>();

  function remember(id: string): void {
    seen.add(id);
    if (seen.size > 1_000) {
      const [oldest] = seen;
      seen.delete(oldest);
    }
  }

  async function run(id: string, order: Json): Promise<void> {
    const began = Date.now();
    const stop = new AbortController();
    const mail = createMail(id, given, stop);
    const one: Running = { stop, mail, hasEnded: false };
    under.set(id, one);
    const asking = new AbortController();
    const stopAsking = () => asking.abort();
    stop.signal.addEventListener("abort", stopAsking);
    const late = setTimeout(stopAsking, LONGEST_MS);
    const ai = given.aiFor(asText(order.offer));
    let title = "An AI that isn't here";
    let failure: Failure | null = null;
    try {
      if (!ai) {
        throw new Failure(
          "NO_SUCH_OFFER",
          "This AI isn't on the computer any more. Choose another one.",
        );
      }
      ({ title } = ai.offer());
      // Power Chat gives the place of a stopped or ended one away at once.
      const busy = [...under.values()].filter(
        ({ stop, hasEnded }) => !stop.signal.aborted && !hasEnded,
      );
      if (busy.length > MOST_ORDERS) {
        throw new Failure(
          "REFUSED",
          "The computer already works on several questions. Try again in a moment.",
        );
      }
      const body = asObject(order.body);
      if (!body || Buffer.byteLength(JSON.stringify(body)) > MOST_QUESTION) {
        throw new Failure("REFUSED", "The question is too long.");
      }
      await ai.answer(body, mail, asking.signal);
    } catch (error) {
      failure =
        error instanceof Failure
          ? error
          : new Failure("BROKEN_OFF", "The answer broke off. Try again.");
    }
    one.hasEnded = true;
    clearTimeout(late);
    if (asking.signal.aborted) {
      failure = new Failure("BROKEN_OFF", "The AI took too long. Try again.");
    }
    if (!stop.signal.aborted) await mail.end(failure);
    under.delete(id);
    // Never what was asked or answered.
    const end = stop.signal.aborted
      ? "stopped"
      : failure
        ? `no answer: ${failure.message}`
        : howLong(Date.now() - began);
    given.say(`${clock(new Date())}  ${title}  ${end}`);
  }

  return {
    take(given) {
      const order = asObject(given) || {};
      const id = asText(order.id);
      // It becomes a part of an address.
      if (!/^[\w-]{1,100}$/.test(id)) return;
      if (order.kind === "STOP") {
        remember(id);
        const one = under.get(id);
        if (one) one.stop.abort();
      }
      if (order.kind !== "ASK" || seen.has(id)) return;
      remember(id);
      run(id, order).catch(() => under.delete(id));
    },
    running: () => [...under.keys()],
    async stop(tell) {
      const all = [...under.values()];
      const told = tell ? all.map(({ mail }) => mail.breakOff()) : [];
      for (const { stop } of all) stop.abort();
      await Promise.all(told);
    },
  };
}

type Mail = Out & {
  /** Sends the rest. */
  end(failure: Failure | null): Promise<void>;
  /** The program ends: says so, once. */
  breakOff(): Promise<void>;
};

const failureIn = ({ code, message, retryAt }: Failure): Json => ({
  code,
  message,
  ...(retryAt ? { retryAt } : {}),
});

/** Sends one answer, in pieces, each until it has arrived. */
function createMail(
  id: string,
  { post, onUnlinked }: Given,
  stop: AbortController,
): Mail {
  const path = `computers/answers/${id}`;
  const { signal } = stop;
  let status: number | null = null;
  let rest = Buffer.alloc(0);
  let size = 0;
  let seq = 0;
  let isSending = false;
  let isEnded = false;
  let why: Failure | null = null;
  let sending: Promise<void> | null = null;
  let hurry: () => void = () => undefined;

  /** Waits a little for more, but not longer than needed. */
  const gather = () =>
    new Promise<void>((resolve) => {
      const go = () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", go);
        resolve();
      };
      const timer = setTimeout(go, GATHER_MS);
      hurry = go;
      signal.addEventListener("abort", go);
      if (isEnded || rest.length >= GATHER_BYTES) go();
    });

  /** Not cut through a letter. */
  function nextPiece(): string {
    let end = Math.min(rest.length, GATHER_BYTES);
    while (end < rest.length && (rest[end] & 0xc0) === 0x80) end -= 1;
    const piece = rest.subarray(0, end).toString("utf8");
    rest = rest.subarray(end);
    return piece;
  }

  async function sendAll(): Promise<void> {
    for (;;) {
      await gather();
      if (signal.aborted) return;
      const text = nextPiece();
      const isLast = isEnded && rest.length === 0;
      if (text !== "" || isLast || seq === 0) {
        await send({
          seq,
          ...(seq === 0 && status !== null ? { status } : {}),
          ...(text !== "" ? { text } : {}),
          ...(isLast ? { done: true } : {}),
          ...(isLast && why ? { failure: failureIn(why) } : {}),
        });
        seq += 1;
      }
      if (isLast) return;
      if (rest.length === 0 && !isEnded) {
        // The next word starts it again.
        sending = null;
        return;
      }
    }
  }

  async function send(body: Json): Promise<void> {
    const began = Date.now();
    isSending = true;
    for (let wait = 1_000; !signal.aborted; wait = Math.min(wait * 2, 30_000)) {
      try {
        const answer = await post(path, body, { signal, timeoutMs: 15_000 });
        if (answer.stop === true) stop.abort();
        break;
      } catch (error) {
        if (isUnlinked(error)) onUnlinked();
        // Power Chat was started again and doesn't know the question.
        const isOver = error instanceof Refused && error.status !== 429;
        if (isOver || Date.now() - began > KEEP_TRYING_MS) {
          stop.abort();
          break;
        }
        await new Promise<void>((resolve) => {
          const go = () => {
            clearTimeout(timer);
            signal.removeEventListener("abort", go);
            resolve();
          };
          const timer = setTimeout(go, wait);
          signal.addEventListener("abort", go);
          if (signal.aborted) go();
        });
      }
    }
    isSending = false;
  }

  const start = () => {
    if (!sending) sending = sendAll();
    return sending;
  };

  return {
    status(given) {
      status = given;
    },
    text(text) {
      if (text === "" || signal.aborted) return;
      const more = Buffer.from(text);
      size += more.length;
      if (size > MOST_ANSWER) {
        throw new Failure("BROKEN_OFF", "The answer is too long.");
      }
      rest = Buffer.concat([rest, more]);
      if (rest.length >= GATHER_BYTES) hurry();
      start().catch(() => stop.abort());
    },
    async end(failure) {
      why = failure;
      isEnded = true;
      hurry();
      await start();
    },
    async breakOff() {
      if (isEnded) return;
      await post(
        path,
        {
          seq: isSending ? seq + 1 : seq,
          done: true,
          failure: {
            code: "BROKEN_OFF",
            message: "The program on the computer was ended.",
          },
        },
        { timeoutMs: 700 },
      ).catch(() => undefined);
    },
  };
}
