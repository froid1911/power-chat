/**
 * What the links in messages lead to. The Power Chat API is asked for many
 * messages at once, and the answers are kept while the page is open, so that
 * a channel one goes back to has its previews at once.
 */
import type { ChatMessage, LinkPreview, MessageLinks } from "./api.js";
import { linksIn } from "./links-in.js";

type Ask = (messageIds: string[]) => Promise<MessageLinks[] | null>;
type Entry = {
  content: string;
  previews: readonly LinkPreview[];
  /** How often it was asked for, or null once that is over. */
  asked: number | null;
};

const NONE: readonly LinkPreview[] = [];
/** Messages drawn together are asked for together. */
const GATHER_MS = 20;
/** Then again after these, while a site hasn't answered. */
const PAUSES_MS = [1500, 3000, 6000, 12_000];
const PER_REQUEST = 60;
const MAX_KEPT = 3000;

export type Previews = ReturnType<typeof createPreviews>;

export function createPreviews(ask: Ask) {
  const entries = new Map<string, Entry>();
  const listeners = new Set<() => void>();
  const queue = new Set<string>();
  let gathering = false;
  /** Whether the server can say anything at all. */
  let able = true;

  const tell = () => {
    for (const listener of listeners) listener();
  };

  const enqueue = (id: string) => {
    queue.add(id);
    if (gathering) return;
    gathering = true;
    setTimeout(() => {
      gathering = false;
      // The newest, which are drawn last, are the ones being looked at.
      const ids = [...queue].reverse();
      queue.clear();
      for (let i = 0; i < ids.length; i += PER_REQUEST) {
        void fetchThem(ids.slice(i, i + PER_REQUEST));
      }
    }, GATHER_MS);
  };

  async function fetchThem(ids: string[]): Promise<void> {
    const contents = ids.map((id) => entries.get(id)?.content);
    let answers: MessageLinks[] | null = [];
    let failed = false;
    try {
      answers = await ask(ids);
    } catch {
      failed = true;
    }
    if (!answers) {
      able = false;
      return;
    }
    const byId = new Map(answers.map((answer) => [answer.messageId, answer]));
    ids.forEach((id, i) => {
      const entry = entries.get(id);
      // Edited meanwhile, and asked for again.
      if (!entry || entry.content !== contents[i]) return;
      const answer = byId.get(id);
      if (answer) entry.previews = answer.previews;
      const pause = PAUSES_MS[entry.asked ?? 0];
      if ((failed || answer?.pending) && pause) {
        entry.asked = (entry.asked ?? 0) + 1;
        setTimeout(() => {
          if (entries.get(id) === entry) enqueue(id);
        }, pause);
      } else if (failed) {
        // The next time it is drawn, it is asked for again.
        entries.delete(id);
      } else {
        entry.asked = null;
      }
    });
    tell();
  }

  return {
    of: (messageId: string): readonly LinkPreview[] =>
      entries.get(messageId)?.previews ?? NONE,

    /** Sees to it that the previews of this text are there soon. */
    want(messageId: string, content: string): void {
      const known = entries.get(messageId);
      if (!able || known?.content === content) return;
      const links = new Set(linksIn(content));
      entries.delete(messageId);
      entries.set(messageId, {
        content,
        // After an edit, those of links that stayed don't go away meanwhile.
        previews: known?.previews.filter((p) => links.has(p.link)) ?? NONE,
        asked: 0,
      });
      for (const oldest of entries.keys()) {
        if (entries.size <= MAX_KEPT) break;
        entries.delete(oldest);
      }
      enqueue(messageId);
    },

    /** A message was changed or deleted: links to it show that. */
    changed(message: ChatMessage): void {
      let any = false;
      for (const entry of entries.values()) {
        if (!entry.previews.some((p) => p.message?.id === message.id)) continue;
        any = true;
        entry.previews = entry.previews.flatMap((preview) =>
          preview.message?.id !== message.id
            ? preview
            : message.deleted
              ? []
              : { ...preview, message },
        );
      }
      if (any) tell();
    },

    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

let kept: { key: string; previews: Previews } | null = null;

/** The previews of whoever is looking, whichever chat of theirs is open. */
export function previewsFor(key: string, ask: Ask): Previews {
  if (kept?.key !== key) kept = { key, previews: createPreviews(ask) };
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
