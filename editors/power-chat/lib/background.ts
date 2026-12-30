/**
 * What is behind someone in their own camera's picture: blurred, or another
 * picture. All of it happens on this device, before anything is sent.
 */
import type {
  Track,
  TrackProcessor,
  VideoProcessorOptions,
} from "livekit-client";
import { lastingUrl } from "./app-version.js";
import { loadAgain } from "./load-part.js";

/** Kept as it is in the call settings. */
export type Background =
  | "none"
  | "blur-light"
  | "blur-strong"
  | `picture:${string}`;

export type BackgroundPicture = {
  id: string;
  name: string;
  /** Small, for choosing. */
  thumb: string;
  /** Someone added it on this device, and can remove it. */
  own: boolean;
};

/** Between the camera and LiveKit. Only "none" passes the camera through. */
export type BackgroundProcessor = TrackProcessor<
  Track.Kind.Video,
  VideoProcessorOptions
> & {
  /** Another background, without a break in the picture. */
  use: (background: Background) => Promise<void>;
  works: () => boolean;
};

export function backgroundsWork(): boolean {
  if (
    typeof MediaStreamTrackProcessor === "undefined" ||
    typeof MediaStreamTrackGenerator === "undefined" ||
    typeof VideoFrame === "undefined" ||
    typeof OffscreenCanvas === "undefined" ||
    typeof createImageBitmap === "undefined" ||
    typeof WebAssembly === "undefined"
  )
    return false;
  try {
    const gl = new OffscreenCanvas(1, 1).getContext("webgl2");
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
    return !!gl;
  } catch {
    return false;
  }
}

export function backgroundEntry(url: string) {
  const versioned = lastingUrl(url);
  const marker = "/browser/";
  const at = versioned?.lastIndexOf(marker) ?? -1;
  return versioned && at >= 0
    ? versioned.slice(0, at + marker.length) + "editors/power-chat/index.js"
    : null;
}

function library(): Promise<typeof import("../index.js")> {
  const url = backgroundEntry(import.meta.url);
  return url ? import(/* @vite-ignore */ url) : import("../index.js");
}
// The entry can fail, and what it loads can too: each is asked for again.
const video = async () => loadAgain((await loadAgain(library)).video);
const pictures = async () => loadAgain((await loadAgain(library)).pictures);
const picture = async (id: string) => (await pictures()).picture(id);

export async function loadBackgrounds(): Promise<void> {
  await Promise.all([video(), pictures()]);
}
export async function listPictures(): Promise<BackgroundPicture[]> {
  return (await pictures()).listPictures();
}
export async function addPicture(file: Blob): Promise<BackgroundPicture> {
  return (await pictures()).addPicture(file);
}
/** In words; what a browser says of itself, as when it has no room, isn't. */
export const whyNotAdded = (error: unknown): string =>
  error instanceof Error && error.name === "Error"
    ? error.message
    : "Couldn't add this picture.";
export async function removePicture(id: string): Promise<void> {
  return (await pictures()).removePicture(id);
}

/** How many pictures the camera gave so far, where the browser counts them. */
const givenBy = (track: MediaStreamTrack): number | undefined =>
  (track as MediaStreamTrack & { stats?: { deliveredFrames?: number } }).stats
    ?.deliveredFrames;

export function createBackground(
  first: Background,
  onBroken: () => void,
): BackgroundProcessor {
  let choice = first;
  let requested = first;
  let camera: import("./background-video.js").Camera | undefined;
  let input: MediaStreamTrack | undefined;
  let abort: AbortController | undefined;
  let pending = Promise.resolve();
  let active = false;
  let broken = false;
  function serial(run: () => Promise<void>) {
    const next = pending.then(run);
    pending = next.catch(() => {});
    return next;
  }

  async function stop() {
    active = false;
    input = undefined;
    abort?.abort();
    abort = undefined;
    processor.processedTrack?.stop();
    processor.processedTrack = undefined;
    const previous = camera;
    camera = undefined;
    await previous?.destroy();
  }

  async function select(background: Background) {
    if (input && background !== "none" && !camera) {
      const { Camera } = await video();
      const next = new Camera(picture);
      try {
        await next.open(input);
        await next.update({ background });
        camera = next;
      } catch (error) {
        await next.destroy();
        throw error;
      }
    } else if (camera) {
      await camera.update({ background });
    }
    choice = background;
  }

  async function start({ track }: VideoProcessorOptions) {
    await stop();
    input = track;
    try {
      await select(choice);
      const source = new MediaStreamTrackProcessor({
        track: track as MediaStreamVideoTrack,
        maxBufferSize: 1,
      });
      const output = new MediaStreamTrackGenerator({ kind: "video" });
      processor.processedTrack = output;
      abort = new AbortController();
      const { signal } = abort;
      let since: number | undefined;
      let frames = 0;
      let given: number | undefined;
      let busy = 0;
      let waits: number[] = [];
      // It may give again before a picture was seen here: a pause isn't slow.
      track.addEventListener("mute", () => (since = undefined), { signal });
      const stream = new TransformStream<VideoFrame, VideoFrame>({
        transform(frame, controller) {
          if (signal.aborted || (choice === "none" && requested !== "none")) {
            frame.close();
            return;
          }
          if (choice === "none") {
            controller.enqueue(frame);
            since = undefined;
            return;
          }
          const current = camera!;
          const began = performance.now();
          const waited = began - frame.timestamp / 1000;
          current.transform(frame, controller);
          const now = performance.now();
          if (track.muted || !track.enabled) {
            since = undefined;
            return;
          }
          if (since === undefined) {
            since = now;
            given = givenBy(track);
            frames = 0;
            busy = 0;
            waits = [];
            return;
          }
          frames++;
          busy += now - began;
          waits.push(waited);
          const elapsed = now - since;
          // Four more seconds each: with half as many masks, then with a
          // picture of half the size.
          if (elapsed < 4000) return;
          // Under 14 a second is too slow, unless the camera gives no more, as in
          // a dim room: then each picture is taken as it comes. On a busy device
          // most have waited. The two clocks differ, so the soonest one counts
          // as no wait.
          const soonest = Math.min(...waits);
          const late = waits.filter((wait) => wait - soonest > 8).length;
          // A camera's own pictures can come unevenly. All are taken then.
          const gives = givenBy(track);
          const gotAll =
            given !== undefined &&
            gives !== undefined &&
            gives - given < frames * 1.1;
          if (
            frames * 1000 < 14 * busy ||
            (frames * 1000 < 14 * elapsed && late * 2 > frames && !gotAll)
          ) {
            if (current.small)
              throw new Error("Camera processing is too slow.");
            if (current.reduced) current.small = true;
            current.reduced = true;
          }
          since = now;
          given = gives;
          frames = 0;
          busy = 0;
          waits = [];
        },
      });
      active = true;
      void source.readable
        .pipeThrough(stream, { signal })
        .pipeTo(output.writable, { signal })
        .then(
          () => {
            if (!signal.aborted) active = false;
          },
          () => {
            if (signal.aborted) return;
            active = false;
            abort?.abort();
            if (!broken) {
              broken = true;
              onBroken();
            }
          },
        );
    } catch (error) {
      await stop();
      throw error;
    }
  }
  const processor: BackgroundProcessor = {
    name: "power-chat-background",
    init: (opts) => serial(() => start(opts)),
    restart: (opts) => serial(() => start(opts)),
    destroy: () => serial(stop),
    works: () => active,
    use: (background) => {
      requested = background;
      return serial(() => select(background));
    },
  };
  return processor;
}
