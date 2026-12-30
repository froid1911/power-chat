/**
 * What the links in messages lead to. The Power Chat API is asked for many
 * messages at once, and the answers are kept while the page is open, so that
 * a channel one goes back to has its previews at once.
 *
 * Closing one and putting it back happen here too. What the server said is
 * never thrown away for that: a closed preview is hidden, and what is kept
 * shows it again at once when closing didn't work, or when it is put back.
 */
import type {
  ChatEvent,
  ChatMessage,
  LinkPreview,
  MessageLinks,
} from "./api.js";
import { isBot } from "./bot-ids.js";
import { isCallNote } from "./call-note.js";
import { gifOf } from "./files.js";
import { linksIn } from "./links-in.js";

type Ask = (messageIds: string[]) => Promise<MessageLinks[] | null>;
/**
 * Closes a preview on the server, or puts it back. Says whether that changed
 * anything there, or null when the server can't do it at all.
 */
type Change = (
  messageId: string,
  link: string,
  closed: boolean,
) => Promise<boolean | null>;

/** What is said under a message's previews once one of them was closed. */
export type ClosedNote = {
  link: string;
  /**
   * "closed": it is. "failed": that didn't work, as far as one can tell.
   * "refused": the server said why not. "unable": this one can't do it.
   */
  state: "closed" | "failed" | "refused" | "unable";
  /** The server's own words, when it refused. */
  said?: string;
  /**
   * What can be done about it: put the preview back, or close it once more
   * where that didn't work and it shows again.
   */
  offers: "undo" | "retry" | null;
};

type Heard = Pick<ChatEvent, "kind" | "messageId" | "message">;
type Linking = Pick<
  ChatMessage,
  "id" | "content" | "deleted" | "pending" | "failed"
> & { authorId?: string };

/** Whether a message shows what it links to, as it stands now. */
export const showsLinks = (message: Linking): boolean =>
  // What a bot writes may be made up, and so may an address in it.
  !isBot(message.authorId ?? "") &&
  !message.deleted &&
  !message.pending &&
  !message.failed &&
  !isCallNote(message.id) &&
  !gifOf(message.content) &&
  linksIn(message.content).length > 0;

/** What a preview is called where only its name is said, as on its ×. */
export function previewName(
  { message, title, author, site, link }: LinkPreview,
  nameOf: (userId: string, fallback: string) => string,
): string {
  if (message) {
    return `the message from ${nameOf(message.authorId, message.authorName)}`;
  }
  if (title) return title;
  // Nobody wants a whole address read out.
  if (author) return `the post from ${author}`;
  return site ?? link;
}

/** A preview closed or put back in this window. */
type Local = {
  closed: boolean;
  /** As it looked, to show it again without asking. */
  preview: LinkPreview;
  /** When the server took it, by the store's count; null until then. */
  doneAt: number | null;
  /** What held for the link before, which holds again if this fails. */
  before: Local | undefined;
  /** A close before it failed here, but may have reached the server. */
  mayBeClosed?: boolean;
};

type Entry = {
  content: string;
  /** The server's last word. */
  said: readonly LinkPreview[];
  /** What was done here, by link, for as long as `said` may not know it. */
  local: Map<string, Local>;
  /** What is shown: `said`, with what was done here. */
  shown: readonly LinkPreview[];
  /** How often in a row it was asked for, or null once that is over. */
  asked: number | null;
  retry: ReturnType<typeof setTimeout> | undefined;
  /** A request for it is under way. */
  flying: boolean;
  /** Something changed while it was: its answer may be from before. */
  again: boolean;
  /** Something may have: its answer counts, and it is asked for once more. */
  recheck: boolean;
  /** Whether `said` is as new as the last that was heard of the message. */
  fresh: boolean;
  /** How many rows show it. */
  drawn: number;
  note: ClosedNote | null;
  /** The last that was done here, which the note is about. */
  last: Local | undefined;
  /**
   * That was an Undo that failed, after a close that may have arrived. The
   * preview shows, and only the server knows whether it is closed.
   */
  unsure: boolean;
  timer: ReturnType<typeof setTimeout> | undefined;
  /** The note stays while someone points at it or has the focus in it. */
  held: boolean;
  /** Changes reach the server one after the other. */
  chain: Promise<unknown>;
  /** A change of this window on its way, and whether its event has come. */
  sending: { heard: boolean } | null;
  /** Until when the events of its changes that were answered may come. */
  owed: number[];
};

const NONE: readonly LinkPreview[] = [];
/** Messages drawn together are asked for together. */
const GATHER_MS = 20;
/** Then again after these, while a site hasn't answered. */
const PAUSES_MS = [1500, 3000, 6000, 12_000];
const PER_REQUEST = 60;
const MAX_KEPT = 3000;
/** How long a closed preview can be put back. */
export const UNDO_MS = 8000;
/** The event of a change comes about when its answer does, or not at all. */
const ECHO_MS = 3000;
/** Refusals that are written for whoever closes a preview. */
const SAID = new Set(["TOO_MANY_PREVIEWS", "PREVIEW_NOT_FOUND"]);

const alike = (a: LinkPreview, b: LinkPreview) =>
  JSON.stringify(a) === JSON.stringify(b);

export type Previews = ReturnType<typeof createPreviews>;

/**
 * `can.close` is whether the server closes previews at all. It is found out
 * with the first try, and is shared by everyone on the same Switchboard.
 */
export function createPreviews(
  ask: Ask,
  change: Change = () => Promise.resolve(null),
  can: { close: boolean } = { close: true },
) {
  const entries = new Map<string, Entry>();
  const listeners = new Set<() => void>();
  const queue = new Set<string>();
  let gathering = false;
  /** Whether the server can say anything at all. */
  let able = true;
  /** Counts requests and changes, to tell which came first. */
  let clock = 0;

  const tell = () => {
    for (const listener of listeners) listener();
  };

  /** What to show: the server's word, with what was done here. */
  const settle = (entry: Entry): boolean => {
    const order = linksIn(entry.content);
    const place = (link: string) => {
      const at = order.indexOf(link);
      return at < 0 ? order.length : at;
    };
    const list = entry.said.filter(
      ({ link }) => entry.local.get(link)?.closed !== true,
    );
    for (const [link, { closed, preview }] of entry.local) {
      if (closed || list.some((shown) => shown.link === link)) continue;
      // Back where it was among the others.
      const next = list.findIndex((shown) => place(shown.link) > place(link));
      list.splice(next < 0 ? list.length : next, 0, preview);
    }
    const same =
      list.length === entry.shown.length &&
      list.every((preview, i) => preview === entry.shown[i]);
    if (!same) entry.shown = list;
    return !same;
  };

  const enqueue = (id: string) => {
    const entry = entries.get(id);
    if (!entry || !able) return;
    clearTimeout(entry.retry);
    entry.retry = undefined;
    if (entry.flying) {
      // One at a time: of two answers nobody could tell the newer. The one
      // under way may be from before, so it is asked again once it is here.
      entry.again = true;
      return;
    }
    queue.add(id);
    if (gathering) return;
    gathering = true;
    setTimeout(() => {
      gathering = false;
      // The newest, which are drawn last, are the ones being looked at.
      const ids = [...queue].reverse().filter((queued) => entries.has(queued));
      queue.clear();
      for (let i = 0; i < ids.length; i += PER_REQUEST) {
        void fetchThem(ids.slice(i, i + PER_REQUEST));
      }
    }, GATHER_MS);
  };

  /** Asks anew, now if it is on screen, or else when it next is. */
  const refresh = (id: string, entry: Entry) => {
    entry.asked = 0;
    entry.fresh = false;
    if (entry.drawn > 0) enqueue(id);
  };

  async function fetchThem(ids: string[]): Promise<void> {
    const sentAt = ++clock;
    const sent = ids.map((id) => entries.get(id));
    for (const entry of sent) {
      if (!entry) continue;
      entry.flying = true;
      entry.fresh = true;
    }
    let answers: MessageLinks[] | null = [];
    let failed = false;
    try {
      answers = await ask(ids);
    } catch {
      failed = true;
    }
    for (const entry of sent) if (entry) entry.flying = false;
    if (!answers) {
      able = false;
      return;
    }
    const byId = new Map(answers.map((answer) => [answer.messageId, answer]));
    let any = false;
    for (const [i, id] of ids.entries()) {
      const entry = sent[i];
      // Forgotten meanwhile.
      if (!entry || entries.get(id) !== entry) continue;
      if (entry.again) {
        // Edited, or closed somewhere, since this was asked: the answer may
        // be from before, and isn't looked at.
        entry.again = false;
        entry.recheck = false;
        enqueue(id);
        continue;
      }
      const answer = failed ? undefined : byId.get(id);
      if (answer) {
        const before = entry.said;
        entry.said = answer.previews.map(
          (preview) =>
            before.find(
              (old) => old.link === preview.link && alike(old, preview),
            ) ?? preview,
        );
        // What was done here before this was asked is in the answer.
        for (const [link, local] of entry.local) {
          if (local.doneAt !== null && local.doneAt < sentAt) {
            entry.local.delete(link);
          }
        }
        if (settle(entry)) any = true;
        if (inStep(entry, answer.pending)) any = true;
      }
      if (entry.recheck) {
        entry.recheck = false;
        refresh(id, entry);
        continue;
      }
      if (!failed && !answer?.pending) {
        entry.asked = null;
        continue;
      }
      const pause = PAUSES_MS[entry.asked ?? 0];
      if (pause) {
        entry.asked = (entry.asked ?? 0) + 1;
        entry.retry = setTimeout(() => {
          entry.retry = undefined;
          if (entries.get(id) === entry) enqueue(id);
        }, pause);
      } else {
        // Enough for now. What was known stays; it is asked for again when
        // it is next drawn, or the connection is back.
        entry.asked = null;
        entry.fresh = false;
      }
    }
    if (any) tell();
  }

  const keep = (entry: Entry) => {
    entry.timer = setTimeout(() => {
      entry.timer = undefined;
      entry.note = null;
      tell();
    }, UNDO_MS);
  };

  const note = (entry: Entry, to: ClosedNote | null) => {
    clearTimeout(entry.timer);
    entry.timer = undefined;
    entry.note = to;
    // The note that was pointed at is gone with its text.
    if (!to) entry.held = false;
    else if (!entry.held) keep(entry);
  };

  /**
   * The note says what holds, also when the server's word came as a surprise:
   * a change that seemed to fail has arrived after all, as when only its
   * answer was lost, or what was closed here was put back in another window.
   */
  const inStep = (entry: Entry, pending: boolean): boolean => {
    const { note: told, last } = entry;
    if (entry.unsure && last) {
      const { link } = last.preview;
      const isThere = entry.said.some((one) => one.link === link);
      // Not there yet isn't closed.
      if (!isThere && pending) return false;
      entry.unsure = false;
      if (isThere) return false;
      note(entry, { link, state: "closed", offers: "undo" });
      return true;
    }
    if (!told || !last) return false;
    const there = ({ link }: LinkPreview) => link === told.link;
    if (told.state === "closed" && entry.shown.some(there)) {
      note(entry, null);
      return true;
    }
    if (told.state !== "failed" || entry.said.some(there) === last.closed) {
      return false;
    }
    note(
      entry,
      last.closed ? { ...told, state: "closed", offers: "undo" } : null,
    );
    return true;
  };

  /** What the server says to whoever closes a preview, if it refused. */
  const refusal = (error: unknown) => {
    const { code, message } = (error ?? {}) as {
      code?: unknown;
      message?: unknown;
    };
    return typeof code === "string" &&
      SAID.has(code) &&
      typeof message === "string"
      ? { code, said: message }
      : null;
  };

  /** Takes a change of this window to the server, after those before it. */
  const send = (id: string, entry: Entry, link: string, mine: Local) => {
    /** As it was before, when the server didn't take it. */
    const back = (to: ClosedNote) => {
      if (entry.local.get(link) === mine) {
        if (mine.before) entry.local.set(link, mine.before);
        else entry.local.delete(link);
      }
      // One that came after it goes back to what held before both.
      for (let one = entry.local.get(link); one; one = one.before) {
        if (one.before !== mine) continue;
        one.before = mine.before;
        one.mayBeClosed =
          mine.mayBeClosed || (mine.closed && to.state === "failed");
      }
      settle(entry);
      // An earlier one that fails leaves a later one its note, and its Undo.
      if (entry.last === mine) {
        const isShown = entry.shown.some((shown) => shown.link === link);
        const isFine = !mine.closed && isShown;
        note(entry, isFine ? null : to);
        entry.unsure = isFine && mine.mayBeClosed === true;
      }
      if (mine.mayBeClosed) refresh(id, entry);
      tell();
    };
    const before = entry.chain;
    entry.chain = (async () => {
      await before;
      const sending = { heard: false };
      entry.sending = sending;
      let changed: boolean | null = null;
      let error: unknown;
      try {
        changed = await change(id, link, mine.closed);
      } catch (thrown) {
        error = thrown ?? new Error("failed");
      }
      entry.sending = null;
      if (changed) {
        mine.doneAt = ++clock;
        // Its event is this window's own, and says nothing new.
        if (!sending.heard) entry.owed.push(Date.now() + ECHO_MS);
        return;
      }
      // No event of this change comes. If one came, it was about another,
      // or about this one after all: only the server knows what holds.
      if (sending.heard) refresh(id, entry);
      if (changed === false) {
        mine.doneAt = ++clock;
        return;
      }
      if (!error) {
        can.close = false;
        back({ link, state: "unable", offers: null });
        return;
      }
      const refused = refusal(error);
      back(
        refused
          ? {
              link,
              state: "refused",
              said: refused.said,
              // Putting it back can be tried again in a moment.
              offers:
                !mine.closed && refused.code === "TOO_MANY_PREVIEWS"
                  ? "undo"
                  : null,
            }
          : // Safe also if the server took it and only its answer got lost.
            { link, state: "failed", offers: mine.closed ? "retry" : "undo" },
      );
    })().catch(() => undefined);
  };

  /** Closes a preview or puts it back, here at once and then on the server. */
  const act = (
    id: string,
    entry: Entry,
    link: string,
    preview: LinkPreview,
    closed: boolean,
  ) => {
    const before = entry.local.get(link);
    const mine: Local = { closed, preview, doneAt: null, before };
    entry.local.set(link, mine);
    entry.last = mine;
    entry.unsure = false;
    settle(entry);
    note(entry, closed ? { link, state: "closed", offers: "undo" } : null);
    tell();
    send(id, entry, link, mine);
  };

  /**
   * The server says that a preview of this message was closed or put back.
   * It is asked what holds now, unless this window did that itself.
   */
  const heard = (messageId: string): void => {
    const entry = entries.get(messageId);
    if (!entry) return;
    // The events of its own changes come in the order of the changes:
    // first those of changes already answered, then that of the one on
    // its way.
    const now = Date.now();
    entry.owed = entry.owed.filter((until) => now < until);
    if (entry.owed.length > 0) {
      entry.owed.shift();
      return;
    }
    const { sending } = entry;
    if (sending && !sending.heard) {
      sending.heard = true;
      return;
    }
    refresh(messageId, entry);
  };

  /** A message was changed or deleted: links to it show that. */
  const changed = (message: ChatMessage): void => {
    const now = (preview: LinkPreview): LinkPreview | null =>
      preview.message?.id !== message.id
        ? preview
        : message.deleted
          ? null
          : { ...preview, message };
    const leads = (preview: LinkPreview) => preview.message?.id === message.id;
    let any = false;
    for (const entry of entries.values()) {
      const done = [
        ...entry.local.values(),
        ...(entry.last ? [entry.last] : []),
      ];
      if (!entry.said.some(leads) && !done.some((l) => leads(l.preview))) {
        continue;
      }
      any = true;
      entry.said = entry.said.flatMap((preview) => now(preview) ?? []);
      for (const local of done) {
        const preview = now(local.preview);
        if (preview) local.preview = preview;
      }
      if (message.deleted) {
        // What is gone can't be put back.
        for (const [link, local] of entry.local) {
          if (!local.closed && leads(local.preview)) entry.local.delete(link);
        }
        if (entry.last && leads(entry.last.preview)) {
          note(entry, null);
          entry.last = undefined;
        }
      }
      settle(entry);
    }
    if (any) tell();
  };

  return {
    of: (messageId: string): readonly LinkPreview[] =>
      entries.get(messageId)?.shown ?? NONE,

    /**
     * A row shows the previews of this text, until the returned call. They
     * are asked for unless they are known and nothing was heard since.
     */
    show(messageId: string, content: string): () => void {
      if (!able) return () => undefined;
      let entry = entries.get(messageId);
      if (!entry) {
        entry = {
          content,
          said: NONE,
          local: new Map(),
          shown: NONE,
          asked: 0,
          retry: undefined,
          flying: false,
          again: false,
          recheck: false,
          fresh: false,
          drawn: 0,
          note: null,
          last: undefined,
          unsure: false,
          timer: undefined,
          held: false,
          chain: Promise.resolve(),
          sending: null,
          owed: [],
        };
      } else if (entry.content !== content) {
        // After an edit, those of links that stayed don't go away meanwhile.
        const links = new Set(linksIn(content));
        entry.content = content;
        entry.said = entry.said.filter(({ link }) => links.has(link));
        for (const link of entry.local.keys()) {
          if (!links.has(link)) entry.local.delete(link);
        }
        if (entry.last && !links.has(entry.last.preview.link)) {
          note(entry, null);
          entry.last = undefined;
        }
        entry.asked = 0;
        entry.fresh = false;
        settle(entry);
        tell();
      }
      // The ones looked at last are kept longest.
      entries.delete(messageId);
      entries.set(messageId, entry);
      for (const [id, old] of entries) {
        if (entries.size <= MAX_KEPT) break;
        if (old.drawn > 0) continue;
        clearTimeout(old.retry);
        clearTimeout(old.timer);
        entries.delete(id);
      }
      entry.drawn += 1;
      if (!entry.fresh) enqueue(messageId);
      const shown = entry;
      let on = true;
      return () => {
        if (on) shown.drawn -= 1;
        on = false;
      };
    },

    /** Whether previews can be closed on this Switchboard. */
    closable: (): boolean => can.close,

    /** What to say under the previews of a message, if anything. */
    noteOf(message: Linking): ClosedNote | null {
      const said = entries.get(message.id)?.note;
      // Deleted, or its links edited away: there is nothing to say it about.
      return said && showsLinks(message) ? said : null;
    },

    /** Takes one away at once, and then tells the server. */
    close(messageId: string, link: string): void {
      const entry = entries.get(messageId);
      const preview = entry?.shown.find((shown) => shown.link === link);
      if (entry && preview && can.close) {
        act(messageId, entry, link, preview, true);
      }
    },

    /**
     * Does what the note offers: puts back the preview that it is about, at
     * once and as it was, or closes it once more.
     */
    follow(messageId: string): void {
      const entry = entries.get(messageId);
      if (!entry?.note?.offers || !entry.last) return;
      const { link, offers } = entry.note;
      act(messageId, entry, link, entry.last.preview, offers === "retry");
    },

    /** The note doesn't go away while it is pointed at or has the focus. */
    hold(messageId: string, held: boolean): void {
      const entry = entries.get(messageId);
      if (!entry?.note || entry.held === held) return;
      entry.held = held;
      clearTimeout(entry.timer);
      entry.timer = undefined;
      if (!held) keep(entry);
    },

    /** What happens in a chat, and may concern a preview. */
    hear({ kind, messageId, message }: Heard): void {
      if (message && kind !== "MESSAGE_CREATED") changed(message);
      if (kind === "PREVIEWS" && messageId) heard(messageId);
    },

    /**
     * Events may have been missed, as while the live stream was down or the
     * chat closed: what is on screen is asked for once more, together, and
     * the rest when it is next shown. What was known stays until then, and
     * an answer that is on its way is shown when it comes. After a break the
     * Switchboard may be a newer one, which has previews and can close them.
     */
    catchUp(afterBreak = false): void {
      if (afterBreak) able = true;
      if (afterBreak && !can.close) {
        can.close = true;
        tell();
      }
      for (const [id, entry] of entries) {
        if (entry.flying) entry.recheck = true;
        else refresh(id, entry);
      }
    },

    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

let kept: { key: string; previews: Previews } | null = null;
/** What each Switchboard was found able to do. */
const abilities = new Map<string, { close: boolean }>();

/**
 * The previews of whoever is looking on a Switchboard, whichever chat of
 * theirs is open.
 */
export function previewsFor(
  switchboard: string,
  userId: string,
  ask: Ask,
  change: Change,
): Previews {
  const key = `${switchboard}|${userId}`;
  if (kept?.key !== key) {
    let can = abilities.get(switchboard);
    if (!can) abilities.set(switchboard, (can = { close: true }));
    kept = { key, previews: createPreviews(ask, change, can) };
  }
  return kept.previews;
}

// ── X's own view of a post ────────────────────────────────────────────────

export const X_ORIGIN = "https://platform.twitter.com";

export const xPostUrl = (id: string) =>
  `${X_ORIGIN}/embed/Tweet.html?id=${encodeURIComponent(id)}&theme=dark&dnt=true&hideThread=true`;

/** How high the post in the frame is, in a message from it that says so. */
export function xPostHeight(data: unknown): number | null {
  const said = (data as { "twttr.embed"?: unknown } | null)?.["twttr.embed"] as
    | { method?: unknown; params?: Array<{ height?: unknown }> }
    | undefined;
  if (said?.method !== "twttr.private.resize") return null;
  const height = Number(said.params?.[0]?.height);
  return height > 0 && height < 4000 ? Math.ceil(height) : null;
}

// ── players ───────────────────────────────────────────────────────────────

/** Where a video plays inside the page, once someone asks for it. */
export function playerUrl({
  kind,
  id,
  start,
}: NonNullable<LinkPreview["player"]>): string | null {
  const [video, key] = id.split("/").map(encodeURIComponent);
  switch (kind) {
    case "YOUTUBE":
      return `https://www.youtube-nocookie.com/embed/${video}?autoplay=1&rel=0${start ? `&start=${start}` : ""}`;
    case "VIMEO":
      return `https://player.vimeo.com/video/${video}?autoplay=1&dnt=1${key ? `&h=${key}` : ""}`;
    case "LOOM":
      return `https://www.loom.com/embed/${video}?autoplay=1`;
    default:
      return null;
  }
}
