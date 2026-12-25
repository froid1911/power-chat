/**
 * The notifications that this device shows. Connect's push worker puts them
 * up, and can't take them down again; any open page of Connect can.
 */
export type Notice = Pick<Notification, "tag" | "close">;

async function shown(): Promise<Notice[]> {
  if (
    typeof Notification === "undefined" ||
    Notification.permission !== "granted" ||
    !("serviceWorker" in navigator)
  ) {
    return [];
  }
  // Each push key has a worker of its own, beside Connect's main one.
  const workers = await navigator.serviceWorker.getRegistrations();
  const lists = await Promise.all(workers.map((w) => w.getNotifications()));
  return lists.flat();
}

/** Whether a notification with this tag is on the screen. */
export async function isShown(tag: string): Promise<boolean> {
  const notices = await shown().catch(() => []);
  return notices.some((notice) => notice.tag === tag);
}

/** Takes down the notifications with this tag. */
export async function takeDown(tag: string): Promise<void> {
  const notices = await shown().catch(() => []);
  for (const notice of notices) if (notice.tag === tag) notice.close();
}

/**
 * Asks what is unread, and takes down the notifications of what isn't: it was
 * read here, or on another device. Only those that were up before it asked,
 * since the answer may not know the message of a newer one.
 */
export async function askTidily<T>(
  ask: () => Promise<T>,
  isRead: (answer: T, tag: string) => boolean,
  shownNow: () => Promise<Notice[]> = shown,
): Promise<T> {
  const notices = await shownNow().catch(() => []);
  const answer = await ask();
  for (const notice of notices) if (isRead(answer, notice.tag)) notice.close();
  return answer;
}

/** How the stores keep them in step with what is read. */
export type Notices = {
  takeDown: typeof takeDown;
  askTidily: typeof askTidily;
};
export const notices: Notices = { takeDown, askTidily };
/** For stores without a browser around them. */
export const noNotices: Notices = {
  takeDown: () => Promise.resolve(),
  askTidily: (ask) => ask(),
};

/** The server tells every device of a read, also the one that read. */
const OWN_READ_MS = 2_000;

/** Remembers what this window read just now: hearing of it is no news. */
export function createOwnReads() {
  const times = new Map<string, number>();
  return {
    note(channelId: string): void {
      times.set(channelId, Date.now());
    },
    has(channelId: string): boolean {
      return Date.now() - (times.get(channelId) ?? 0) < OWN_READ_MS;
    },
  };
}
