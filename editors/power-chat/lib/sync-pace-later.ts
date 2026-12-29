import { onPhone } from "./on-phone.js";

/**
 * All that loads with every page of Connect for the slower asking: a line
 * that fetches the rest on a phone, when the page has nothing better to do.
 * Switched off
 * with `localStorage["workos:sync-pace"] = "off"` and a reload.
 */
export function paceSyncLater(): void {
  if (typeof window === "undefined" || !onPhone()) return;
  try {
    if (window.localStorage.getItem("workos:sync-pace") === "off") return;
  } catch {
    // No storage: it runs.
  }
  const start = () =>
    void import("./sync-pace-run.js")
      .then(({ runSyncPace }) => runSyncPace())
      .catch(() => undefined);
  if ("requestIdleCallback" in window)
    window.requestIdleCallback(start, { timeout: 10_000 });
  else setTimeout(start, 3_000);
}
