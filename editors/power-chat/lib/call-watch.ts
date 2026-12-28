export type Medium = "microphone" | "camera";
export type Reading = {
  now: number;
  hidden: boolean;
  /** It ended, or there is none. */
  stopped: boolean;
  /** The system gives it to somebody else for now. */
  held?: boolean;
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
  /** Since when each trouble lasts, while the page is in front. */
  quiet?: number;
  stalled?: number;
  broken?: number;
  held?: number;
  heard?: boolean;
  hidden?: boolean;
  /** Since when nothing came while the page was away. */
  lost?: number;
  missed?: boolean;
  returned?: number;
  step?: number;
  tries?: number;
  wait?: number;
  failed?: boolean;
};

type Action = "restart" | "publish" | "connect" | "warn" | "plain";
/** The device gives nothing: another connection wouldn't help. */
const DRY: readonly Action[] = ["restart", "warn"];
/** The device gives something, and it doesn't leave. */
const STUCK: readonly Action[] = ["publish", "connect", "warn"];
/** How often one that ended is started again: about a minute. */
const TRIES = 12;

/**
 * What to do about a microphone or a camera, from one look at it.
 *
 * - A phone holds a device back (`held`) while another app has it. It comes
 *   back by itself. Starting it again would only end what could come back.
 * - One that ended (`stopped`) doesn't come back: it is started again.
 * - Unknown stats are common. Only a counter that stands still is evidence.
 */
export function check(
  previous: Watch,
  r: Reading,
): {
  watch: Watch;
  action?: Action;
  missed?: boolean;
} {
  const w = { ...previous };
  const { now, hidden, stopped, held, raw } = r;
  const still = !r.idle && r.bytes !== undefined && r.bytes === w.bytes;
  const frozen =
    r.frames !== undefined && w.frames !== undefined
      ? r.frames === w.frames
      : r.fps === 0;
  w.frames = r.frames;
  w.bytes = r.idle ? undefined : r.bytes;
  if (raw !== undefined && raw > 0) w.heard = true;
  const lost = stopped || held || raw === 0 || frozen;
  w.hidden = hidden;
  if (hidden) {
    if (lost) w.lost ??= now;
    if (w.lost !== undefined && now - w.lost > 3000) w.missed = true;
    if (!lost) w.lost = undefined;
    w.quiet = w.broken = w.stalled = w.held = w.returned = undefined;
    return { watch: w };
  }
  w.stalled = still || frozen ? (w.stalled ?? now) : undefined;
  w.broken = r.silentPipeline ? (w.broken ?? now) : undefined;
  w.quiet = raw === 0 ? (w.quiet ?? now) : undefined;
  w.held = held ? (w.held ?? now) : undefined;
  const missed =
    previous.hidden &&
    (w.missed || (w.lost !== undefined && now - w.lost > 3000));
  w.missed = false;
  w.lost = undefined;
  if (previous.hidden) {
    // What failed while it was away may well work now.
    w.returned = lost ? now : undefined;
    w.step = w.tries = 0;
    w.wait = undefined;
    w.failed = false;
  }
  if (!lost) w.returned = undefined;
  const result = (action?: Action) => {
    if (action === "warn") w.failed = true;
    return { watch: w, action, missed };
  };
  const elapsed = (since?: number) =>
    since !== undefined && now - since >= 4000;
  if (!lost && w.stalled === undefined && now >= (w.wait ?? 0)) {
    w.step = w.tries = 0;
    w.failed = false;
  }
  if (stopped) {
    if (w.returned !== undefined && now - w.returned < 1500) return result();
    if (now < (w.wait ?? 0)) return result();
    w.tries = (w.tries ?? 0) + 1;
    if (w.tries > 1) w.failed = true;
    if (w.tries > TRIES) return result();
    w.wait = now + 5000;
    return result("restart");
  }
  if (held) {
    if (!elapsed(w.held) || w.failed || now < (w.wait ?? 0)) return result();
    // The page is in front again and the phone doesn't give it back.
    if (w.returned !== undefined && !w.step) {
      w.step = 1;
      w.wait = now + 4000;
      return result("restart");
    }
    return result("warn");
  }
  if (elapsed(w.broken) && !w.failed) {
    w.broken = undefined;
    return result("plain");
  }
  const quiet = elapsed(w.quiet);
  if (!elapsed(w.stalled) && !quiet) return result();
  if (now < (w.wait ?? 0) || w.failed) return result();
  // Suppression can produce absolute silence after speech in a quiet room.
  if (quiet && !elapsed(w.stalled) && w.heard && w.step) return result();
  const steps = quiet || frozen ? DRY : STUCK;
  const action = steps[Math.min(w.step ?? 0, steps.length - 1)];
  w.step = (w.step ?? 0) + 1;
  w.wait = now + 4000;
  if (action === "publish" || action === "connect") {
    w.bytes = w.frames = w.stalled = undefined;
  }
  return result(action);
}

/**
 * What a call tells the person in it. "Nobody can hear you" is only said while
 * their microphone is on: while it's off, that is what they hear of first, and
 * why it doesn't turn on once they tried.
 */
export function callWarnings(
  call: {
    phase: string;
    canTalk: boolean;
    micWarning: string | null;
    micProblem: string | null;
    micUsed: boolean;
    cameraWarning: string | null;
    camera: boolean;
    notice: string | null;
  },
  micOff: boolean,
) {
  // What it means for them comes first, by itself: then what to do.
  const line = (text: string, kind?: Medium, action?: string) => {
    const [, title, rest] = /^([^:]+): (.+)$/s.exec(text) ?? [];
    return {
      kind,
      action,
      hint: false,
      title: title ?? null,
      text: title ? rest[0].toUpperCase() + rest.slice(1) : text,
    };
  };
  const lines: ReturnType<typeof line>[] = [];
  const mic = call.micProblem ?? call.micWarning;
  if (call.canTalk && mic) {
    lines.push(line(mic, "microphone", micOff ? "Unmute" : "Try again"));
  } else if (
    call.canTalk &&
    micOff &&
    !call.micUsed &&
    call.phase === "connected"
  ) {
    lines.push({
      kind: "microphone",
      action: "Unmute",
      hint: true,
      title: "Your microphone is off",
      text: "Unmute when you want to talk.",
    });
  }
  if (call.canTalk && call.cameraWarning) {
    const action = call.camera ? "Try again" : "Turn on camera";
    lines.push(line(call.cameraWarning, "camera", action));
  }
  if (call.notice) lines.push(line(call.notice));
  return lines;
}
