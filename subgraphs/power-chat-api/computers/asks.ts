/**
 * One question on its way through somebody's computer. The computer sends the
 * AI's answer in pieces; here they become an ordinary answer of a service
 * again, which is read while it is being written.
 */
import { randomUUID } from "node:crypto";
import { Failed } from "../bot-ai/failures.js";
import { asNumber, asObject, asText, type Json } from "../bot-ai/providers.js";
import type { FailReason } from "../bot-ai/types.js";

const MOST_BYTES = 8 * 1024 * 1024;
/** Pieces that came before the one that is due. */
const MOST_EARLY = 32;

const FAILURES: Record<string, FailReason> = {
  NOT_SIGNED_IN: "SIGNED_OUT",
  PLAN_USED_UP: "PLAN_USED_UP",
  UNREACHABLE: "UNREACHABLE",
  NO_SUCH_OFFER: "MODEL_GONE",
  REFUSED: "OTHER",
  BROKEN_OFF: "BROKEN_OFF",
};

export type Piece = {
  seq: number;
  status: number | null;
  text: string;
  done: boolean;
  failed: Failed | null;
};

/** Null: it isn't one. */
export function pieceIn(body: Json, now: number): Piece | null {
  const { seq } = body;
  if (!Number.isInteger(seq) || (seq as number) < 0) return null;
  const failure = asObject(body.failure);
  const retryAt = Date.parse(asText(failure?.retryAt));
  return {
    seq: seq as number,
    status: asNumber(body.status),
    text: asText(body.text),
    done: body.done === true,
    // Its own words aren't passed on: they could be anybody's.
    failed:
      failure &&
      new Failed(
        FAILURES[asText(failure.code)] ?? "OTHER",
        retryAt > now ? new Date(retryAt).toISOString() : null,
      ),
  };
}

export class Ask {
  readonly id = randomUUID();
  readonly bytes: number;
  readonly response: Promise<Response>;
  /** Handed to the computer, and perhaps once more. */
  handed = 0;
  /** Since when the computer doesn't speak of it any more. */
  missingSince: number | null = null;
  over = false;
  private status: number | null = null;
  private next = 0;
  private size = 0;
  private readonly early = new Map<number, Piece>();
  private writer: ReadableStreamDefaultController<Uint8Array> | null = null;
  private readonly answer: (response: Response) => void;
  private readonly refuse: (why: Error) => void;

  constructor(
    readonly offer: string,
    readonly body: string,
    /** When it was asked. */
    readonly at: number,
    /** Called once, whichever way it ends. */
    private readonly ended: (ask: Ask, byComputer: boolean) => void,
  ) {
    this.bytes = Buffer.byteLength(body);
    const { promise, resolve, reject } = Promise.withResolvers<Response>();
    promise.catch(() => undefined);
    this.response = promise;
    this.answer = resolve;
    this.refuse = reject;
  }

  /** Any piece says so, also one that came before the first. */
  get hasBegun(): boolean {
    return this.next > 0 || this.early.size > 0;
  }

  /** In their order, and each once. */
  take(piece: Piece): void {
    if (this.over || piece.seq < this.next) return;
    this.early.set(piece.seq, piece);
    for (;;) {
      const due = this.early.get(this.next);
      if (!due || this.over) break;
      this.early.delete(this.next);
      this.next += 1;
      this.write(due);
    }
    if (this.early.size > MOST_EARLY) this.fail(new Failed("BROKEN_OFF"));
  }

  private write({ status, text, done, failed }: Piece): void {
    this.status ??= status;
    // Where the AI service itself said no, that says more than "refused".
    const isSaid = failed?.reason === "OTHER" && (this.status ?? 0) >= 400;
    if (failed && !isSaid) return this.fail(failed, true);
    this.writer ??= this.begin(this.status ?? 200);
    const bytes = new TextEncoder().encode(text);
    this.size += bytes.length;
    if (this.size > MOST_BYTES) return this.fail(new Failed("TOO_LONG"));
    if (bytes.length > 0) this.writer.enqueue(bytes);
    if (!done && !failed) return;
    this.writer.close();
    this.end(true);
  }

  private begin(status: number) {
    let writer!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({
      start: (controller) => void (writer = controller),
      cancel: () => this.end(false),
    });
    // Others can't carry a text, or aren't an answer at all.
    const isUsable = status >= 200 && status <= 599 && Number.isInteger(status);
    const known = isUsable && ![204, 205, 304].includes(status) ? status : 502;
    const headers = { "content-type": "text/event-stream" };
    this.answer(new Response(body, { status: known, headers }));
    return writer;
  }

  /** `byComputer`: it knows already. */
  fail(why: Failed, byComputer = false): void {
    if (this.over) return;
    if (this.writer) this.writer.error(why);
    else this.refuse(why);
    this.end(byComputer);
  }

  private end(byComputer: boolean): void {
    if (this.over) return;
    this.over = true;
    this.early.clear();
    this.ended(this, byComputer);
  }
}
