export type Medium = "microphone" | "camera";
export type Reading = {
  now: number;
  hidden: boolean;
  stopped: boolean;
  raw?: number;
  silentPipeline?: boolean;
  bytes?: number;
  idle?: boolean;
  frames?: number;
  fps?: number;
};

type Row = {
  type: string;
  active?: boolean;
  bytesSent?: number;
  frames?: number;
  framesPerSecond?: number;
};

/** Dynacast stops all encodings when nobody needs this picture. */
export function outgoing(
  kind: Medium,
  rows: Row[],
  encodings: { active?: boolean }[],
) {
  const layers = rows.filter((row) => row.type === "outbound-rtp");
  const paused = (list: { active?: boolean }[]) =>
    list.length > 0 && list.every((row) => row.active === false);
  const idle = kind === "camera" && (paused(encodings) || paused(layers));
  const sending = layers.flatMap((row) =>
    row.active === false || row.bytesSent === undefined ? [] : [row.bytesSent],
  );
  const video =
    kind === "camera"
      ? rows.find((row) => row.type === "media-source")
      : undefined;
  return {
    idle,
    bytes: sending.length
      ? sending.reduce((sum, bytes) => sum + bytes, 0)
      : undefined,
    frames: video?.frames,
    fps: video?.framesPerSecond,
  };
}

export type Watch = {
  bytes?: number;
  frames?: number;
  quiet?: number;
  heard?: boolean;
  broken?: number;
  stalled?: number;
  hidden?: boolean;
  lost?: number;
  missed?: boolean;
  returned?: number;
  step?: number;
  wait?: number;
  failed?: boolean;
};

type Action = "restart" | "publish" | "connect" | "warn" | "plain";
/** The device gives nothing: another connection wouldn't help. */
const DRY: readonly Action[] = ["restart", "warn"];
/** The device gives something, and it doesn't leave. */
const STUCK: readonly Action[] = ["publish", "connect", "warn"];

/** Unknown stats are common. Only a counter we saw stand still is evidence. */
export function check(
  previous: Watch,
  r: Reading,
): {
  watch: Watch;
  action?: Action;
  missed?: boolean;
} {
  const w = { ...previous };
  const { now, hidden, stopped, raw } = r;
  const still = !r.idle && r.bytes !== undefined && r.bytes === w.bytes;
  const frozen =
    r.frames !== undefined && w.frames !== undefined
      ? r.frames === w.frames
      : r.fps === 0;
  w.frames = r.frames;
  w.bytes = r.idle ? undefined : r.bytes;
  w.stalled = still || frozen ? (w.stalled ?? now) : undefined;
  w.broken = r.silentPipeline ? (w.broken ?? now) : undefined;
  if (raw !== undefined && raw > 0) w.heard = true;
  w.quiet = raw === 0 ? (w.quiet ?? now) : undefined;
  const lost = stopped || raw === 0 || frozen;
  w.hidden = hidden;
  if (hidden) {
    if (lost) w.lost ??= now;
    if (w.lost !== undefined && now - w.lost > 3000) w.missed = true;
    if (!lost) w.lost = undefined;
    w.broken = w.stalled = w.returned = undefined;
    return { watch: w };
  }
  const missed =
    previous.hidden &&
    (w.missed || (w.lost !== undefined && now - w.lost > 3000));
  w.missed = false;
  if (previous.hidden && lost) {
    w.returned = now;
  }
  w.lost = undefined;
  if (!lost) {
    w.returned = undefined;
  }
  const result = (action?: Action) => ({ watch: w, action, missed });
  if (w.returned !== undefined && now - w.returned < 1500) return result();
  const elapsed = (since?: number) =>
    since !== undefined && now - since >= 4000;
  if (!stopped && elapsed(w.broken) && !w.failed) {
    w.broken = undefined;
    return result("plain");
  }
  const quiet = elapsed(w.quiet);
  const fault =
    stopped || elapsed(w.stalled) || w.returned !== undefined || quiet;
  if (!fault) {
    if (
      !lost &&
      w.stalled === undefined &&
      (w.failed || now >= (w.wait ?? 0))
    ) {
      w.step = 0;
      w.failed = false;
    }
    return result();
  }
  if (now < (w.wait ?? 0) || w.failed) return result();
  // Suppression can produce absolute silence after speech in a quiet room.
  if (
    !stopped &&
    !elapsed(w.stalled) &&
    w.returned === undefined &&
    w.heard &&
    w.step
  )
    return result();
  const dry = stopped || quiet || w.returned !== undefined || frozen;
  const steps = dry ? DRY : STUCK;
  const action = steps[Math.min(w.step ?? 0, steps.length - 1)];
  w.step = (w.step ?? 0) + 1;
  w.wait = now + 4000;
  w.failed = action === "warn";
  if (action === "publish" || action === "connect") {
    w.bytes = w.frames = w.stalled = undefined;
  }
  return result(action);
}

export function callWarnings(call: {
  canTalk: boolean;
  micWarning: string | null;
  micProblem: string | null;
  cameraWarning: string | null;
  notice: string | null;
}) {
  const lines: { kind?: Medium; text: string }[] = [];
  const mic = call.micProblem ?? call.micWarning;
  if (call.canTalk && mic) lines.push({ kind: "microphone", text: mic });
  if (call.canTalk && call.cameraWarning)
    lines.push({ kind: "camera", text: call.cameraWarning });
  if (call.notice) lines.push({ text: call.notice });
  return lines;
}
