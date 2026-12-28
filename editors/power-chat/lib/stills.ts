import type { Attachment } from "./api.js";
import { cachedStill, clearStills, keepStill, type Still } from "./files.js";

/** What the still of a video is kept under. */
export const stillKey = (url: string, { ref }: Pick<Attachment, "ref">) =>
  `still:${url} ${ref}`;

const waiting = new Set<() => void>();
let running = 0;
let session = new AbortController();

export function forgetStills() {
  session.abort();
  session = new AbortController();
  clearStills();
}

export async function stillFor(
  key: string,
  signal: AbortSignal,
  make: (signal: AbortSignal) => Promise<Still>,
) {
  const stop = AbortSignal.any([signal, session.signal]);
  stop.throwIfAborted();
  const known = cachedStill(key);
  if (known) return known;
  if (running < 2) running++;
  else
    await new Promise<void>((resolve, reject) => {
      const start = () => {
        stop.removeEventListener("abort", cancel);
        waiting.delete(start);
        resolve();
      };
      const cancel = () => {
        waiting.delete(start);
        reject(stop.reason);
      };
      waiting.add(start);
      stop.addEventListener("abort", cancel, { once: true });
    });
  try {
    stop.throwIfAborted();
    const still = cachedStill(key) ?? (await make(stop));
    stop.throwIfAborted();
    keepStill(key, still);
    return still;
  } finally {
    const next = waiting.values().next().value;
    if (next) next();
    else running--;
  }
}
