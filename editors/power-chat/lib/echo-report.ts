/**
 * What the echo guard measured, in words; the voice settings show them
 * during a call. An echo is heard by the others, never by whoever causes
 * it: with this, the one who is told "I hear myself" can look at their own
 * phone and read what it does.
 */
import type { EchoReport } from "./mic-worklet.js";

/** The others have to have sounded this long for it to say anything. */
const HEARD_S = 3;

const loudness = (db: number): string => {
  const by = `${Math.abs(Math.round(db))} dB`;
  return db > 3
    ? `louder than they are played (by ${by})`
    : db < -3
      ? `quieter than they are played (by ${by})`
      : "about as loud as they are played";
};

/**
 * `on`: the guard is switched on and runs. `wanted`: it is switched on. It
 * may not run then: a browser can refuse what it needs.
 */
export function echoLine(
  report: EchoReport | null,
  { on, wanted }: { on: boolean; wanted: boolean },
): string {
  if (!on) {
    return wanted
      ? "Echo guard: it could not start on this device."
      : "Echo guard: off.";
  }
  if (!report || report.heard < HEARD_S) {
    return "Echo guard: on. It measures once someone else has spoken for a moment.";
  }
  if (!report.found) {
    return "Echo guard: on. This microphone picks up no echo of the others.";
  }
  const { db, delay } = report.found;
  const held = Math.round((100 * report.down) / report.heard);
  const late = Math.round((delay * 1000) / 10) * 10;
  return `Echo guard: on. This microphone picks up the others, ${loudness(db)}, ${late} ms after them. The guard held it back ${held}% of the time they sounded.`;
}
