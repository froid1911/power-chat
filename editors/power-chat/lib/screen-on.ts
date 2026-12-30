/**
 * Keeps the screen on while something runs that nobody has to touch, such as a
 * call. The chat and the calendar use the same file, so nothing of either app
 * is here. Where the browser can't or won't, nothing happens.
 *
 * `needsIt`: whether this device stops what runs once its screen is dark.
 */
export function createScreenOn(needsIt: () => boolean): (on: boolean) => void {
  let wanted = false;
  let asking = false;
  let askAgain = false;
  let lock: WakeLockSentinel | null = null;

  const ask = async (): Promise<void> => {
    if (!wanted || document.hidden || (lock && !lock.released)) return;
    if (asking) {
      askAgain = true;
      return;
    }
    asking = true;
    askAgain = false;
    lock = await navigator.wakeLock.request("screen").catch(() => null);
    asking = false;
    if (!wanted) letGo();
    else if (askAgain) void ask();
  };
  const letGo = () => {
    void lock?.release().catch(() => undefined);
    lock = null;
  };
  const look = () => void ask();

  return (on) => {
    if (on === wanted || !globalThis.navigator?.wakeLock) return;
    if (on && !needsIt()) return;
    wanted = on;
    if (on) {
      // The browser ends the lock whenever the page is hidden.
      document.addEventListener("visibilitychange", look);
      // An iPhone only gives it within seconds of a tap: a slow start misses that.
      document.addEventListener("click", look, true);
      look();
    } else {
      document.removeEventListener("visibilitychange", look);
      document.removeEventListener("click", look, true);
      letGo();
    }
  };
}
