/**
 * Puts mic-worklet.ts between the microphone and LiveKit. Whatever goes wrong
 * here, the plain microphone is sent instead: nothing in it may throw into
 * LiveKit, which would leave someone without a voice.
 */
import type {
  AudioProcessorOptions,
  Track,
  TrackProcessor,
} from "livekit-client";
import { lastingUrl } from "./app-version.js";
import { loadAgain } from "./load-part.js";
import type { EchoReport, MicStages } from "./mic-worklet.js";
import type { VoiceOptions } from "./voice-options.js";

/** Fixed: RNNoise knows no other. */
const RATE = 48_000;
/** How long a context may take to run before the call goes on without it. */
const START_MS = 500;

export type MicPipeline = TrackProcessor<
  Track.Kind.Audio,
  AudioProcessorOptions
> & {
  /** Whether the microphone goes through it now. */
  works: () => boolean;
  input: () => MediaStreamTrack | undefined;
  read: () => { peak?: number; speech: number };
  /** Which of its stages run. */
  setStages: (stages: VoiceOptions) => Promise<void>;
  /** Whom the guard listens to. */
  hear: (others: Iterable<MediaStreamTrack>) => void;
  /** What the guard measured so far; null while it doesn't run. */
  echo: () => EchoReport | null;
};

const running = async (context: AudioContext): Promise<boolean> => {
  if (context.state !== "running") {
    await Promise.race([
      context.resume().catch(() => undefined),
      new Promise((resolve) => setTimeout(resolve, START_MS)),
    ]);
  }
  // It changed while this waited.
  return (context.state as string) === "running";
};

const importWorklet = () => import("./mic-worklet.js");
const importDenoiser = () => import("./rnnoise-wasm.js");
const loadWorklet = () => loadAgain(importWorklet);
const loadDenoiser = () => loadAgain(importDenoiser);

/** Loads what a pipeline needs, before one does. */
export const loadMicStages = (denoise: boolean): Promise<unknown> =>
  Promise.all([loadWorklet(), denoise && loadDenoiser()]);

/**
 * Each call's audio context asks for the worklet's file again, though the page
 * has it: after a release it is gone from where the page got it.
 */
const addWorklet = async ({ audioWorklet }: AudioContext, url: string) => {
  try {
    await audioWorklet.addModule(url);
  } catch (error) {
    const lasting = lastingUrl(url);
    if (!lasting) throw error;
    await audioWorklet.addModule(lasting);
  }
};

/** `onBroken` is told once it stopped working after it had worked. */
export function createMicPipeline(onBroken: () => void): MicPipeline {
  let context: AudioContext | null = null;
  let node: AudioWorkletNode | null = null;
  let out: MediaStreamAudioDestinationNode | null = null;
  let source: MediaStreamAudioSourceNode | null = null;
  let stages: VoiceOptions = { guard: false, denoise: false };
  let hearing: MediaStreamTrack[] = [];
  let sentWasm = false;
  let input: MediaStreamTrack | undefined;
  let peak: number | undefined;
  let speech = 0;
  let echo: EchoReport | null = null;
  const ears = new Map<MediaStreamTrack, MediaStreamAudioSourceNode>();

  const giveUp = () => {
    if (!pipeline.processedTrack) return;
    pipeline.processedTrack = undefined;
    onBroken();
  };
  const tell = async () => {
    const message: MicStages = { ...stages };
    if (stages.denoise && !sentWasm) {
      const { RNNOISE_WASM } = await loadDenoiser();
      // Without a worklet yet, `init` sends it.
      if (!node || !stages.denoise || sentWasm) return;
      sentWasm = true;
      message.wasm = Uint8Array.from(atob(RNNOISE_WASM), (c) =>
        c.charCodeAt(0),
      ).buffer;
    }
    node?.port.postMessage(message);
  };
  const listen = () => {
    if (!context || !node) return;
    for (const [track, ear] of ears) {
      if (hearing.includes(track)) continue;
      ear.disconnect();
      ears.delete(track);
    }
    for (const track of hearing) {
      if (ears.has(track)) continue;
      const ear = context.createMediaStreamSource(new MediaStream([track]));
      ear.connect(node, 0, 1);
      ears.set(track, ear);
    }
  };
  const close = async () => {
    const old = context;
    context = null;
    source?.disconnect();
    for (const ear of ears.values()) ear.disconnect();
    ears.clear();
    node?.port.postMessage(null);
    node?.disconnect();
    out?.stream.getTracks().forEach((track) => track.stop());
    source = node = out = null;
    sentWasm = false;
    echo = null;
    pipeline.processedTrack = undefined;
    await old?.close().catch(() => undefined);
  };
  const plugIn = (track: MediaStreamTrack) => {
    const next = context!.createMediaStreamSource(new MediaStream([track]));
    next.connect(node!, 0, 0);
    source?.disconnect();
    source = next;
    input = track;
    peak = undefined;
    speech = 0;
  };

  const pipeline: MicPipeline = {
    name: "power-chat-mic",
    processedTrack: undefined,
    input: () => input,
    read() {
      const reading = { peak, speech };
      peak = undefined;
      speech = 0;
      return reading;
    },
    works: () => pipeline.processedTrack !== undefined,
    async init({ track }) {
      try {
        const { PROCESSOR, workletUrl } = await loadWorklet();
        const mine = new AudioContext({
          sampleRate: RATE,
          latencyHint: "interactive",
        });
        context = mine;
        await addWorklet(mine, workletUrl);
        if (!(await running(mine))) throw new Error("no audio context");
        if (context !== mine) return;
        node = new AudioWorkletNode(mine, PROCESSOR, {
          numberOfInputs: 2,
          outputChannelCount: [1],
          // Both sides as one channel each.
          channelCount: 1,
          channelCountMode: "explicit",
        });
        node.onprocessorerror = giveUp;
        // Its guard's report; anything else is a stage that failed.
        node.port.onmessage = ({ data }: MessageEvent<unknown>) => {
          const level = data as { peak?: number; speech: number } | null;
          if (typeof level?.peak === "number") {
            peak = Math.max(peak ?? 0, level.peak);
            speech += level.speech;
            return;
          }
          const report = (data as { echo?: EchoReport } | null)?.echo;
          if (report) echo = report;
          else giveUp();
        };
        out = mine.createMediaStreamDestination();
        node.connect(out);
        plugIn(track);
        listen();
        await tell();
        mine.onstatechange = () => {
          // A phone call, or another app that took the sound.
          if (context === mine && mine.state !== "running") giveUp();
        };
        pipeline.processedTrack = out?.stream.getAudioTracks()[0];
      } catch {
        await close();
      }
    },
    /** The mic was off and is on again, with a new track. */
    async restart({ track }) {
      try {
        if (!context || !node || !out) return;
        plugIn(track);
        pipeline.processedTrack = (await running(context))
          ? out?.stream.getAudioTracks()[0]
          : undefined;
      } catch {
        pipeline.processedTrack = undefined;
      }
    },
    destroy: close,
    async setStages(next) {
      stages = next;
      await tell().catch(giveUp);
    },
    echo: () => (pipeline.works() && stages.guard ? echo : null),
    hear(others) {
      hearing = [...others];
      try {
        listen();
      } catch {
        giveUp();
      }
    },
  };
  return pipeline;
}
