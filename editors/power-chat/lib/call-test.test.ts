import { it, expect, vi } from "vitest";
import { testRecording } from "./call-test.js";
import { connection } from "./call-stats.js";
import { playOn } from "./call-devices.js";

it("reports the largest outgoing layer, level, round trip and loss", () => {
  expect(
    connection(
      [
        { type: "outbound-rtp", bytesSent: 42 },
        { type: "media-source", audioLevel: 0.25 },
        { type: "remote-inbound-rtp", roundTripTime: 0.05, fractionLost: 0.02 },
      ],
      [
        {
          type: "outbound-rtp",
          bytesSent: 100,
          frameWidth: 1280,
          frameHeight: 720,
        },
      ],
    ),
  ).toBe(
    "Sending sound at 25%. Sending video at 1280 × 720. To the server and back: 50 ms. Lost on the way: 2%.",
  );
});
it("plays four seconds back locally while the call is silent", async () => {
  vi.useFakeTimers();
  const silence = vi.fn(async (_on: boolean) => {});
  const play = vi.fn(async () => {});
  const sink = vi.fn(async () => {});
  const player = {
    play,
    pause: vi.fn(),
    setSinkId: sink,
    onended: () => {},
    volume: 1,
  };
  vi.stubGlobal(
    "Audio",
    class {
      constructor() {
        return player;
      }
    },
  );
  vi.stubGlobal(
    "MediaRecorder",
    class {
      state = "inactive";
      start() {
        this.state = "recording";
      }
      onstop = () => {};
      stop() {
        this.state = "inactive";
        this.onstop();
      }
    },
  );
  try {
    testRecording({} as MediaStream, "usb", 0.5, silence, vi.fn());
    await vi.advanceTimersByTimeAsync(3999);
    expect(play).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(play).toHaveBeenCalled();
    expect(sink).toHaveBeenCalledWith("usb");
    expect(player.volume).toBe(0.5);
    expect(silence.mock.calls).toEqual([[true]]);
    player.onended();
    expect(silence.mock.calls).toEqual([[true], [false]]);
    sink.mockRejectedValueOnce(new Error());
    await playOn(player as unknown as HTMLMediaElement, "missing", 1);
    expect(sink).toHaveBeenLastCalledWith("");
  } finally {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
it("ignores an idle high layer when only a smaller one is going out", () => {
  const high = {
    type: "outbound-rtp",
    id: "h",
    bytesSent: 15,
    frameWidth: 1280,
    frameHeight: 720,
  };
  const low = { ...high, id: "l", frameWidth: 320, frameHeight: 180 };
  expect(connection([], [high, low], [high])).toContain("320 × 180");
});
