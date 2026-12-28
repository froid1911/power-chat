import { describe, it, expect } from "vitest";
import { outgoing, check, type Reading, type Watch } from "./call-watch.js";

function sample() {
  let state: Watch = {};
  return (now: number, inputs: Partial<Reading> = {}) => {
    const result = check(state, {
      now,
      stopped: false,
      hidden: false,
      ...inputs,
    });
    state = result.watch;
    return result;
  };
}

describe("outgoing media", () => {
  it("starts one that ended again for about a minute, and says so", () => {
    const read = sample();
    const looks = Array.from({ length: 60 }, (_, i) =>
      read(i * 2000, { stopped: true }),
    );
    const actions = looks.map((look) => look.action).filter(Boolean);
    expect(actions).toEqual(Array(12).fill("restart"));
    // The first try may be enough: only then is it said.
    expect(looks[2].watch.failed).toBeFalsy();
    expect(looks[5].watch.failed).toBe(true);
    expect(read(130_000).watch.failed).toBe(false);
    expect(read(132_000, { stopped: true }).action).toBe("restart");
  });
  it("leaves one alone that the phone holds back, and says so", () => {
    const read = sample();
    read(0, { raw: 1 });
    const actions = Array.from(
      { length: 20 },
      (_, i) => read(2000 + i * 2000, { held: true, raw: 0 }).action,
    ).filter(Boolean);
    expect(actions).toEqual(["warn"]);
    expect(read(50_000, { raw: 1 }).watch.failed).toBe(false);
  });
  it("starts it again once when it stays away after coming back", () => {
    const read = sample();
    read(0, { hidden: true, held: true });
    read(9000, { hidden: true, held: true });
    expect(read(10_000, { held: true })).toMatchObject({ missed: true });
    expect(read(12_000, { held: true }).action).toBeUndefined();
    expect(read(14_000, { held: true }).action).toBe("restart");
    expect(read(18_000, { held: true }).action).toBe("warn");
    expect(read(22_000, { held: true }).action).toBeUndefined();
  });
  it("gives exact silence after sound just one quiet restart", () => {
    const read = sample();
    read(0, { raw: 0.000000001 });
    expect(read(2000, { raw: 0 }).action).toBeUndefined();
    expect(read(5999, { raw: 0 }).action).toBeUndefined();
    expect(read(6000, { raw: 0 }).action).toBe("restart");
    expect(read(20000, { raw: 0 }).action).toBeUndefined();
    expect(read(22000, { raw: 0, stopped: true }).action).toBe("restart");
  });
  it("doesn't excuse a microphone that never worked", () => {
    const read = sample();
    read(0, { raw: 0 });
    expect(
      [4, 8, 12, 16].map((t) => read(t * 1000, { raw: 0 }).action),
    ).toEqual(["restart", "warn", undefined, undefined]);
  });
  it("publishes again, then reconnects, when sound comes and doesn't leave", () => {
    const read = sample();
    const actions = Array.from(
      { length: 12 },
      (_, i) => read(i * 2000, { raw: 1, bytes: 7 }).action,
    ).filter(Boolean);
    expect(actions).toEqual(["publish", "connect", "warn"]);
  });
  it("waits for interrupted devices and reports only actual loss over three seconds", () => {
    const read = sample();
    read(0, { hidden: true, raw: 1 });
    expect(read(5000, { raw: 1 }).missed).toBeFalsy();
    read(6000, { hidden: true, raw: 0 });
    expect(read(9000, { raw: 0 }).missed).toBeFalsy();
    expect(read(10500, { raw: 1 }).action).toBeUndefined();
    read(12000, { hidden: true, raw: 0 });
    expect(read(20000, { hidden: true, raw: 0 }).action).toBeUndefined();
    expect(read(21000, { raw: 0 }).missed).toBe(true);
    expect(read(22499, { raw: 0 }).action).toBeUndefined();
    expect(read(25000, { raw: 0 }).action).toBe("restart");
    // It had given sound before: suppression may be all it is.
    expect(read(29000, { raw: 0 }).action).toBeUndefined();
  });
  it("detects frozen capture and stalled senders, ignoring idle layers and absent stats", () => {
    for (const [inputs, action] of [
      [{ frames: 2 }, "restart"],
      [{ fps: 0 }, "restart"],
      [{ bytes: 20 }, "publish"],
      [{ idle: true, bytes: 20 }, undefined],
      [{}, undefined],
    ] as const) {
      const read = sample();
      read(0, inputs);
      read(2000, inputs);
      expect(read(6000, inputs).action).toBe(action);
    }
    const read = sample();
    read(0, { bytes: 1 });
    read(2000, { bytes: 1 });
    expect(read(6000, { bytes: 2 }).action).toBeUndefined();
  });
  it("counts active layers and reads camera frames, even when the sender is idle", () => {
    const rows = [
      { type: "media-source", frames: 12, framesPerSecond: 10 },
      { type: "outbound-rtp", active: false, bytesSent: 26 },
      { type: "outbound-rtp", active: true, bytesSent: 80 },
    ];
    expect(outgoing("camera", rows, [])).toEqual({
      frames: 12,
      fps: 10,
      bytes: 80,
      idle: false,
    });
    expect(outgoing("camera", rows, [{ active: false }]).idle).toBe(true);
    expect(outgoing("microphone", rows, [{ active: false }]).idle).toBe(false);
  });
  it("doesn't count time after the camera recovered in another app", () => {
    const read = sample();
    read(0, { hidden: true, stopped: true });
    read(1000, { hidden: true });
    expect(read(9000).missed).toBeFalsy();
  });
  it("bypasses only sustained loss after processing", () => {
    const read = sample();
    read(0, { silentPipeline: true });
    read(2000, { silentPipeline: false });
    expect(read(4000, { silentPipeline: true }).action).toBeUndefined();
    expect(read(8000, { silentPipeline: true }).action).toBe("plain");
  });
});
