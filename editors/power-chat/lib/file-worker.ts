/**
 * Reads files away from the page, so that a huge or a hostile one can't
 * freeze the chat. The same module is loaded twice, like mic-worklet.ts: by
 * the page, which takes its address, and with that by the worker.
 *
 * The rest of the chat may use what is in here, and behind it, only through
 * `import("./file-worker.js")`. A module that both sides import can end up in
 * one file with parts of the chat, which no worker is able to load.
 * file-reader.test.ts checks that.
 */
import {
  type Job,
  type Load,
  read,
  type TakeJob,
  take,
} from "./readers/read.js";

export {
  drawingIn,
  drawnBy,
  isTooMuch,
  MOST_SHAPES,
  usedBy,
} from "./readers/drawing.js";
export { ownPicture, safeLink } from "./readers/links.js";

export const workerUrl = import.meta.url;

/** What a job came to: an answer, or why there is none, and whether to try `again`. */
export type Outcome = { answer: unknown } | { why: string; again?: boolean };
export type Work = { id: number; job: Job | TakeJob };
export type Done = { id: number; outcome: Outcome } | "ready";

const COULD_NOT = "This file can't be shown.";

export async function work(job: Job | TakeJob, load?: Load): Promise<Outcome> {
  try {
    return { answer: await (job.as === "entry" ? take(job) : read(job, load)) };
  } catch (error) {
    if ((error as Error).name === "Unreadable")
      return { why: (error as Error).message };
    // Most likely a part of the reader didn't come through a bad line.
    console.error("[power-chat]", error);
    return { why: COULD_NOT, again: true };
  }
}

/** Does one job, and always says how it went: the page waits for that. */
export async function serve(
  { id, job }: Work,
  post: (done: Done) => void,
): Promise<void> {
  const outcome = await work(job);
  try {
    post({ id, outcome });
  } catch {
    // Something is in it that can't be sent.
    post({ id, outcome: { why: COULD_NOT } });
  }
}

type Scope = {
  WorkerGlobalScope?: unknown;
  postMessage: (done: Done) => void;
  addEventListener: (
    type: "message",
    listener: (event: MessageEvent<Work>) => void,
  ) => void;
};
const scope = globalThis as unknown as Scope;

if (scope.WorkerGlobalScope) {
  scope.addEventListener(
    "message",
    ({ data }) => void serve(data, (done) => scope.postMessage(done)),
  );
  scope.postMessage("ready");
}
