/**
 * What the microphone goes through before it is sent: noise suppression and
 * the echo guard. The same module is loaded twice: by the page, which only
 * takes its address, and with that by the audio worklet, where it registers.
 * So it needs no blob or data address, which Connect's security policy
 * forbids, and works under any base path.
 */
import { type EchoFound, guardEcho, startEchoGuard } from "./echo-guard.js";
import { createDenoiser } from "./rnnoise.js";

export const workletUrl = import.meta.url;
export const PROCESSOR = "power-chat-mic";

/** From the page. `wasm` comes once, with the first `denoise: true`. */
export type MicStages = {
  guard: boolean;
  denoise: boolean;
  wasm?: ArrayBuffer;
};

/** To the page, every second while the guard runs: what it measured. */
export type EchoReport = {
  /** For how many seconds the others sounded, */
  heard: number;
  /** and for how many of them the microphone was turned down. */
  down: number;
  /** The others as this microphone picks them up; null if it doesn't. */
  found: EchoFound | null;
};
/** How often, in seconds. */
const REPORT_S = 1;

type Scope = {
  registerProcessor?: (name: string, processor: unknown) => void;
  AudioWorkletProcessor: new () => { port: MessagePort };
  sampleRate: number;
};
const scope = globalThis as unknown as Scope;

const meanSquare = (channels: Float32Array[]): number => {
  let loudest = 0;
  for (const channel of channels) {
    let sum = 0;
    for (const sample of channel) sum += sample * sample;
    loudest = Math.max(loudest, sum / channel.length);
  }
  return loudest;
};

if (scope.registerProcessor) {
  scope.registerProcessor(
    PROCESSOR,
    class extends scope.AudioWorkletProcessor {
      private stages: MicStages = { guard: false, denoise: false };
      private readonly echo = startEchoGuard();
      private denoiser: ReturnType<typeof createDenoiser> | null = null;
      private ended = false;
      private samples = 0;
      private peak = 0;
      private speech = 0;
      private sinceReport = 0;

      constructor() {
        super();
        this.port.onmessage = ({ data }: MessageEvent<MicStages | null>) => {
          if (!data) {
            this.ended = true;
            return;
          }
          try {
            if (data.wasm) this.denoiser ??= createDenoiser(data.wasm);
            this.stages = data;
          } catch (error) {
            this.port.postMessage(String(error));
          }
        };
      }

      process(
        [mic, others]: Float32Array[][],
        [[out]]: Float32Array[][],
      ): boolean {
        const power = meanSquare(mic.slice(0, 1));
        if (mic.length > 0) out.set(mic[0]);
        if (this.stages.denoise) this.denoiser?.(out);
        const before = this.echo.gain;
        if (this.stages.guard) {
          const dt = out.length / scope.sampleRate;
          guardEcho(this.echo, power, meanSquare(others), dt);
          this.sinceReport += dt;
          if (this.sinceReport >= REPORT_S) {
            this.sinceReport = 0;
            const { heard, down, found } = this.echo;
            const echo: EchoReport = {
              heard,
              down,
              found: found && { db: found.db, delay: found.delay },
            };
            this.port.postMessage({ echo });
          }
        } else {
          this.echo.gain = 1;
        }
        const step = (this.echo.gain - before) / out.length;
        if (this.echo.gain !== 1 || step !== 0) {
          for (let i = 0; i < out.length; i++)
            out[i] *= before + step * (i + 1);
        }
        this.peak = Math.max(this.peak, power);
        // Count only strong input which the denoiser passed and the guard let through.
        if (
          power > 0.0004 &&
          this.echo.gain > 0.9 &&
          (!this.stages.denoise ||
            out.some((sample) => Math.abs(sample) > 0.001))
        )
          this.speech += out.length;
        this.samples += out.length;
        if (this.samples >= scope.sampleRate / 2) {
          this.port.postMessage({
            peak: this.peak,
            speech: this.speech / scope.sampleRate,
          });
          this.samples = this.peak = this.speech = 0;
        }
        return !this.ended;
      }
    },
  );
}
