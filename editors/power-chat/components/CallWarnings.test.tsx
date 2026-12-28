import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { VoiceState } from "../lib/voice.js";
import { CallWarnings } from "./CallWarnings.js";

vi.mock("../lib/voice.js", () => ({ voice: { retry: vi.fn() } }));

it("offers a retry for each failed device and none for an absence notice or listener", () => {
  const call = {
    canTalk: true,
    micProblem: "Allow the microphone",
    cameraWarning: "Camera lost",
    notice: "You were away",
  } as VoiceState;
  const html = renderToStaticMarkup(<CallWarnings call={call} />);
  expect(html).toContain("Allow the microphone");
  expect(html).toContain("Camera lost");
  expect(html).toContain("You were away");
  expect(html.match(/Try again/g)).toHaveLength(2);
  expect(
    renderToStaticMarkup(<CallWarnings call={{ ...call, canTalk: false }} />),
  ).not.toContain("Try again");
});
it("says what it means first, and then what to do", () => {
  const html = renderToStaticMarkup(
    <CallWarnings
      stacked
      call={
        {
          canTalk: true,
          micProblem: "Nobody can hear you: allow the microphone.",
        } as VoiceState
      }
    />,
  );
  expect(html).toMatch(
    /<strong[^>]*>Nobody can hear you<\/strong><span[^>]*>Allow the microphone\.<\/span>.*Try again/,
  );
});
