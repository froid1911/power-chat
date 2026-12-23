/**
 * RNNoise in the audio worklet: 10 ms frames in, the same later out. Like
 * echo-guard.ts, only mic-worklet.ts imports it.
 */
const FRAME = 480;

type Exports = {
  memory: WebAssembly.Memory;
  __wasm_call_ctors: () => void;
  emscripten_stack_init?: () => void;
  malloc: (bytes: number) => number;
  rnnoise_create: (model: number) => number;
  rnnoise_process_frame: (state: number, out: number, input: number) => number;
};

export function createDenoiser(bytes: ArrayBuffer) {
  const refuse = () => {
    throw new Error("RNNoise ran out of memory");
  };
  let memory: WebAssembly.Memory;
  const instance = new WebAssembly.Instance(new WebAssembly.Module(bytes), {
    env: {
      emscripten_memcpy_big: (to: number, from: number, size: number) => {
        new Uint8Array(memory.buffer).copyWithin(to, from, from + size);
      },
      emscripten_resize_heap: refuse,
      __assert_fail: refuse,
    },
  });
  const wasm = instance.exports as unknown as Exports;
  memory = wasm.memory;
  wasm.emscripten_stack_init?.();
  wasm.__wasm_call_ctors();
  const state = wasm.rnnoise_create(0);
  const at = wasm.malloc(FRAME * 4);
  const frame = new Float32Array(memory.buffer, at, FRAME);

  // A frame fills while the one before it plays: 10 ms behind.
  const out = new Float32Array(FRAME);
  let filled = 0;
  let quiet = 0;
  /** Cleans the block in place. */
  return (block: Float32Array): void => {
    for (let i = 0; i < block.length; i++) {
      const sample = block[i];
      quiet = sample === 0 ? quiet + 1 : 0;
      block[i] = out[filled];
      frame[filled] = sample * 32_768;
      if (++filled < FRAME) continue;
      filled = 0;
      // A mic that is off costs nothing.
      if (quiet > 10 * FRAME) {
        out.fill(0);
        continue;
      }
      wasm.rnnoise_process_frame(state, at, at);
      for (let j = 0; j < FRAME; j++) out[j] = frame[j] / 32_768;
    }
  };
}
