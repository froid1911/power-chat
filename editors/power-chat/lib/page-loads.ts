/** How long the page's own address may take to answer. */
const LOADS_WITHIN_MS = 8_000;

/** Whether this page would load now: asked of its server, not of a cache. */
export async function pageLoads(): Promise<boolean> {
  if (navigator.onLine === false) return false;
  const answer = await fetch(location.href, {
    cache: "no-store",
    signal: AbortSignal.timeout(LOADS_WITHIN_MS),
  });
  // What stands in front of a Connect that restarts answers too.
  return answer.ok;
}
