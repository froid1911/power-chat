/**
 * Who is using Power Chat right now, so their phone stays quiet. This is not
 * presence: an app open in a background tab is online, but nobody sees it.
 */

/** The app reports every 15 seconds, and at once when it changes. */
const SILENCE_MS = 20_000;
/** Browsers let a tab in the background report once a minute only. */
export const BACKGROUND_SILENCE_MS = 75_000;

export class ActiveWindows {
  private readonly users = new Map<string, Map<string, number>>();

  /** `silenceMs`: how long a window counts after its last report. */
  constructor(private readonly silenceMs = SILENCE_MS) {}

  /** A window's report of whether it is in use. */
  note(userId: string, windowId: string, active: boolean, at: number): void {
    let windows = this.users.get(userId);
    if (active) {
      if (!windows) this.users.set(userId, (windows = new Map()));
      windows.set(windowId, at);
    } else if (windows) {
      windows.delete(windowId);
      if (windows.size === 0) this.users.delete(userId);
    }
  }

  /** A window closed. Whoever knows its id may say so. */
  end(windowId: string): void {
    for (const [userId, windows] of this.users) {
      if (windows.delete(windowId) && windows.size === 0) {
        this.users.delete(userId);
      }
    }
  }

  isActive(userId: string, at: number): boolean {
    const windows = this.users.get(userId);
    if (!windows) return false;
    for (const [id, seen] of windows) {
      if (at - seen > this.silenceMs) windows.delete(id);
    }
    if (windows.size === 0) this.users.delete(userId);
    return windows.size > 0;
  }
}
