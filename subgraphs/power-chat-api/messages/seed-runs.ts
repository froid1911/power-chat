/** How the synthetic history for the scale demo is spread and written. */
import type { Clients } from "../core/types.js";

export const SEED_WEIGHTS: Record<string, number> = {
  general: 9,
  "reactor-dev": 6,
  random: 5,
  design: 3,
  announcements: 0.5,
};

export const MAX_SEED_PER_CALL = 25_000;

export async function runPool(
  jobs: Array<() => Promise<void>>,
  size: number,
): Promise<void> {
  let next = 0;
  const workers = Array.from(
    { length: Math.min(size, jobs.length) },
    async () => {
      while (next < jobs.length) {
        const job = jobs[next++];
        await job();
      }
    },
  );
  await Promise.all(workers);
}

export type BucketAction = Parameters<Clients["write"]["execute"]>[2][number];
