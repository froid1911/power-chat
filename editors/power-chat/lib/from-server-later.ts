import { whenIdle } from "./when-idle.js";

/** The app whose drives stay on the Switchboard. */
const APP = "power-chat";
/** Sooner than what only spares the battery: a chat may be open already. */
const LATEST_MS = 2_000;
const load = () => import("./from-server.js");

/**
 * All that loads with every page of Connect for drives that stay on the
 * Switchboard: a line that fetches `from-server.ts`, on every device.
 */
export function serveFromServerLater(): void {
  // Switchboard loads the package as well.
  if (!globalThis.window) return;
  whenIdle(() => {
    void load()
      .then(({ serveFromServer }) => serveFromServer(APP))
      .catch(() => undefined);
  }, LATEST_MS);
}
