/**
 * What people are called: the names Renown has for signed-in callers, how a
 * server's members follow them, and the names that people had before.
 */
import type { Context, Subgraph } from "@powerhousedao/reactor-api";
import { ChatServer } from "../../../document-models/chat-server/index.js";
import { RENOWN_ADDRESS } from "../access/addresses.js";
import type { Callers } from "../access/callers.js";
import { withLock } from "../core/cache.js";
import { outcomesOf } from "../core/documents.js";
import { changed, serverUpdated } from "../core/events.js";
import type { OwnWriter } from "../core/own-writer.js";
import type { Tables } from "../core/tables.js";
import { now } from "../core/time.js";
import type { Changing, Reads } from "../core/types.js";
import type { ServerState } from "../permissions.js";
import type { Servers } from "../places/servers.js";
import { ProfileBook } from "../profile-book.js";
import { formerNames, rememberName } from "../profile-store.js";
import {
  addressName,
  freeName,
  RenownSource,
  renownUrl,
  shownName,
  TakenNames,
} from "../renown.js";

/** What {@link Names} needs of the rest of the chat. */
export type NamesDeps = {
  readonly clientsOf: Subgraph["clientsOf"];
  readonly tables: Pick<Tables, "profiles">;
  readonly callers: Pick<Callers, "checksIdentity" | "vouched">;
  readonly servers: Pick<Servers, "loadServer">;
  readonly ownWriter: Pick<OwnWriter, "unasked">;
  /** Their conversations take the new name over. */
  readonly renameInConversations: (
    clients: Changing,
    serverId: string,
    userId: string,
  ) => Promise<void>;
};

/** Knows people's names, and keeps the servers' members in step with Renown. */
export class Names {
  constructor(private readonly deps: NamesDeps) {}

  readonly book = new ProfileBook(
    () => this.deps.tables.profiles(),
    new RenownSource(renownUrl()),
  );

  /** The members of a server or conversation whom Renown can know. */
  private atRenown(state: ServerState): string[] {
    if (!this.deps.callers.checksIdentity()) return [];
    return state.members
      .map((member) => member.id)
      .filter((id) => RENOWN_ADDRESS.test(id));
  }

  /**
   * How to show the caller: a signed-in one as the server knows them,
   * whatever the app says; a guest as they say.
   */
  async shownAs(
    request: Context,
    serverId: string,
    actor: string,
    claimed: { name: string; color?: string | null },
    read: Reads = request.clients.read,
  ): Promise<{ name: string; color: string | null }> {
    const color = claimed.color ?? null;
    if (!this.deps.callers.vouched(request))
      return { name: claimed.name, color };
    const { state } = await this.deps.servers.loadServer(read, serverId);
    const member = state.members.find((m) => m.id === actor);
    return member
      ? { name: member.name, color: member.avatarColor ?? null }
      : { name: addressName(state, actor), color };
  }

  /**
   * What someone who isn't a member yet will be called, once the members are
   * known: their name at Renown; else, when Renown says they have none, the
   * one they chose; else their short address. Waits only briefly for Renown.
   */
  async nameToJoin(
    request: Context,
    actor: string,
    chosen: string,
    /** Not for a server that is only being made. */
    serverId?: string,
  ): Promise<(state: Pick<ServerState, "members">) => string> {
    if (!this.deps.callers.vouched(request)) return () => chosen;
    const profile = await this.book.latest(actor);
    const earlier = serverId ? await this.earlierNames(serverId) : () => [];
    return (state) => {
      if (profile?.name) {
        return shownName(state, actor, profile.name, earlier(state.members));
      }
      return profile && chosen.trim() ? chosen : addressName(state, actor);
    };
  }

  /** The names members had before, which nobody has now. */
  private async earlierNames(serverId: string) {
    const db = await this.deps.tables.profiles();
    const all = await formerNames(db, serverId, []);
    return (members: ServerState["members"]) =>
      members.flatMap(({ id }) =>
        (all.get(id) ?? []).map((name) => ({ id, name })),
      );
  }

  /**
   * What to call people in things from before: their present name where it
   * comes from Renown, as the app shows them, else the name they had then.
   */
  async namesNow(
    serverId: string,
  ): Promise<(userId: string, name: string) => string> {
    const present = new Map<string, string>();
    try {
      const read = this.deps.clientsOf(undefined).read;
      const { state } = await this.deps.servers.loadServer(read, serverId);
      const known = await this.book.known(this.atRenown(state));
      for (const { id, name } of state.members) {
        if (known.get(id)?.name) present.set(id, name);
      }
    } catch {
      // The names from back then do.
    }
    return (userId, name) => present.get(userId) ?? name;
  }

  /** The members and their earlier names, as @mentions read them. */
  async withFormerNames(serverId: string, state: ServerState) {
    const former = await this.deps.tables
      .profiles()
      .then((db) => formerNames(db, serverId, state.members))
      .catch(() => new Map<string, string[]>());
    return state.members.map(({ id, name }) => ({
      id,
      name,
      former: former.get(id),
    }));
  }

  /** Names that members had before and nobody has now. */
  async namesBefore(serverId: string, { members }: ServerState) {
    const all = await formerNames(
      await this.deps.tables.profiles(),
      serverId,
      members,
    );
    return [...all.values()].flat();
  }

  private readonly syncing = new Map<string, Promise<void>>();

  /**
   * Brings a server's members in line with Renown, in the background: asks
   * about those not asked about lately, and renames whoever has a new name.
   */
  syncProfiles(serverId: string): Promise<void> {
    let running = this.syncing.get(serverId);
    if (!running) {
      running = (async () => {
        const read = this.deps.clientsOf(undefined).read;
        const { state, document } = await this.deps.servers.loadServer(
          read,
          serverId,
        );
        const addresses = this.atRenown(state);
        if (addresses.length === 0) return;
        // Down or slow: what is known already still counts.
        await this.book.refresh(addresses).catch(() => undefined);
        if (document) await this.takeRenownNames(serverId);
      })()
        .catch((error: Error) => {
          console.warn(
            `[power-chat] couldn't bring profiles up to date: ${error.message}`,
          );
        })
        .finally(() => this.syncing.delete(serverId));
      this.syncing.set(serverId, running);
    }
    return running;
  }

  private readonly profilesTended = new Map<string, number>();

  /** {@link syncProfiles}, once a minute for all the windows that ask. */
  tendProfiles(serverId: string): void {
    const last = this.profilesTended.get(serverId) ?? 0;
    if (Date.now() - last < 60_000) return;
    this.profilesTended.set(serverId, Date.now());
    void this.syncProfiles(serverId);
  }

  /** Gives members the names Renown last said. Whether any changed. */
  async takeRenownNames(
    serverId: string,
    clients: Changing | null = this.deps.ownWriter.unasked(),
  ): Promise<boolean> {
    if (!clients) return false;
    const { state } = await this.deps.servers.loadServer(
      clients.read,
      serverId,
    );
    const known = await this.book.known(this.atRenown(state));
    /** Who gets another name, each seeing the names given before. */
    const earlierNames = await this.earlierNames(serverId);
    const renames = (now: ServerState) => {
      const taken = new TakenNames([
        ...now.members,
        ...earlierNames(now.members),
      ]);
      return now.members.flatMap(({ id, name: from }) => {
        const real = known.get(id)?.name;
        const name = real && freeName(taken, id, real);
        if (!name || name === from) return [];
        taken.add({ id, name });
        return [{ id, from, name }];
      });
    };
    if (renames(state).length === 0) return false;
    const changed = await withLock(`server:${serverId}`, async () => {
      const { state: now } = await this.deps.servers.loadServer(
        clients.read,
        serverId,
      );
      const list = renames(now);
      if (list.length === 0) return [];
      const handle = await clients.write.execute(
        serverId,
        "main",
        list.map(({ id, name }) =>
          ChatServer.actions.updateMember({ id, name }),
        ),
      );
      const { job } = await handle.readable;
      const outcomes = outcomesOf(job);
      return list.filter(
        (_, i) => (outcomes[i]?.kind ?? "applied") === "applied",
      );
    });
    if (changed.length === 0) return false;
    for (const { id, from } of changed) {
      await rememberName(
        await this.deps.tables.profiles(),
        serverId,
        id,
        from,
        Date.now(),
      );
    }
    serverUpdated(serverId);
    for (const { id } of changed) {
      await this.deps.renameInConversations(clients, serverId, id);
    }
    return true;
  }

  /** The signed-in members of a server or conversation, for the viewer. */
  async profilesIn(read: Reads, serverId: string, viewer: string) {
    const { state } = await this.deps.servers.loadServer(read, serverId);
    const addresses = this.atRenown(state);
    const known = await this.book.known(addresses);
    const former = await formerNames(
      await this.deps.tables.profiles(),
      serverId,
      state.members,
      viewer,
    );
    return {
      people: state.members
        .filter((member) => addresses.includes(member.id))
        .map(({ id, name }) => ({
          userId: id,
          name,
          fromRenown: !!known.get(id)?.name,
          picture: null,
        })),
      former: former.get(viewer) ?? [],
    };
  }
}
