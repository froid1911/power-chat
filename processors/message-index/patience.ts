/**
 * The host stops a processor for good when it fails once, also after a
 * restart. So what may pass is tried again, and what can't is left out.
 */

/** A database that restarts, or is restored, is back by then. */
const PATIENCE_MS = 10 * 60_000;
const FIRST_WAIT_MS = 250;
const LONGEST_WAIT_MS = 15_000;

/**
 * Whether an operation can never be indexed: Postgres refuses a value in it
 * (SQLSTATE classes 22, 23 and 54), or it lacks something.
 */
export function isUnstorable(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return (
    error instanceof TypeError ||
    (typeof code === "string" && /^(22|23|54)...$/.test(code))
  );
}

/** Runs a task until it works, unless it never will. */
export async function patiently<T>(
  task: () => Promise<T>,
  pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<T> {
  let waited = 0;
  for (let wait = FIRST_WAIT_MS; ; wait = Math.min(wait * 2, LONGEST_WAIT_MS)) {
    try {
      return await task();
    } catch (error) {
      if (isUnstorable(error) || waited >= PATIENCE_MS) throw error;
      if (waited === 0) {
        console.warn("[power-chat] the message index tries again:", error);
      }
      await pause(wait);
      waited += wait;
    }
  }
}
