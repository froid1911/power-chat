/**
 * Whether the person is still signed in. Without a session the server shows
 * no messages and takes none, which looks as if the chat was wiped; so the
 * app says it instead.
 */

const WALLET_KEY = "power-chat:wallet";
/** Sign-in states that follow each other quickly while Connect starts. */
const SETTLED_AFTER_MS = 3_000;
/** A login must be rejected this often, over this long, to believe it. */
const REJECTIONS = 3;
const REJECTED_FOR_MS = 5_000;
/** How often a rejected login is tried again. */
const AGAIN_MS = 10_000;

export function createSessionWatch(
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem">,
  onChange: (ended: boolean) => void,
) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    /** The signed-in wallet, and Connect's login status. */
    update(address: string | null, status: string | undefined): void {
      clearTimeout(timer);
      if (address) {
        storage.setItem(WALLET_KEY, address);
        onChange(false);
        return;
      }
      if (!storage.getItem(WALLET_KEY)) return;
      if (status !== "initial" && status !== "not-authorized") return;
      timer = setTimeout(() => onChange(true), SETTLED_AFTER_MS);
    },
    /** They'd rather chat without their wallet here. */
    goOnAsGuest(): void {
      clearTimeout(timer);
      storage.removeItem(WALLET_KEY);
      onChange(false);
    },
    stop(): void {
      clearTimeout(timer);
    },
  };
}

/** Whether the Switchboard rejects the login this browser sends. */
function createLoginWatch() {
  let count = 0;
  let since = 0;
  let rejected = false;
  const listeners = new Set<() => void>();
  const set = (next: boolean) => {
    if (next === rejected) return;
    rejected = next;
    for (const listener of listeners) listener();
  };
  return {
    rejected(): void {
      if (count++ === 0) since = Date.now();
      if (count >= REJECTIONS && Date.now() - since >= REJECTED_FOR_MS) {
        set(true);
      }
    },
    accepted(): void {
      count = 0;
      set(false);
    },
    isRejected: () => rejected,
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
export const loginWatch = createLoginWatch();

type Page = { document: EventTarget; window: EventTarget };

/**
 * Tries a rejected login again until the returned call: every few seconds,
 * and at once when someone comes back to the page or it is online again. The
 * Switchboard may reject one in passing, such as while Renown doesn't answer
 * it, and nothing else asks while the app says so in the chat's place.
 */
export function tryAgain(
  ask: () => Promise<unknown>,
  page: Page = globalThis,
): () => void {
  let asking = false;
  const again = () => {
    if (asking) return;
    asking = true;
    void ask()
      .catch(() => undefined)
      .finally(() => {
        asking = false;
      });
  };
  const timer = setInterval(again, AGAIN_MS);
  page.window.addEventListener("online", again);
  page.document.addEventListener("visibilitychange", again);
  return () => {
    clearInterval(timer);
    page.window.removeEventListener("online", again);
    page.document.removeEventListener("visibilitychange", again);
  };
}
