import { describe, expect, it } from "vitest";
import { echoLine } from "./echo-report.js";

const on = { on: true, wanted: true };

describe("what the echo guard measured, in words", () => {
  it("says when it is off, and when it could not start", () => {
    expect(echoLine(null, { on: false, wanted: false })).toBe(
      "Echo guard: off.",
    );
    expect(echoLine(null, { on: false, wanted: true })).toBe(
      "Echo guard: it could not start on this device.",
    );
  });

  it("waits until someone else has spoken", () => {
    expect(echoLine(null, on)).toMatch(/once someone else has spoken/);
    expect(echoLine({ heard: 2, down: 2, found: null }, on)).toMatch(
      /once someone else has spoken/,
    );
  });

  it("says that nothing comes back", () => {
    expect(echoLine({ heard: 40, down: 38, found: null }, on)).toBe(
      "Echo guard: on. This microphone picks up no echo of the others.",
    );
  });

  it("says how loud the others come back, how late, and what it did", () => {
    expect(
      echoLine({ heard: 50, down: 47, found: { db: 7.6, delay: 0.183 } }, on),
    ).toBe(
      "Echo guard: on. This microphone picks up the others, louder than they are played (by 8 dB), 180 ms after them. The guard held it back 94% of the time they sounded.",
    );
    expect(
      echoLine({ heard: 50, down: 50, found: { db: -14.2, delay: 0.06 } }, on),
    ).toMatch(/quieter than they are played \(by 14 dB\), 60 ms after them/);
    expect(
      echoLine({ heard: 50, down: 50, found: { db: -1, delay: 0.1 } }, on),
    ).toMatch(/about as loud as they are played, 100 ms/);
  });
});
