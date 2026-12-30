/**
 * A Chromium browser's offer to install this page. It often comes before the
 * chat is there, so this small part loads with every page of Connect. Nothing
 * here calls `preventDefault`: the browser goes on showing its own hint.
 */
export type InstallOffer = Event & {
  prompt: () => Promise<unknown>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

let offer: InstallOffer | null = null;
let installed = false;
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((listener) => listener());

export const installOffer = {
  /** The newest: only that one still opens the browser's question. */
  get: () => offer,
  /** Whether it was installed while this page was open. */
  isInstalled: () => installed,
  subscribe: (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
};

export function keepInstallOffer(): void {
  // Switchboard loads the package as well.
  if (typeof window === "undefined") return;
  window.addEventListener("beforeinstallprompt", (event) => {
    offer = event as InstallOffer;
    installed = false;
    tell();
  });
  window.addEventListener("appinstalled", () => {
    offer = null;
    installed = true;
    tell();
  });
}
