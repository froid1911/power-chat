/** What the test of a microphone says, and for how long, without a browser. */
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { type Drawn, hold } from "../lib/held-hooks.js";

type Show = (step: string, running: boolean) => void;
const has = vi.hoisted(() => ({
  options: { microphone: "", volume: 1, noise: true, echo: true, gain: true },
  micProblem: null as string | null,
  /** What the running test says. */
  show: undefined as unknown,
}));
vi.mock("react", async (real) => {
  const { heldHooks } = await import("../lib/held-hooks.js");
  const same = (a?: readonly unknown[], b?: readonly unknown[]) =>
    !!a && !!b && a.every((one, i) => Object.is(one, b[i]));
  type Kept = { of?: readonly unknown[]; is?: unknown };
  const kept = () => heldHooks.useRef({}) as { current: Kept };
  return {
    ...(await real<object>()),
    ...heldHooks,
    useCallback: (call: unknown, of: readonly unknown[]) => {
      const { current } = kept();
      if (!same(current.of, of)) Object.assign(current, { of, is: call });
      return current.is;
    },
    // At once, while it is drawn: the next look shows what it did.
    useEffect: (work: () => unknown, of?: readonly unknown[]) => {
      const { current } = kept();
      if (same(current.of, of)) return;
      (current.is as (() => void) | undefined)?.();
      Object.assign(current, { of, is: work() });
    },
  };
});
vi.mock("../lib/call-test.js", () => ({
  meter: () => () => undefined,
  testSound: () => Promise.resolve(),
  testRecording: (...all: unknown[]) => {
    has.show = all.at(-1);
    return () => undefined;
  },
}));
vi.mock("../lib/voice.js", () => ({
  useVoice: () => ({
    ...{ canTalk: true, phase: "idle", routes: [] },
    micProblem: has.micProblem,
  }),
  voice: {
    routeWay: null,
    testOutput: () => "",
    refreshDevices: async () => {},
  },
}));
vi.mock("../lib/audio-settings.js", () => ({
  useAudioSettings: () => ({ muted: true, deafened: false }),
}));
vi.mock("../lib/voice-options.js", () => ({
  voiceOptions: { phone: false, set: () => undefined, get: () => has.options },
  useVoiceOptions: () => has.options,
}));

const { VoiceSettings } = await import("./VoiceSettings.js");

const FAILED = "Couldn't test this microphone.";
const named = (name: string) => (element: Drawn) =>
  typeof element.type === "function" && element.type.name === name;
const settle = () => new Promise((done) => setTimeout(done));

beforeEach(() => {
  has.options = { ...has.options, microphone: "" };
  has.micProblem = null;
  const track = { stop: () => undefined, getSettings: () => ({}) };
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  vi.stubGlobal("navigator", {
    mediaDevices: {
      getUserMedia: async () => stream,
      enumerateDevices: async () => [],
      addEventListener: () => undefined,
    },
  });
});
afterEach(() => void vi.unstubAllGlobals());

/** The page of the microphone, whose test has just failed. */
async function failed() {
  const dialog = hold(() => VoiceSettings({ onClose: () => undefined }));
  const { type } = dialog.find(named("Microphone"));
  const devices = ["", "usb"].map((deviceId) => ({
    ...{ deviceId, kind: "audioinput", label: `Mic ${deviceId}` },
  }));
  const props = { devices, refresh: () => undefined };
  const page = hold(() => (type as (of: typeof props) => ReactNode)(props));
  const said = async () => {
    page.elements();
    await settle();
    page.elements();
    const status = page.find((e) => e.props.role === "status");
    return (status.props.children as Drawn).props.children;
  };
  await said();
  page.find(named("PrimaryButton")).props.onClick();
  const show = has.show as Show;
  show("Recording for 4 seconds…", true);
  expect(await said()).toBe("Recording for 4 seconds…");
  show(FAILED, false);
  expect(await said()).toBe(FAILED);
  return said;
}

it("says no longer that a test failed once another microphone is chosen", async () => {
  const said = await failed();
  has.options = { ...has.options, microphone: "usb" };
  expect(await said()).toMatch(/^Test records 4 seconds/);
});

it("says what went wrong after a failed test instead of that", async () => {
  const said = await failed();
  has.micProblem = "Another app uses the microphone.";
  expect(await said()).toBe("Another app uses the microphone.");
});
