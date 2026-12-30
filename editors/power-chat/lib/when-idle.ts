/** Runs something when the page has nothing better to do, or after `latestMs`. */
export function whenIdle(start: () => void, latestMs = 10_000): void {
  if (window.requestIdleCallback)
    window.requestIdleCallback(start, { timeout: latestMs });
  else setTimeout(start, Math.min(latestMs, 3_000));
}
