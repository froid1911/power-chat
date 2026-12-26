/**
 * How the webhooks of the open chats look: their pictures, for their messages.
 * A chat is asked once when it opens, and again when something about it
 * changed or a webhook writes that nobody has heard of.
 */
import type { ChatApi, WebhookFace } from "./api.js";
import { isPicture, isWebhook } from "./webhooks.js";

/** Several changes at once are one question. */
const GATHER_MS = 300;

export class WebhookFaces {
  private readonly known = new Map<string, string | null>();
  private readonly watchers = new Map<string, Set<() => void>>();
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Not known even after asking: such a one is no reason to ask again. */
  private readonly unknown = new Set<string>();

  constructor(
    private readonly read: (serverId: string) => Promise<WebhookFace[]>,
  ) {}

  /** A webhook's picture; null without one, undefined until that is known. */
  of(authorId: string): string | null | undefined {
    return this.known.get(authorId);
  }

  watch(authorId: string, changed: () => void): () => void {
    const watchers = this.watchers.get(authorId) ?? new Set();
    this.watchers.set(authorId, watchers.add(changed));
    return () => {
      watchers.delete(changed);
      if (watchers.size === 0) this.watchers.delete(authorId);
    };
  }

  /** Asks for those of one chat. Without an answer, initials do. */
  async look(serverId: string): Promise<void> {
    const faces = await this.read(serverId).catch(() => null);
    if (!faces) this.unknown.clear();
    for (const { id, picture } of faces ?? []) {
      const shown = isPicture(picture) ? picture : null;
      if (this.known.has(id) && this.known.get(id) === shown) continue;
      this.known.set(id, shown);
      for (const changed of this.watchers.get(id) ?? []) changed();
    }
  }

  /** Asks again, in a moment. */
  lookSoon(serverId: string, withinMs = GATHER_MS): void {
    if (this.timers.has(serverId)) return;
    this.timers.set(
      serverId,
      setTimeout(() => {
        this.timers.delete(serverId);
        void this.look(serverId);
      }, withinMs),
    );
  }

  /** Someone wrote: if that is a webhook nobody has heard of, it asks. */
  heard(serverId: string, authorId: string): void {
    if (!isWebhook(authorId) || this.known.has(authorId)) return;
    if (this.unknown.has(authorId)) return;
    this.unknown.add(authorId);
    this.lookSoon(serverId);
  }
}

const all = new Map<string, WebhookFaces>();

/**
 * The faces as one person gets them. One store for all their chats: a
 * conversation can link to a message in the chat beside it.
 */
export function facesFor(api: ChatApi): WebhookFaces {
  const key = `${api.graphqlBase}|${api.viewerId ?? ""}`;
  let faces = all.get(key);
  if (!faces) {
    faces = new WebhookFaces((serverId) => api.webhookFaces(serverId));
    all.set(key, faces);
  }
  return faces;
}
