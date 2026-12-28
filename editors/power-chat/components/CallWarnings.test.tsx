import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import type { VoiceState } from "../lib/voice.js";
import { CallWarnings } from "./CallWarnings.js";

vi.mock("../lib/voice.js", () => ({ voice: { retry: vi.fn() } }));

const audio = vi.hoisted(() => ({ muted: false, deafened: false }));
vi.mock("../lib/audio-settings.js", () => ({ useAudioSettings: () => audio }));
beforeEach(() => void Object.assign(audio, { muted: false, deafened: false }));

const shown = (change: Partial<VoiceState>, props = {}) =>
  renderToStaticMarkup(
    <CallWarnings
      {...props}
      call={{ phase: "connected", canTalk: true, ...change } as VoiceState}
    />,
  );

it("offers a way out for each failed device and none for an absence notice or listener", () => {
  const call = {
    micProblem: "Allow the microphone",
    cameraWarning: "Camera lost",
    camera: true,
    notice: "You were away",
  };
  const html = shown(call);
  expect(html).toContain("Allow the microphone");
  expect(html).toContain("Camera lost");
  expect(html).toContain("You were away");
  expect(html.match(/Try again/g)).toHaveLength(2);
  expect(shown({ ...call, canTalk: false })).not.toContain("Try again");
});

it("first says that the microphone is off, and hides that once it was on", () => {
  audio.muted = true;
  const html = shown({ micUsed: false }, { hint: true });
  expect(html).toContain("Your microphone is off");
  expect(html).toContain("Unmute</button>");
  expect(html).not.toContain("Nobody can hear you");
  expect(shown({ micUsed: true }, { hint: true })).toBe("");
  // Beside the channels only what went wrong is said.
  expect(shown({ micUsed: false }, { stacked: true })).toBe("");
  audio.muted = false;
  expect(shown({ micUsed: false }, { hint: true })).toBe("");
});

it("says why it doesn't turn on after a try, and that nobody hears only while it's on", () => {
  audio.muted = true;
  const refused = shown(
    { micProblem: "The browser blocks your microphone: allow it." },
    { hint: true },
  );
  expect(refused).toMatch(
    /<strong[^>]*>The browser blocks your microphone<\/strong><span[^>]*>Allow it\.<\/span>.*Unmute<\/button>/,
  );
  expect(refused).not.toContain("Your microphone is off");
  audio.muted = false;
  expect(
    shown({ micWarning: "Nobody can hear you: your phone gives no sound." }),
  ).toMatch(/<strong[^>]*>Nobody can hear you<\/strong>.*Try again<\/button>/);
});
