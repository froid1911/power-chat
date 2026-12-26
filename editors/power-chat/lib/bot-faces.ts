/**
 * The bots of the open chats as everyone sees them: picture, purpose, whether
 * they are awake, and where they are. A chat is asked once when it opens, and
 * again when something about it changed.
 */
import type { BotFace, ChatApi } from "./api.js";
import { isBot } from "./bots.js";
import { isPicture } from "./webhooks.js";

/** Several changes at once are one question. */
const GATHER_MS = 300;

export type Faces = ReadonlyMap<string, BotFace>;
const NONE: Faces = new Map();

export class BotFaces {
  /** By chat, and in it by member id. */
  private readonly chats = new Map<string, Faces>();
  private all: Faces = NONE;
  private readonly listeners = new Set<() => void>();
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly asked = new Map<string, number>();

  constructor(
    private readonly read: (serverId: string) => Promise<BotFace[]>,
  ) {}

  /** Every bot that is known; the same object until one of them changes. */
  readonly known = (): Faces => this.all;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  /** A bot's picture; null without one, undefined until that is known. */
  pictureOf(memberId: string): string | null | undefined {
    const face = this.all.get(memberId);
    return face && (isPicture(face.picture) ? face.picture : null);
  }

  /** Asks for those of one chat. Without an answer, what was known stays. */
  async look(serverId: string): Promise<void> {
    const nth = (this.asked.get(serverId) ?? 0) + 1;
    this.asked.set(serverId, nth);
    const faces = await this.read(serverId).catch(() => null);
    // A newer question will say it better.
    if (!faces || this.asked.get(serverId) !== nth) return;
    const before = this.chats.get(serverId);
    if (JSON.stringify([...(before?.values() ?? [])]) === JSON.stringify(faces))
      return;
    this.chats.set(serverId, new Map(faces.map((face) => [face.id, face])));
    this.all = new Map([...this.chats.values()].flatMap((chat) => [...chat]));
    for (const listener of [...this.listeners]) listener();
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
}

const stores = new Map<string, BotFaces>();

/** One store for all chats of a person: a bot looks the same in each. */
export function botFacesFor(api: ChatApi): BotFaces {
  const key = `${api.graphqlBase}|${api.viewerId ?? ""}`;
  let faces = stores.get(key);
  if (!faces) {
    faces = new BotFaces((serverId) => api.botFaces(serverId));
    stores.set(key, faces);
  }
  return faces;
}

/** A chat's members without its bots. */
export const peopleAmong = <T extends { id: string }>(
  members: readonly T[],
): T[] => members.filter((member) => !isBot(member.id));
