/**
 * The notifications that this device shows. Connect's push worker puts them
 * up, and can't take them down again; any open page of Connect can. And an
 * open page puts up its own: those lead back to its own tab.
 */
import { resolveUrlPathname } from "@powerhousedao/reactor-browser";

export type Notice = Pick<Notification, "tag" | "close">;

/** Those of this page, by tag. No other page can see them. */
const own = new Map<string, Notification>();
/** A click on one of them would lead nowhere without the page. */
const takeOwnDown = () => {
  for (const notice of own.values()) notice.close();
  own.clear();
};

/** The drive's icon, as the push worker shows it, or Connect's. */
async function iconOf(driveId: string | null): Promise<string> {
  try {
    const kept =
      driveId &&
      (await caches.match(
        resolveUrlPathname(`push/icons/${encodeURIComponent(driveId)}`),
      ));
    if (kept) return await kept.text();
  } catch {
    // None is kept here.
  }
  return resolveUrlPathname("pwa-192x192.png");
}

/**
 * Shows a notification from this page, in place of an earlier one with its
 * tag. False where the browser doesn't let a page do that.
 */
export async function putUp(notice: {
  tag: string;
  title: string;
  body: string;
  silent: boolean;
  driveId: string | null;
  onOpen: () => void;
}): Promise<boolean> {
  const { tag, title, body, silent, onOpen } = notice;
  if (
    typeof Notification === "undefined" ||
    Notification.permission !== "granted"
  ) {
    return false;
  }
  const icon = await iconOf(notice.driveId);
  // One that a push brought isn't replaced by its tag.
  for (const old of await fromWorkers().catch(() => [])) {
    if (old.tag === tag) old.close();
  }
  let made: Notification;
  try {
    const options: NotificationOptions & { renotify: boolean } = {
      tag,
      body,
      icon,
      silent,
      // Else it would replace the last one without a sign.
      renotify: true,
    };
    made = new Notification(title, options);
  } catch {
    // Android: only a worker may.
    return false;
  }
  own.set(tag, made);
  window.addEventListener("pagehide", takeOwnDown);
  made.addEventListener("click", () => {
    window.focus();
    made.close();
    onOpen();
  });
  made.addEventListener("close", () => {
    if (own.get(tag) === made) own.delete(tag);
  });
  return true;
}

const shown = async (): Promise<Notice[]> => [
  ...own.values(),
  // Where the workers can't be asked, the page still knows its own.
  ...(await fromWorkers().catch(() => [])),
];

async function fromWorkers(): Promise<Notice[]> {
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
  const notices = await shown();
  return notices.some((notice) => notice.tag === tag);
}

/** Takes down the notifications with this tag. */
export async function takeDown(tag: string): Promise<void> {
  const notices = await shown();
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

/**
 * What this window marked as read, until the server knows of it: a count that
 * was asked for before then may still have it, and would bring the number back
 * that the person has just seen go.
 */
export function createMarks() {
  const marks = new Map<string, { open: number; knownAt: number }>();
  /** What happened when, by its place in line: a clock has two in one moment. */
  let last = 0;
  return {
    /** To be called as a question is asked: its place in line. */
    ask: (): number => ++last,
    /** Read here just now; `sent` settles when the server has noted it. */
    note(id: string, sent: Promise<unknown>): void {
      const mark = marks.get(id) ?? { open: 0, knownAt: 0 };
      marks.set(id, mark);
      mark.open++;
      void sent
        .then(
          () => (mark.knownAt = ++last),
          () => undefined, // Then the server is right to count it.
        )
        .finally(() => mark.open--);
    },
    /** Whether the answer to that question may not know yet that it was read. */
    isNewerThan(asked: number, id: string): boolean {
      const mark = marks.get(id);
      return !!mark && (mark.open > 0 || mark.knownAt > asked);
    },
  };
}
