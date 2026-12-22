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
