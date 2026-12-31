/**
 * Why the message index has stopped, for the API's log. The host stops a
 * processor that fails, and tells nobody: the API only sees that nothing comes
 * any more.
 */

// Kept on globalThis: the API and the processor may load as separate chunks.
const KEY = Symbol.for("power-chat.index-trouble");
const slot = globalThis as unknown as Record<symbol, string | undefined>;

/** To be called when it fails for good, after it has tried again itself. */
export function indexFailed(error: unknown): void {
  const why = error instanceof Error ? error.message : String(error);
  slot[KEY] = `It failed at ${new Date().toISOString()}: ${why}.`;
}

/** What it failed with last, since this server was started. */
export function indexTrouble(): string | undefined {
  return slot[KEY];
}
