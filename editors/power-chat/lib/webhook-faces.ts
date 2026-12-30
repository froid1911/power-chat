/**
 * How the webhooks of the open chats look: their pictures, for their messages,
 * and their names, for their reactions.
 * A chat is asked once when it opens, and again when something about it
 * changed or a webhook writes that nobody has heard of.
 */
import type { ChatApi, WebhookFace } from "./api.js";
import { isPicture, isWebhook } from "./webhooks.js";

/** Several changes at once are one question. */
const GATHER_MS = 300;

export type KnownWebhooks = ReadonlyMap<string, WebhookFace>;

export class WebhookFaces {
  private all: KnownWebhooks = new Map();
  private readonly listeners = new Set<() => void>();
  private readonly watchers = new Map<string, Set<() => void>>();
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Not known even after asking: such a one is no reason to ask again. */
  private readonly unknown = new Set<string>();
  private asked = 0;
  /** The newest question about each chat that was answered. */
  private readonly answered = new Map<string, number>();

  constructor(
    private readonly read: (serverId: string) => Promise<WebhookFace[]>,
  ) {}

  /** A webhook's picture; null without one, undefined until that is known. */
  of(authorId: string): string | null | undefined {
    return this.all.get(authorId)?.picture;
  }

  /** Every webhook that is known; the same object until one changes. */
  readonly known = (): KnownWebhooks => this.all;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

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
    const nth = ++this.asked;
    const faces = await this.read(serverId).catch(() => null);
    if (!faces) return this.unknown.clear();
    // A newer answer overtook this one.
    if (nth < (this.answered.get(serverId) ?? 0)) return;
    this.answered.set(serverId, nth);
    this.learn(faces);
  }

  private learn(faces: readonly WebhookFace[]): void {
    const now = new Map(this.all);
    const redrawn: string[] = [];
    let changed = false;
    for (const { id, name, color, picture } of faces) {
      const face = {
        id,
        name,
        color,
        picture: isPicture(picture) ? picture : null,
      };
      const before = now.get(id);
      if (JSON.stringify(before) === JSON.stringify(face)) continue;
      now.set(id, face);
      changed = true;
      if (before?.picture !== face.picture) redrawn.push(id);
    }
    if (!changed) return;
    this.all = now;
    for (const id of redrawn)
      for (const tell of this.watchers.get(id) ?? []) tell();
    for (const tell of [...this.listeners]) tell();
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

  /** Someone wrote or reacted: if that is a webhook nobody has heard of, it asks. */
  heard(serverId: string, authorId: string): void {
    if (!isWebhook(authorId) || this.all.has(authorId)) return;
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
