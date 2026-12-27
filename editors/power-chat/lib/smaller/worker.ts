/**
 * Makes pictures and videos smaller, away from the page, and takes out where
 * they were taken. The same module is loaded twice, as file-worker.ts is: by
 * the page, which takes its address, and with that by the worker. The chat
 * uses what is in here only through `import("./worker.js")`, and nothing in
 * here may import from the chat; smaller.test.ts checks both.
 */
import { makePicture } from "./picture.js";
import { kindOf } from "./strip.js";
import type { Job, Outcome, Said } from "./types.js";

export const workerUrl = import.meta.url;

/** What the browser calls a picture or a video, though nothing here can read it. */
const isMedia = (type: string) =>
  /^(image|video)\/(?!svg|x-icon|vnd\.microsoft\.icon)/.test(type);
/** Raw pictures of cameras, and what else has a place: browsers name no type. */
const NAMES =
  /\.(heic|heif|avif|tiff?|dng|cr[23]|nef|arw|raf|orf|rw2|pef|srw|jxl|jp2|avi|wmv|mpe?g|m?ts|m2ts|flv|3gp|mkv|insv|insp)$/i;
/** TypeScript, too, ends in `.ts`, and browsers take it for a video. */
const isText = (head: Uint8Array) =>
  head.every((byte) => byte >= 32 || (byte >= 9 && byte <= 13));

export async function work(
  job: Job,
  onProgress: (part: number) => void = () => undefined,
): Promise<Outcome> {
  const { file } = job;
  const head = new Uint8Array(await file.slice(0, 64).arrayBuffer());
  const kind = kindOf(head);
  if (kind === "video" && !file.type.startsWith("audio/")) {
    const { makeVideo } = await import("./video.js");
    return makeVideo(job, onProgress);
  }
  if (kind && kind !== "video") return makePicture(job, kind);
  const unknown = isMedia(file.type) || NAMES.test(file.name);
  return { as: unknown && !isText(head) ? "asks" : "other" };
}

type Scope = {
  WorkerGlobalScope?: unknown;
  postMessage: (said: Said) => void;
  addEventListener: (
    type: "message",
    listener: (event: MessageEvent<{ id: number; job: Job }>) => void,
  ) => void;
};
const scope = globalThis as unknown as Scope;

if (scope.WorkerGlobalScope) {
  scope.addEventListener("message", ({ data: { id, job } }) => {
    work(job, (progress) => scope.postMessage({ id, progress })).then(
      (outcome) => scope.postMessage({ id, outcome }),
      (error: unknown) => {
        // As an error nobody caught: the page tries what needs less.
        setTimeout(() => {
          throw error;
        });
      },
    );
  });
  scope.postMessage("ready");
}
