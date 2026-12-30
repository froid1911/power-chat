/**
 * Makes pictures and videos smaller, away from the page, and takes out where
 * they were taken. The same module is loaded twice, as file-worker.ts is: by
 * the page, which takes its address, and with that by the worker. The chat
 * uses what is in here only through `import("./worker.js")`, and nothing in
 * here may import from the chat; smaller.test.ts checks both.
 */
import { makePicture } from "./picture.js";
import { kindOf } from "./strip.js";
import type { ForPage, Job, Outcome, Progress, Said, Watch } from "./types.js";
import {
  helpWith,
  loweredTo,
  NOT_SMALLER,
  renamed,
  notHere,
  tooLarge,
} from "./words.js";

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

/**
 * What video.ts and this module shared would become a part of its own, or
 * take the bundler's helpers along. A worker in Firefox may not load those
 * (Connect's rules), so video.ts has no words of its own.
 */
async function video(job: Job, watch: Watch): Promise<Outcome | ForPage> {
  const { file, limit } = job;
  const { makeVideo } = await import("./video.js");
  const made = await makeVideo(job, watch);
  if (made.as === "asks" || made.as === "page") return made;
  const { sizes, about, measured } = made;
  const more = { sizes, about, measured };
  if (made.as === "no")
    return {
      as: "no",
      ...more,
      why: (made.failed ? notHere : tooLarge)(file.size, limit),
      help: helpWith(made, limit),
    };
  const { blob, isMp4 } = made;
  return {
    as: "ready",
    file: new File([blob], isMp4 ? renamed(file.name, "mp4") : file.name, {
      // As the browser named it, so it is shown as it was before.
      type: isMp4 ? blob.type : file.type || blob.type,
    }),
    ...more,
    note: job.note ?? (made.failed ? NOT_SMALLER : undefined),
    lowered: (made.lowered && loweredTo(made.lowered)) || undefined,
  };
}

export async function work(
  job: Job,
  watch: Watch = { onProgress: () => undefined },
): Promise<Outcome | ForPage> {
  const { file } = job;
  const head = new Uint8Array(await file.slice(0, 64).arrayBuffer());
  const kind = kindOf(head);
  // Four letters are all that tells an old film, and a text may have them, too.
  if (kind === "video" && !file.type.startsWith("audio/") && !isText(head)) {
    return video(job, watch);
  }
  if (kind === "heif-film") return { as: "asks" };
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
    const onProgress = (progress: Progress) =>
      scope.postMessage({ id, progress });
    work(job, { onProgress }).then(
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
