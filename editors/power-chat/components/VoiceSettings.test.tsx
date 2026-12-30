import type * as React from "react";
import { renderToString } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { VoiceSettings } from "./VoiceSettings.js";

const has = vi.hoisted(() => ({
  phone: false,
  microphone: "",
  /** The microphone's sound, once the dialog has it. */
  stream: undefined as unknown,
}));
vi.mock("react", async (real) => {
  const react = await real<typeof React>();
  return {
    ...react,
    useState: (first: unknown) =>
      react.useState(first === undefined ? has.stream : first),
  };
});
vi.mock("../lib/back.js", () => ({ useBack: () => undefined }));
vi.mock("../lib/voice.js", () => ({
  useVoice: () => ({ canTalk: true, phase: "idle", routes: [] }),
  voice: { routeWay: null, echo: () => null },
}));
vi.mock("../lib/audio-settings.js", () => ({
  useAudioSettings: () => ({ muted: true, deafened: false }),
}));
vi.mock("../lib/voice-options.js", () => ({
  voiceOptions: {
    get phone() {
      return has.phone;
    },
  },
  useVoiceOptions: () => ({
    microphone: has.microphone,
    volume: 1,
    guard: true,
    denoise: true,
  }),
}));
vi.stubGlobal("document", { activeElement: null });

it("keeps the call pages inside the dialog and hides sending controls for listeners", () => {
  const render = (talk: boolean) =>
    renderToString(<VoiceSettings mayTalk={talk} onClose={() => {}} />);
  const all = render(true);
  expect(all).toContain('aria-label="Call settings"');
  expect(all).toContain("overflow-y-auto");
  const listener = render(false);
  for (const label of ["Microphone", "Camera", "Background"]) {
    expect(all).toContain(`aria-label="${label}"`);
    expect(listener).not.toContain(`aria-label="${label}"`);
  }
  expect(listener).toContain('aria-label="Speaker"');
  expect(listener).toContain('aria-label="General"');
  expect(listener).toContain('aria-label="Layout"');
  expect(all).toContain("Allow the microphone");
});

it("doesn't call a chosen microphone away before the browser listed any", () => {
  has.microphone = "usb";
  const html = renderToString(<VoiceSettings onClose={() => {}} />);
  has.microphone = "";
  expect(html).toContain("Suppress background noise");
  expect(html).not.toContain("comes back");
});

it("says nothing before a call of what runs in calls only", async () => {
  const getSettings = () => ({ echoCancellation: true });
  has.stream = { getAudioTracks: () => [{ getSettings }] };
  for (const phone of [true, false]) {
    has.phone = phone;
    vi.resetModules();
    const { VoiceSettings } = await import("./VoiceSettings.js");
    const html = renderToString(<VoiceSettings onClose={() => {}} />);
    const report = html.slice(html.indexOf("data-mic-report"));
    expect(report).toContain("Echo cancellation: ");
    expect(report).not.toMatch(/Echo guard:|Background noise:/);
  }
});
