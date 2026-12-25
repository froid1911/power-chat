/**
 * Has files read by a worker (file-worker.ts), one after another. A file that
 * takes too long is given up, and with it the worker, which nothing else can
 * stop. Where no worker starts, the page reads the file itself.
 */
import type { Done, Outcome, Work } from "./file-worker.js";
import { loadPart } from "./load-part.js";
import type { Job, Other, Shown, TakeJob } from "./readers/read.js";

/** A good file takes much less; only what is made to be slow gets here. */
const MOST_MS = 15_000;
/** In a message others wait behind it, and nobody has asked for it. */
const MOST_MS_IN_MESSAGE = 6_000;
/** How long a worker waits for another file before it goes. */
const IDLE_MS = 30_000;
/** Connect's page may be slow to start it, on a bad line. */
const START_MS = 20_000;
/** Where none starts, it is tried again after a while: the line may be better. */
const AGAIN_MS = 60_000;

type WorkerLike = {
  postMessage: (work: Work) => void;
  terminate: () => void;
  onmessage: ((event: MessageEvent<Done>) => void) | null;
  onerror: ((event: unknown) => void) | null;
};
type Module = {
  workerUrl: string;
  work: (job: Work["job"]) => Promise<Outcome>;
};
type Waiting = {
  job: Work["job"];
  signal?: AbortSignal;
  /** Someone has just opened it. */
  first?: boolean;
  /** Its turn has come. */
  begins?: () => void;
  settle: (outcome: Outcome) => void;
  fail: (error: Error) => void;
};

export function createFileReader(
  load: () => Promise<Module>,
  start: (url: string) => WorkerLike,
) {
  const queue: Waiting[] = [];
  let busy = false;
  let worker: WorkerLike | null = null;
  let failedAt = -Infinity;
  let idle: ReturnType<typeof setTimeout> | undefined;
  let lastId = 0;
  /** Stops what the worker does, which is done again later. */
  let interrupt: (() => void) | null = null;

  const drop = () => {
    clearTimeout(idle);
    worker?.terminate();
    worker = null;
  };

  /** A worker that is ready, or null where there can't be one. */
  const startWorker = async (url: string): Promise<WorkerLike | null> => {
    let fresh: WorkerLike;
    try {
      fresh = start(url);
    } catch {
      return null;
    }
    const ready = await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), START_MS);
      const settle = (isReady: boolean) => {
        clearTimeout(timer);
        resolve(isReady);
      };
      fresh.onmessage = () => settle(true);
      fresh.onerror = () => settle(false);
    });
    if (ready) return fresh;
    fresh.terminate();
    return null;
  };

  /** What comes of it, or null if it was interrupted. */
  const inWorker = (
    own: WorkerLike,
    { job, first, signal }: Waiting,
  ): Promise<Outcome | null> =>
    new Promise((resolve) => {
      const id = ++lastId;
      const settle = (outcome: Outcome | null) => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", leave);
        interrupt = null;
        resolve(outcome);
      };
      // Nobody waits for it any more, but others may wait behind it.
      const leave = () => {
        drop();
        settle({ why: "This file was closed." });
      };
      signal?.addEventListener("abort", leave);
      if (!first)
        interrupt = () => {
          drop();
          settle(null);
        };
      const timer = setTimeout(
        () => {
          drop();
          settle({
            why: first
              ? "This file takes too long to read. Download it instead."
              : "This file takes long to read. Open it large, or download it.",
          });
        },
        first ? MOST_MS : MOST_MS_IN_MESSAGE,
      );
      own.onmessage = ({ data }) => {
        if (data !== "ready" && data.id === id) settle(data.outcome);
      };
      // It ran out of memory, or something nobody thought of.
      own.onerror = () => {
        drop();
        settle({ why: "There is too much in this file to show it here." });
      };
      own.postMessage({ id, job });
    });

  const run = async (waiting: Waiting) => {
    const { job, settle, fail } = waiting;
    try {
      const { workerUrl, work } = await load();
      if (!worker && Date.now() - failedAt >= AGAIN_MS) {
        worker = await startWorker(workerUrl);
        if (!worker) failedAt = Date.now();
      }
      waiting.begins?.();
      const outcome = await (worker ? inWorker(worker, waiting) : work(job));
      if (outcome) settle(outcome);
      else queue.splice(1, 0, waiting);
    } catch (error) {
      // The reader itself couldn't be loaded.
      fail(error as Error);
    }
  };

  const next = async () => {
    if (busy) return;
    busy = true;
    clearTimeout(idle);
    for (;;) {
      const waiting = queue.shift();
      if (!waiting) break;
      // Nobody waits for it any more.
      if (waiting.signal?.aborted) continue;
      await run(waiting);
    }
    busy = false;
    idle = setTimeout(drop, IDLE_MS);
  };

  return {
    /**
     * `first` goes before all that waits, and before what is being read for a
     * message: a file made to be slow shouldn't hold up the one just opened.
     */
    ask: (
      job: Work["job"],
      {
        signal,
        first,
        begins,
      }: Partial<Pick<Waiting, "signal" | "first" | "begins">> = {},
    ): Promise<Outcome> =>
      new Promise((settle, fail) => {
        const waiting = { job, signal, first, begins, settle, fail };
        if (first) {
          queue.unshift(waiting);
          interrupt?.();
        } else queue.push(waiting);
        void next();
      }),
  };
}

/**
 * A package's files come from another address, which only a worker of our own
 * may import. Connect's rules name that address for scripts, not for workers,
 * and Safari and Firefox count what a worker imports at its start as one.
 */
function startFrom(url: string): Worker {
  const code = `import(${JSON.stringify(url)}).catch((e) => setTimeout(() => { throw e; }));`;
  const start = URL.createObjectURL(
    new Blob([code], { type: "text/javascript" }),
  );
  const worker = new Worker(start, {
    type: "module",
    name: "power-chat-files",
  });
  // It has read the address by the time it says that it is ready.
  setTimeout(() => URL.revokeObjectURL(start), START_MS);
  return worker;
}

const reader = createFileReader(
  () => loadPart(() => import("./file-worker.js")),
  startFrom as unknown as (url: string) => WorkerLike,
);

/** Why a file isn't shown, where another try would come to the same. */
export class Hopeless extends Error {}

type Options = Parameters<(typeof reader)["ask"]>[1];

async function answerTo<T>(job: Work["job"], options?: Options): Promise<T> {
  const outcome = await reader.ask(job, options);
  if ("why" in outcome)
    throw new (outcome.again ? Error : Hopeless)(outcome.why);
  return outcome.answer as T;
}

/**
 * What is in a file, ready to draw. Fails with a sentence for whoever opened
 * it, as `Hopeless` where they need not try again.
 */
export const readFile = (job: Job, options?: Options): Promise<Shown | Other> =>
  answerTo(job, options);

/** A file out of an archive. */
export const takeFile = (job: Omit<TakeJob, "as">): Promise<Blob> =>
  answerTo({ ...job, as: "entry" }, { first: true });
