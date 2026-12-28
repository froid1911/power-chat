import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const RATE = 48_000;
const BLOCK = 128;

type Node = {
  port: { onmessage: (event: { data: unknown }) => void };
  process: (inputs: Float32Array[][], outputs: Float32Array[][]) => boolean;
};

describe("the microphone's audio worklet", () => {
  let Processor: new () => Node;
  const posted = vi.fn();
  beforeEach(async () => {
    vi.resetModules();
    posted.mockClear();
    vi.stubGlobal("sampleRate", RATE);
    vi.stubGlobal(
      "AudioWorkletProcessor",
      class {
        port = { postMessage: posted, onmessage: null };
      },
    );
    vi.stubGlobal(
      "registerProcessor",
      (_name: string, made: new () => Node) => {
        Processor = made;
      },
    );
    await import("./mic-worklet.js");
  });
  afterEach(() => vi.unstubAllGlobals());

  /** The others for some seconds, and their echo in the mic: what is sent. */
  const run = (node: Node, seconds: number): number => {
    let loudest = 0;
    for (let n = 0; n < (seconds * RATE) / BLOCK; n++) {
      const tone = (level: number) =>
        Float32Array.from(
          { length: BLOCK },
          (_, i) => level * Math.sin((n * BLOCK + i) * 0.05),
        );
      const out = new Float32Array(BLOCK);
      node.process([[tone(0.05)], [tone(0.1)]], [[out]]);
      loudest = Math.max(...out.map(Math.abs));
    }
    return loudest;
  };

  it("holds the echo back while the guard is on, and only then", () => {
    const node = new Processor();
    expect(run(node, 0.5)).toBeGreaterThan(0.045);
    node.port.onmessage({ data: { guard: true, denoise: false } });
    expect(run(node, 0.5)).toBeLessThan(0.05 / 10);
    node.port.onmessage({ data: { guard: false, denoise: false } });
    expect(run(node, 0.5)).toBeGreaterThan(0.045);
  });

  it("tells the page every second what the guard measured", () => {
    const node = new Processor();
    run(node, 2.5);
    expect(posted.mock.calls[0][0]).toMatchObject({
      speech: expect.closeTo(0.5, 1),
      peak: expect.any(Number),
    });
    posted.mockClear();
    node.port.onmessage({ data: { guard: true, denoise: false } });
    run(node, 2.5);
    const reports = posted.mock.calls.filter(([data]) => data.echo);
    expect(reports).toHaveLength(2);
    expect(posted.mock.calls.at(-1)![0].speech).toBe(0);
    const { echo } = reports[1][0] as {
      echo: { heard: number; down: number; found: unknown };
    };
    expect(echo.heard).toBeCloseTo(2, 1);
    expect(echo.down).toBeGreaterThan(1.8);
    expect(echo.found).toBeNull();
  });
});
