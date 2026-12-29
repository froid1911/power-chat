/**
 * Asks Connect to fetch a drive's news now, where `sync-pace-run.ts` has
 * slowed the asking. Without it nobody listens, and Connect asks as often as
 * it always did. Any app on the page may send the same event.
 */
export const PULL_EVENT = "workos:sync-pull";

/** One drive by its id, or every drive. */
export function pullDrive(driveId?: string): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(PULL_EVENT, { detail: { driveId } }));
}
