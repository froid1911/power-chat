type Player = Pick<HTMLMediaElement, "pause" | "paused">;
let current: Player | undefined;

let request = 0;

/** A slow download mustn't take over from something chosen later. */
export function requestPlay() {
  const turn = ++request;
  return () => turn === request;
}

/** A late play event can arrive after a pause. */
export function playing(player: Player) {
  if (player.paused || current === player) return;
  ++request;
  current?.pause();
  current = player;
}

export function stopped(player: Player) {
  if (current === player && player.paused) current = undefined;
}

type Video = Pick<HTMLVideoElement, "pause" | "currentTime" | "muted">;

export function passVideo(from: Video, to: Video) {
  from.pause();
  to.muted = from.muted;
  to.currentTime = from.currentTime;
}

/** Let the browser collect the blob, counting bytes as they go by. */
export function videoBlob(
  response: Response,
  progress: (percent: number) => void,
) {
  const size = Number(response.headers.get("content-length"));
  if (!response.body || !(size > 0) || response.headers.has("content-encoding"))
    return response.blob();
  let bytes = 0;
  let last = -1;
  const counted = response.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        bytes += chunk.byteLength;
        const percent = Math.min(100, Math.floor((100 * bytes) / size));
        if (percent !== last) progress(percent);
        last = percent;
        controller.enqueue(chunk);
      },
    }),
  );
  return new Response(counted, { headers: response.headers }).blob();
}

export type InlineVideo = {
  key: string;
  player: { current: HTMLVideoElement | null };
  ready: () => void;
};
