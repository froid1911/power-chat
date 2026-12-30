/**
 * Has pictures and videos made smaller by a worker of their own (worker.ts).
 * A video takes long, so pictures don't wait for one; but only one of each is
 * made at a time, and its worker goes afterwards, with all it held. If a
 * worker gives up, another one takes out only the place, which needs little.
 * uploads.ts loads this once someone picks a file that may be one.
 */
import { loadAgain } from "../load-part.js";
import { startFrom } from "../start-worker.js";
import type { ForPage, Job, Measured, Outcome, Said, Watch } from "./types.js";

const START_MS = 20_000;
/** Without a word for so long, it has got stuck. */
const SILENT_MS = 45_000;
const NOT_SMALLER = "Couldn't be made smaller";

type Answer = Outcome | ForPage;
type WorkerLike = Pick<Worker, "terminate"> & {
  postMessage: (message: { id: number; job: Job }) => void;
  onmessage: ((event: MessageEvent<Said>) => void) | null;
  onerror: ((event: unknown) => void) | null;
};
type Module = {
  workerUrl: string;
  work: (job: Job, watch: Watch) => Promise<Answer>;
};
type Options = Required<Watch>;

export class Stopped extends Error {}

export function createMaker(
  load: () => Promise<Module>,
  start: (url: string) => WorkerLike,
) {
  /** What is being made, by kind; the next one waits for it. */
  const lanes = new Map<string, Promise<unknown>>();
  /** What samples of a video said, for as long as someone holds the file. */
  const known = new WeakMap<File, Measured>();

  const startWorker = (url: string, signal: AbortSignal) =>
    new Promise<WorkerLike | null>((resolve) => {
      let worker: WorkerLike;
      try {
        worker = start(url);
      } catch {
        resolve(null);
        return;
      }
      const settle = (ready: boolean) => {
        clearTimeout(timer);
        signal.removeEventListener("abort", stop);
        if (!ready) worker.terminate();
        resolve(ready ? worker : null);
      };
      const stop = () => settle(false);
      const timer = setTimeout(stop, START_MS);
      signal.addEventListener("abort", stop);
      worker.onmessage = () => settle(true);
      worker.onerror = stop;
    });

  /** Null if the worker gave up. */
  const inWorker = (worker: WorkerLike, job: Job, options: Options) =>
    new Promise<Answer | null>((resolve) => {
      const settle = (outcome: Answer | null) => {
        clearTimeout(timer);
        options.signal.removeEventListener("abort", stop);
        worker.terminate();
        resolve(outcome);
      };
      const stop = () => settle(null);
      let timer = setTimeout(stop, SILENT_MS);
      options.signal.addEventListener("abort", stop);
      worker.onmessage = ({ data }) => {
        if (data === "ready") return;
        if ("outcome" in data) {
          settle(data.outcome);
          return;
        }
        clearTimeout(timer);
        timer = setTimeout(stop, SILENT_MS);
        options.onProgress(data.progress);
      };
      worker.onerror = stop;
      worker.postMessage({ id: 1, job });
    });

  const once = async (job: Job, options: Options): Promise<Outcome | null> => {
    const isStopped = () => options.signal.aborted;
    const { workerUrl, work } = await load();
    if (isStopped()) return null;
    const worker = await startWorker(workerUrl, options.signal);
    const answer = worker && (await inWorker(worker, job, options));
    if (isStopped()) return null;
    if (worker && answer?.as !== "page") return answer;
    // Where a worker doesn't start, or may not load all, the page does it.
    const measured = (answer as ForPage | null)?.measured ?? job.measured;
    const own = await work({ ...job, measured }, options).catch(() => null);
    return own?.as === "page" ? null : own;
  };

  const make = async (job: Job, options: Options): Promise<Outcome> => {
    const isStopped = () => {
      if (options.signal.aborted) throw new Stopped();
    };
    isStopped();
    try {
      const outcome =
        (await once({ ...job, measured: known.get(job.file) }, options)) ??
        // Too much for this device, most likely.
        (options.signal.aborted
          ? null
          : await once({ ...job, note: NOT_SMALLER }, options));
      isStopped();
      if (outcome && "measured" in outcome && outcome.measured)
        known.set(job.file, outcome.measured);
      return outcome ?? { as: "asks" };
    } catch (error) {
      isStopped();
      // This part of the app couldn't be loaded, so nothing took the place out.
      console.warn("[power-chat] Nothing could be made smaller:", error);
      return { as: "asks" };
    }
  };

  return (job: Job, options: Options): Promise<Outcome> => {
    const { type, name } = job.file;
    const isVideo =
      type.startsWith("video/") ||
      /\.(mp4|m4v|mov|webm|mkv|3gp|insv|lrv)$/i.test(name);
    const lane = isVideo ? "video" : "picture";
    const before = lanes.get(lane);
    if (before) options.onProgress({ part: 0, doing: "waits" });
    const turn = (before ?? Promise.resolve()).then(() => {
      // A picture says nothing by itself until it is ready.
      if (before && !options.signal.aborted) options.onProgress({ part: 0 });
      return make(job, options);
    });
    const ended = turn
      .catch(() => undefined)
      .then(() => {
        if (lanes.get(lane) === ended) lanes.delete(lane);
      });
    lanes.set(lane, ended);
    return turn;
  };
}

export const makeSmaller = createMaker(
  () => loadAgain(() => import("./worker.js")),
  (url) => startFrom(url, "power-chat-smaller", START_MS) as WorkerLike,
);
