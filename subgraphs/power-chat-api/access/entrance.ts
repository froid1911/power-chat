/**
 * The door in front of every GraphQL call: whether a ban keeps the caller out
 * of the chat that the call names, or out of Power Chat as a whole. Who is
 * banned where is kept in lockout.ts.
 */
import type { Context, Subgraph } from "@powerhousedao/reactor-api";
import { isBotMember } from "../bots/index.js";
import type { ChatEvent } from "../bus.js";
import { isMissingTable } from "../core/documents.js";
import type { Tables } from "../core/tables.js";
import { now } from "../core/time.js";
import { banned, claimedIn, type Lockouts } from "../lockout.js";
import type { Callers } from "./callers.js";

/** What {@link Entrance} needs of the rest of the chat. */
export type EntranceDeps = {
  readonly clientsOf: Subgraph["clientsOf"];
  readonly tables: Pick<Tables, "index">;
  readonly callers: Pick<Callers, "actor">;
  readonly lockouts: Pick<Lockouts, "bannedIn" | "shutOut" | "shutOutAmong">;
};

/** Stands in front of every call. */
export class Entrance {
  constructor(private readonly deps: EntranceDeps) {}

  /** Every chat server on this Switchboard, as the index lists them. */
  async chats(driveId?: string): Promise<string[]> {
    try {
      let rows = this.deps.tables
        .index()
        .selectFrom("servers")
        .select("document_id");
      if (driveId) rows = rows.where("drive_id", "=", driveId);
      return (await rows.execute()).map((row) => row.document_id);
    } catch (error) {
      // Before the first chat there is no index, and no chat.
      if (isMissingTable(error)) return [];
      throw error;
    }
  }

  /**
   * The door in front of every call: refuses a caller whom a ban keeps from
   * the chat or conversation the call names, or, where it names none, from
   * Power Chat as a whole. Nearly everyone is banned nowhere, and passes on
   * a look into a list that is kept in memory.
   */
  async letIn(request: Context, args: unknown, call = ""): Promise<void> {
    const person = this.deps.callers.actor(request, claimedIn(args));
    if (!(await this.deps.lockouts.bannedIn(person))) return;
    const given = (args ?? {}) as Record<string, unknown>;
    const places: Array<string | undefined> = [
      given.serverId,
      given.conversationId,
    ].filter((place): place is string => typeof place === "string" && !!place);
    if (typeof given.driveId === "string" && given.driveId) {
      // A drive stands for the chat in it.
      const read = this.deps.clientsOf(undefined).read;
      const driveId = await read
        .resolveIdOrSlug(given.driveId)
        .catch(() => given.driveId as string);
      const there = await this.chats(driveId);
      // Another app's drive, or a name mistyped: no chat there bans anyone.
      if (there.length === 0 && call === "powerChatBanned") return;
      places.push(...there);
    }
    if (places.length === 0) places.push(undefined);
    for (const place of places) {
      if (await this.deps.lockouts.shutOut(person, place)) throw banned();
    }
  }

  /** Whom a call rings: the others in the conversation, but for whom a ban shuts out of it. */
  async toRing(people: string[], caller: string): Promise<string[]> {
    const out = await this.deps.lockouts.shutOutAmong(people);
    return people.filter(
      (id) => id !== caller && !out.has(id) && !isBotMember(id),
    );
  }

  /** What a live line says before it ends for someone banned meanwhile. */
  lastWord(args: unknown): ChatEvent {
    const { serverId } = (args ?? {}) as { serverId?: string };
    return {
      // Their app asks again at this, and is told that they are banned.
      kind: serverId ? "SERVER_UPDATED" : "CONVERSATION_UPDATED",
      serverId: serverId ?? "",
      at: now(),
    };
  }
}
