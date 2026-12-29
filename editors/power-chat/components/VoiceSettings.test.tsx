import { renderToString } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { VoiceSettings } from "./VoiceSettings.js";

vi.mock("../lib/back.js", () => ({ useBack: () => undefined }));
vi.mock("../lib/voice.js", () => ({
  useVoice: () => ({ canTalk: true, phase: "idle", routes: [] }),
  voice: { routeWay: null },
}));
vi.mock("../lib/audio-settings.js", () => ({
  useAudioSettings: () => ({ muted: true, deafened: false }),
}));
vi.mock("../lib/voice-options.js", () => ({
  voiceOptions: { phone: false },
  useVoiceOptions: () => ({ microphone: "", volume: 1 }),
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
