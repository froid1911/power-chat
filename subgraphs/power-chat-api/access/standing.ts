/**
 * What follows from a ban, and from its end, in all that is open just now:
 * calls, voice rooms, live lines, and the grants on conversations. And who
 * uses which chat, as a ban goes by it.
 */
import type { Subgraph } from "@powerhousedao/reactor-api";
import { publish } from "../bus.js";
import { conversationsOf } from "../conversations.js";
import { cache, channelKey, online, withLock } from "../core/cache.js";
import { isMissingTable } from "../core/documents.js";
import { changed, serverUpdated } from "../core/events.js";
import type { Tables } from "../core/tables.js";
import { now } from "../core/time.js";
import type { Lockouts } from "../lockout.js";
import { type Door, everyBan, noteGrantsDue } from "../moderation.js";
import { firstSeen, noteWriters } from "../reads.js";
import type { Ringing } from "../rooms/ringing.js";
import type { VoiceRooms } from "../rooms/voice-rooms.js";
import type { ChannelGrants } from "./channel-grants.js";
import type { Entrance } from "./entrance.js";

/** After grants that couldn't follow a ban, or its end. */
const AGAIN_MS = 30_000;

/** What {@link Standing} needs of the rest of the chat. */
export type StandingDeps = {
  readonly clientsOf: Subgraph["clientsOf"];
  readonly documentPermissionService: Subgraph["documentPermissionService"];
  readonly tables: Pick<Tables, "index" | "moderation" | "reads">;
  readonly grants: Pick<ChannelGrants, "mirrorConversation">;
  readonly entrance: Pick<Entrance, "chats">;
  readonly voice: Pick<VoiceRooms, "checkVoice">;
  readonly ringing: Pick<Ringing, "calls">;
  readonly door: Pick<Door, "forget">;
  readonly lockouts: Pick<
    Lockouts,
    "bannedIn" | "bansAnyone" | "forget" | "shutOut"
  >;
};

/** Brings the chat in line with who is banned. */
export class Standing {
  constructor(private readonly deps: StandingDeps) {}

  /**
   * After a ban was set or lifted: what is open to them changes at once, in
   * every window and on every device. Their own live lines hear of it and end,
   * and so does what they were doing where the ban keeps them out, and only
   * there: in another chat, and with its people, nothing happens.
   */
  async standingChanged(
    serverId: string,
    userId: string,
    isBanned: boolean,
  ): Promise<void> {
    this.deps.door.forget(serverId);
    this.deps.lockouts.forget();
    // Wherever they have Power Chat open, it asks again. Theirs before all
    // else: many conversations take a moment.
    publish({
      kind: "CONVERSATION_UPDATED",
      serverId: "",
      only: userId,
      at: now(),
    });
    serverUpdated(serverId);
    if (isBanned) {
      online().gone(userId, serverId);
      try {
        for (const { id } of await this.theirs(userId)) {
          if (!(await this.deps.lockouts.shutOut(userId, id))) continue;
          // A call they are in is over for them, and nobody is ringing them.
          online().gone(userId, id);
          this.deps.ringing.calls.gone(userId, id);
        }
      } catch (error) {
        // The ban counts all the same: every call asks at the door.
        console.warn(
          `[power-chat] couldn't end a banned person's calls at once: ${(error as Error).message}`,
        );
      }
    }
    void this.deps.voice.checkVoice();
  }

  /** All conversations someone is in; none before the first chat. */
  private theirs(userId: string) {
    return conversationsOf(this.deps.tables.index(), userId, Infinity).catch(
      (error: unknown) => {
        if (isMissingTable(error)) return [];
        throw error;
      },
    );
  }

  /**
   * Before a ban ends: should the process end before their grants are back,
   * the next start sees to it. For a ban itself {@link catchUpWithBans} does,
   * so nothing is written there before access is taken away.
   */
  async noteTheirs(userId: string): Promise<void> {
    if (!this.deps.documentPermissionService) return;
    try {
      const theirs = await this.theirs(userId);
      await noteGrantsDue(
        await this.deps.tables.moderation(),
        theirs.map(({ id }) => ({ serverId: id, channelId: id })),
      );
    } catch (error) {
      console.warn(
        `[power-chat] couldn't note whose permissions change: ${(error as Error).message}`,
      );
    }
  }

  /**
   * Brings the documents of someone's conversations in line with their bans,
   * and tells the others in them. With many it takes a while: never while
   * others wait for a lock.
   */
  async mirrorTheirs(userId: string): Promise<void> {
    const read = this.deps.clientsOf(undefined).read;
    try {
      const rest = await this.theirs(userId);
      const some = async () => {
        for (let next = rest.pop(); next; next = rest.pop()) {
          const { id } = next;
          await withLock(`server:${id}`, () =>
            this.deps.grants.mirrorConversation(read, id, "power-chat"),
          );
          changed({
            kind: "CONVERSATION_UPDATED",
            serverId: next.id,
            also: [userId],
            at: now(),
          });
        }
      };
      await Promise.all(Array.from({ length: 6 }, some));
    } catch (error) {
      // The ban counts all the same: every call asks at the door.
      console.warn(
        `[power-chat] couldn't tell everyone of a ban at once: ${(error as Error).message}`,
      );
      // Past the API, the documents go by these grants alone.
      setTimeout(() => void this.mirrorTheirs(userId), AGAIN_MS).unref();
    }
  }

  /** Someone joined a chat. Banned from another, they have Power Chat again through this one. */
  async welcomed(userId: string): Promise<void> {
    if (!(await this.deps.lockouts.bannedIn(userId))) return;
    this.deps.lockouts.forget();
    void this.mirrorTheirs(userId);
  }

  /** Whoever wrote in a chat before {@link cameIn} noted everyone counts as well. */
  async noteWritersOf(serverId: string): Promise<void> {
    try {
      await noteWriters(
        this.deps.tables.index(),
        await this.deps.tables.reads(),
        serverId,
      );
    } catch (error) {
      console.warn(
        `[power-chat] couldn't look up who wrote in a chat: ${(error as Error).message}`,
      );
    }
  }

  /** Who was noted in which chat, so that it is written once. */
  private noted: Set<string> | undefined;

  /**
   * Notes that someone uses a chat, the first time they call the API there. A
   * ban goes by it (see lockout.ts), so every call to a chat comes by here:
   * an app that never joins, or never asks for unread counts, counts too.
   */
  async cameIn(userId: string, serverId: string): Promise<void> {
    const noted = (this.noted ??= new Set());
    const key = `${serverId} ${userId}`;
    if (!userId || noted.has(key)) return;
    try {
      const at = now();
      const since = await firstSeen(
        await this.deps.tables.reads(),
        userId,
        serverId,
        at,
      );
      if (noted.size > 50_000) noted.clear();
      noted.add(key);
      if (since !== at || !(await this.deps.lockouts.bansAnyone(serverId)))
        return;
      // Whoever is banned here is now out of their conversations with them.
      this.deps.lockouts.forget();
      void this.mirrorTheirs(userId);
    } catch (error) {
      console.warn(
        `[power-chat] couldn't note who uses a chat: ${(error as Error).message}`,
      );
    }
  }

  /**
   * After a start: whoever was banned before 1.17.0 could still read their
   * conversations' documents past the API. Those lists are the API's own and
   * follow within a minute; access to the drive is the administrator's, who
   * finds it in the list of bans.
   */
  async catchUpWithBans(): Promise<void> {
    try {
      const bans = await everyBan(await this.deps.tables.moderation());
      if (bans.length === 0) return;
      for (const id of await this.deps.entrance.chats())
        await this.noteWritersOf(id);
      this.deps.lockouts.forget();
      if (!this.deps.documentPermissionService) return;
      const again = (cache().mirrorAgain ??= new Map<
        string,
        { serverId: string; channelId: string }
      >());
      for (const userId of new Set(bans.map((ban) => ban.userId))) {
        for (const { id } of await this.theirs(userId)) {
          again.set(channelKey(id, id), { serverId: id, channelId: id });
        }
      }
    } catch (error) {
      console.warn(
        `[power-chat] couldn't look after earlier bans: ${(error as Error).message}`,
      );
    }
  }
}
