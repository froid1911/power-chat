import type { AudioProcessorOptions } from "livekit-client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { APP_VERSION } from "./app-version.js";
import { createMicPipeline } from "./mic-pipeline.js";
import type { EchoReport, MicStages } from "./mic-worklet.js";

const worklet = vi.hoisted(() => ({ PROCESSOR: "mic", workletUrl: "" }));
vi.mock("./mic-worklet.js", () => worklet);

describe("what the microphone goes through", () => {
  /** Tells the page something, as the worklet does. */
  let say: (data: unknown) => void;
  /** The addresses the worklet was asked for at. */
  let asked: string[];
  /** Those that answer 404. */
  let gone: (url: string) => boolean;
  /** What the worklet was told. */
  let told: Array<MicStages | null>;
  beforeEach(() => {
    asked = [];
    told = [];
    gone = () => false;
    const plug = () => ({ connect: vi.fn(), disconnect: vi.fn() });
    vi.stubGlobal(
      "AudioContext",
      class {
        state = "running";
        audioWorklet = {
          addModule: async (url: string) => {
            asked.push(url);
            if (gone(url))
              throw new Error("Unable to load a worklet's module.");
          },
        };
        createMediaStreamSource = plug;
        createMediaStreamDestination = () => ({
          stream: { getAudioTracks: () => [{}], getTracks: () => [] },
        });
        close = async () => undefined;
      },
    );
    vi.stubGlobal(
      "AudioWorkletNode",
      class {
        port = {
          postMessage: (message: MicStages | null) => told.push(message),
          onmessage: null as ((event: { data: unknown }) => void) | null,
        };
        connect = vi.fn();
        disconnect = vi.fn();
        constructor() {
          say = (data) => this.port.onmessage?.({ data });
        }
      },
    );
    vi.stubGlobal("MediaStream", class {});
  });
  afterEach(() => vi.unstubAllGlobals());

  const start = async () => {
    const onBroken = vi.fn();
    const pipeline = createMicPipeline(onBroken);
    await pipeline.setStages({ guard: true, denoise: false });
    await pipeline.init({ track: {} } as AudioProcessorOptions);
    return { pipeline, onBroken };
  };

  it("keeps what the guard measured, which is no failure", async () => {
    const { pipeline, onBroken } = await start();
    expect(pipeline.works()).toBe(true);
    expect(pipeline.echo()).toBeNull();
    say({ peak: 0.5, speech: 0.2 });
    say({ peak: 0, speech: 0 });
    expect(pipeline.read()).toEqual({ peak: 0.5, speech: 0.2 });
    expect(pipeline.read().peak).toBeUndefined();
    const echo: EchoReport = { heard: 5, down: 4, found: null };
    say({ echo });
    expect(pipeline.echo()).toEqual(echo);
    expect(pipeline.works()).toBe(true);
    expect(onBroken).not.toHaveBeenCalled();
  });

  it("gets the noise filter once, on from the start or switched on later", async () => {
    const pipeline = createMicPipeline(vi.fn());
    const filters = () => told.filter((message) => message?.wasm).length;
    await pipeline.setStages({ guard: false, denoise: true });
    await pipeline.init({ track: {} } as AudioProcessorOptions);
    expect(filters()).toBe(1);
    await pipeline.setStages({ guard: true, denoise: true });
    expect(filters()).toBe(1);
    // A new worklet has none yet.
    await pipeline.destroy();
    await pipeline.setStages({ guard: true, denoise: false });
    await pipeline.init({ track: {} } as AudioProcessorOptions);
    expect(filters()).toBe(1);
    await pipeline.setStages({ guard: true, denoise: true });
    expect(filters()).toBe(2);
  });

  it("finds its worklet after a release took the file away", async () => {
    const at = "https://registry.example/-/cdn/@froid1911/power-chat";
    worklet.workletUrl = `${at}/browser/mic-worklet-Abc.js`;
    gone = (url) => url === worklet.workletUrl;
    const { pipeline } = await start();
    expect(asked).toEqual([
      `${at}/browser/mic-worklet-Abc.js`,
      `${at}@${APP_VERSION}/browser/mic-worklet-Abc.js`,
    ]);
    expect(pipeline.works()).toBe(true);
    // Nowhere: the call goes on without it.
    gone = () => true;
    expect((await start()).pipeline.works()).toBe(false);
  });

  it("sends the plain microphone once a stage failed", async () => {
    const { pipeline, onBroken } = await start();
    say("Error: no memory for the noise suppression");
    expect(pipeline.works()).toBe(false);
    expect(onBroken).toHaveBeenCalledTimes(1);
  });
});
