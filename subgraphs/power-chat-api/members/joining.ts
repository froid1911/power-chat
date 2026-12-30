/** Making a chat server of a drive, and becoming its member. */
import {
  type Context,
  ForbiddenError,
  type Subgraph,
} from "@powerhousedao/reactor-api";
import type { PHDocument } from "document-model";
import { GraphQLError } from "graphql";
import { ChatServer } from "../../../document-models/chat-server/index.js";
import {
  cleanName,
  isInvisible,
  nameKey,
  RESERVED_NAME_KEYS,
} from "../../../document-models/chat-server/v2/names.js";
import { driveIconToSet } from "../../../editors/power-chat/kit/app-icon.js";
import { ARCHIVE_DRIVE_SLUG } from "../../../processors/message-index/config.js";
import type { Access } from "../access/access.js";
import type { Callers } from "../access/callers.js";
import type { Standing } from "../access/standing.js";
import { ArchiveDeletedError } from "../archive.js";
import { withLock } from "../core/cache.js";
import { outcomesOf, rejection } from "../core/documents.js";
import { serverUpdated } from "../core/events.js";
import type { Tables } from "../core/tables.js";
import { now } from "../core/time.js";
import { isMember } from "../permissions.js";
import type { ArchiveDrive } from "../places/archive-drive.js";
import type { Servers } from "../places/servers.js";
import { rememberName } from "../profile-store.js";
import { addressName } from "../renown.js";
import type { Talks } from "../talks/talks.js";
import { serverTemplate } from "../template.js";
import { cut } from "../webhook-formats.js";
import type { Names } from "./names.js";
import { nameFromRenown, nameRefusal } from "./naming.js";

/** What {@link Joining} needs of the rest of the chat. */
export type JoiningDeps = {
  readonly assertCanWrite: Subgraph["assertCanWrite"];
  readonly tables: Pick<Tables, "profiles">;
  readonly callers: Pick<Callers, "actor" | "vouched">;
  readonly servers: Pick<Servers, "loadServer" | "upgradeServer">;
  readonly archive: Pick<ArchiveDrive, "archiveDriveId" | "giveIcon">;
  readonly access: Pick<Access, "assertCanUseServer">;
  readonly names: Pick<Names, "book" | "nameToJoin">;
  readonly talks: Pick<Talks, "renameInConversations">;
  readonly standing: Pick<Standing, "welcomed">;
};

/** Whether a chat server was made and never filled: it always has @everyone. */
function isBlank(document: PHDocument): boolean {
  if (!ChatServer.utils.isDocumentOfType(document)) return false;
  const { roles, channels, categories, members } = document.state.global;
  return (
    roles.length <= 1 &&
    [channels, categories, members].every((list) => list.length === 0)
  );
}

/** Makes servers, and lets people join them. */
export class Joining {
  constructor(private readonly deps: JoiningDeps) {}

  /** Makes a chat server of a drive, once. */
  async ensureServer(
    request: Context,
    args: {
      driveId: string;
      ownerId: string;
      ownerName: string;
      ownerColor?: string | null | undefined;
    },
  ) {
    const drive = await this.deps.assertCanWrite(args.driveId, request);
    const { read, write } = request.clients;
    const driveId = await read.resolveIdOrSlug(drive.fetchIdentifier);
    const owner = this.deps.callers.actor(request, args.ownerId);
    if (!owner) throw new ForbiddenError("to come as someone else");
    // One lock per drive, so two people opening a new drive at once
    // still get one server.
    return withLock(`drive:${driveId}`, async () => {
      const driveDoc = await read.get(driveId);
      // Every open gives the drive the app's tile, unless someone chose
      // one, and makes sure the archive for its history exists.
      await this.deps.archive.giveIcon(
        request.clients,
        driveDoc,
        driveIconToSet,
      );
      await this.deps.archive
        .archiveDriveId(request.clients)
        .catch((error: Error) => {
          // Without its archive, chat can store nothing: say so now
          // rather than on the first message.
          if (error instanceof ArchiveDeletedError) throw error;
          console.warn(
            `[power-chat] couldn't set up the archive drive: ${error.message}`,
          );
          throw new GraphQLError(
            `Power Chat couldn't set up its archive drive (${ARCHIVE_DRIVE_SLUG}): ${error.message}`,
            { extensions: { code: "ARCHIVE_UNAVAILABLE" } },
          );
        });
      const existing = await read.find({
        parentId: driveId,
        type: "powerchat/chat-server",
      });
      const first = existing.results
        .slice()
        .sort((a, b) =>
          a.header.createdAtUtcIso.localeCompare(b.header.createdAtUtcIso),
        )[0];
      const template = async (serverId: string, name: string) => {
        const nobody = { members: [] };
        const pick = await this.deps.names.nameToJoin(
          request,
          owner,
          args.ownerName,
        );
        const ownerName = pick(nobody);
        // Nobody can be called so, and without its owner the server would
        // never have an administrator.
        const isRefused =
          !cleanName(ownerName, 64) ||
          isInvisible(ownerName) ||
          RESERVED_NAME_KEYS.has(nameKey(ownerName));
        const setup = await write.execute(
          serverId,
          "main",
          // With a longer name the model refuses the description and icon too.
          serverTemplate(cut(name, 100), {
            id: owner,
            name: isRefused ? addressName(nobody, owner) : ownerName,
            color: args.ownerColor,
          }),
        );
        await setup.readable;
      };

      const driveState = driveDoc.state as { global?: { name?: string } };
      const name = driveDoc.header.name || driveState.global?.name || "Chat";
      if (first) {
        // The process ended between making it and filling it: it has no roles,
        // so nobody could ever add any.
        if (isBlank(first)) await template(first.header.id, name);
        return first.header.id;
      }
      const document = await read.newDocument("powerchat/chat-server", {
        name,
      });
      const added = await write.drives.addFile(drive.fetchIdentifier, document);
      await added.readable;
      await template(added.documentId, name);
      return added.documentId;
    });
  }

  /** Has the caller join a server, or brings their name there up to date. */
  async join(
    request: Context,
    args: {
      serverId: string;
      userId: string;
      userName: string;
      avatarColor?: string | null | undefined;
      update?: boolean | null | undefined;
    },
  ) {
    await this.deps.access.assertCanUseServer(
      args.serverId,
      request,
      this.deps.callers.actor(request, args.userId),
    );
    const { read, write } = request.clients;
    const actor = this.deps.callers.actor(request, args.userId);
    if (!actor) throw new ForbiddenError("to join as someone else");
    // Open apps ask this often, only to learn that nothing changed.
    if (args.update === false) {
      const { state } = await this.deps.servers.loadServer(read, args.serverId);
      if (isMember(state, actor)) return true;
    }
    const nameToJoin = await this.deps.names.nameToJoin(
      request,
      actor,
      args.userName,
      args.serverId,
    );
    await withLock(`server:${args.serverId}`, async () => {
      // They may have been banned while waiting.
      await this.deps.access.assertCanUseServer(args.serverId, request, actor);
      const { state, version } = await this.deps.servers.loadServer(
        read,
        args.serverId,
      );
      const known = state.members.find((m) => m.id === actor);
      if (known && !args.update) {
        // Nothing to do; a member's profile is the same on all devices.
        if (
          args.update === false ||
          (known.name === args.userName &&
            (known.avatarColor ?? null) === (args.avatarColor ?? null))
        ) {
          return;
        }
        // Before 1.4.2, each open device wrote its own over the others'.
        throw new GraphQLError(
          "Power Chat was updated. Reload this page to go on.",
          { extensions: { code: "RELOAD_REQUIRED" } },
        );
      }
      if (known && this.deps.callers.vouched(request)) {
        const profile = (await this.deps.names.book.known([actor])).get(actor);
        if (profile?.name) throw nameFromRenown();
      }
      if (
        known?.name === args.userName &&
        (known.avatarColor ?? null) === (args.avatarColor ?? null)
      ) {
        return;
      }
      const name = known ? args.userName : nameToJoin(state);
      // Said before writing, with who holds the name; the model refuses
      // it too, should two people take it at once.
      // Two may share a name from before names were unique. The model refuses
      // such a name even to who has it, so an unchanged one isn't sent.
      const keepsName = known?.name === name;
      const refusal = keepsName
        ? undefined
        : nameRefusal(state, actor, name.trim());
      if (refusal) {
        throw new GraphQLError(refusal, {
          extensions: { code: "NAME_TAKEN" },
        });
      }
      await this.deps.servers.upgradeServer(write, args.serverId, version);
      const action = isMember(state, actor)
        ? ChatServer.actions.updateMember({
            id: actor,
            name: keepsName ? undefined : name,
            avatarColor: args.avatarColor ?? undefined,
          })
        : ChatServer.actions.addMember({
            id: actor,
            name,
            avatarColor: args.avatarColor ?? null,
            joinedAt: now(),
          });
      const handle = await write.execute(args.serverId, "main", [action]);
      const { job } = await handle.readable;
      const outcome = outcomesOf(job)[0];
      if (outcome && outcome.kind !== "applied") throw rejection(outcome);
      if (!known) await this.deps.standing.welcomed(actor);
      if (known && known.name !== name && this.deps.callers.vouched(request)) {
        await rememberName(
          await this.deps.tables.profiles(),
          args.serverId,
          actor,
          known.name,
          Date.now(),
        );
      }
      serverUpdated(args.serverId);
    });
    await this.deps.talks.renameInConversations(
      request.clients,
      args.serverId,
      actor,
    );
    return true;
  }
}
