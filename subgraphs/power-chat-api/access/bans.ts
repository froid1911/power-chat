/** Banning people from a server, letting them back in, and keeping guests out. */
import type { Context, Subgraph } from "@powerhousedao/reactor-api";
import { GraphQLError } from "graphql";
import { ChatServer } from "../../../document-models/chat-server/index.js";
import { isBotMember } from "../bots/index.js";
import { withLock } from "../core/cache.js";
import { outcomesOf, rejection } from "../core/documents.js";
import { serverUpdated } from "../core/events.js";
import type { Tables } from "../core/tables.js";
import { now } from "../core/time.js";
import type { Clients, ReadClient } from "../core/types.js";
import { driveRefusal, effectOn } from "../drive-access.js";
import type { Lockouts } from "../lockout.js";
import { assertMayActOn, type ManageAction } from "../members/manage-rules.js";
import type { Managing } from "../members/managing.js";
import { nameRefusal } from "../members/naming.js";
import {
  addBan,
  allowGuests,
  bansOf,
  type Door,
  guestsAllowed,
  guestsManage,
  type KeptMember,
  keptOf,
  liftBan,
  noteDriveLevel,
} from "../moderation.js";
import { isMember, type ServerState } from "../permissions.js";
import type { Servers } from "../places/servers.js";
import { placesOf } from "../reads.js";
import { addressName } from "../renown.js";
import type { VoiceRooms } from "../rooms/voice-rooms.js";
import type { Access } from "./access.js";
import { RENOWN_ADDRESS } from "./addresses.js";
import type { Callers } from "./callers.js";
import type { DriveRights } from "./drive-rights.js";
import type { Entrance } from "./entrance.js";
import type { Standing } from "./standing.js";

/** What {@link Bans} needs of the rest of the chat. */
export type BansDeps = {
  readonly authorizationService: Subgraph["authorizationService"];
  readonly tables: Pick<Tables, "moderation" | "reads">;
  readonly callers: Pick<Callers, "checksIdentity">;
  readonly servers: Pick<Servers, "glance" | "loadServer">;
  readonly access: Pick<Access, "moderator" | "requireMember">;
  readonly entrance: Pick<Entrance, "chats">;
  readonly voice: Pick<VoiceRooms, "checkVoice">;
  readonly driveRights: Pick<
    DriveRights,
    "anotherWayIn" | "onDrive" | "takeGrant"
  >;
  readonly standing: Pick<
    Standing,
    "mirrorTheirs" | "noteTheirs" | "noteWritersOf" | "standingChanged"
  >;
  readonly managing: Pick<Managing, "applyManageLocked">;
  readonly door: Pick<Door, "forget">;
  readonly lockouts: Pick<Lockouts, "forget">;
};

/** Bans, and ends bans. */
export class Bans {
  constructor(private readonly deps: BansDeps) {}

  /** Who is banned from a server, and what guests may do there. */
  async overview(
    request: Context,
    args: { serverId: string; actorId: string },
  ) {
    const { actor } = await this.deps.access.moderator(
      request,
      args.serverId,
      args.actorId,
    );
    const db = await this.deps.tables.moderation();
    const bans = await bansOf(db, args.serverId);
    const { read } = request.clients;
    const onDrive = await Promise.all(
      bans.map((ban) =>
        this.deps.driveRights.onDrive(read, args.serverId, actor, ban.userId),
      ),
    );
    const otherWays = await Promise.all(
      bans.map(async (ban, i) => {
        const target = onDrive[i]?.target;
        // Where the drive itself lets them in, that is what is said.
        return target && !target.open && effectOn(target) === "NONE"
          ? this.deps.driveRights.anotherWayIn(args.serverId, ban.userId)
          : false;
      }),
    );
    return {
      bans: bans.map((ban, i) => {
        const still = onDrive[i] && effectOn(onDrive[i].target);
        return {
          ...ban,
          // What a ban from before 1.17.0 left them, or someone gave
          // them since.
          driveAccess: still === "TAKEN" ? onDrive[i]?.target.level : null,
          driveStays:
            still === "STAYS_OWNER" || still === "STAYS_SWITCHBOARD"
              ? still
              : null,
          otherWay: otherWays[i],
          givesBack: ban.driveLevel,
        };
      }),
      guests: await guestsAllowed(db, args.serverId),
      checksIdentity: this.deps.callers.checksIdentity(),
    };
  }

  /**
   * What banning someone would do, for the one who is about to: what becomes
   * of their access to the drive, what stays open, and whether the caller may.
   */
  async banEffect(
    read: ReadClient,
    serverId: string,
    actor: string,
    userId: string,
    state: ServerState,
  ) {
    const drive = await this.deps.driveRights.onDrive(
      read,
      serverId,
      actor,
      userId,
    );
    const name =
      state.members.find((m) => m.id === userId)?.name ?? "This person";
    const guests = await guestsAllowed(
      await this.deps.tables.moderation(),
      serverId,
    );
    // Of a chat where the one who asks has never been, nothing is told.
    const mine = await placesOf(await this.deps.tables.reads(), actor);
    const elsewhere = await Promise.all(
      (await this.deps.entrance.chats())
        .filter((id) => id !== serverId && mine.has(id))
        .map(async (id) => {
          const chat = await this.deps.servers.glance(id).catch(() => null);
          return !!chat && isMember(chat.state, userId);
        }),
    );
    return {
      drive: drive
        ? effectOn(drive.target)
        : this.deps.callers.checksIdentity() &&
            this.deps.authorizationService.config.admins.includes(
              userId.toLowerCase(),
            )
          ? "STAYS_SWITCHBOARD"
          : "NO_LISTS",
      level: drive?.target.level ?? null,
      refused: drive ? driveRefusal(drive.actor, drive.target, name) : null,
      driveOpen: drive?.target.open ?? false,
      guest: !RENOWN_ADDRESS.test(userId) && !isBotMember(userId),
      guestsAllowed: guests,
      checksIdentity: this.deps.callers.checksIdentity(),
      otherChats: elsewhere.filter(Boolean).length,
    };
  }

  /**
   * Keeps a person out: takes them off the members and takes their access to
   * the chat's drive away, and remembers both for when the ban is lifted.
   */
  async ban(
    clients: Clients,
    serverId: string,
    actor: string,
    userId: string,
    reason: string,
    keepGuestsOut = false,
  ): Promise<void> {
    if (userId === actor) throw new GraphQLError("You can't ban yourself.");
    await this.deps.standing.noteWritersOf(serverId);
    let stillListed = false;
    await withLock(`server:${serverId}`, async () => {
      // Two may ban each other at once: only one of them still can.
      const state = await this.deps.access.requireMember(
        clients.read,
        serverId,
        actor,
        "MANAGE_SERVER",
      );
      const member = state.members.find((m) => m.id === userId);
      assertMayActOn(state, actor, "REMOVE_MEMBER", { id: userId });
      const db = await this.deps.tables.moderation();
      // Banned once more, what the first ban took still counts.
      const before = (await bansOf(db, serverId)).find(
        (b) => b.userId === userId,
      );
      const name = member?.name ?? before?.userName ?? "";
      // Nobody takes away more access to the drive than they have themselves.
      const drive = await this.deps.driveRights.onDrive(
        clients.read,
        serverId,
        actor,
        userId,
      );
      const refusal =
        drive && driveRefusal(drive.actor, drive.target, name || "This person");
      if (refusal) {
        throw new GraphQLError(refusal, {
          extensions: { code: "DRIVE_ABOVE" },
        });
      }
      const taken =
        drive && effectOn(drive.target) === "TAKEN" ? drive.target.level : null;
      // Banned first: their open app would join again right away.
      await addBan(db, serverId, {
        userId,
        userName: name,
        reason: reason.trim().slice(0, 500) || null,
        bannedBy: actor,
        // Where else they were by then counts, so the first ban's time stays.
        bannedAt: before?.bannedAt ?? now(),
        driveLevel: taken ?? before?.driveLevel ?? null,
        member: keptOf(state, userId) ?? before?.member ?? null,
        old: before?.old,
      });
      this.deps.door.forget(serverId);
      this.deps.lockouts.forget();
      // The ban counts from here on, so each of the rest is done whatever
      // becomes of the others. Should the access to the drive stay, the list
      // of bans says so, which the app asks for right after this.
      if (drive && taken) await this.deps.driveRights.takeGrant(drive, userId);
      if (member) {
        await this.deps.managing
          .applyManageLocked(clients, serverId, actor, [
            { type: "REMOVE_MEMBER", input: { id: userId } },
          ])
          .catch((error: Error) => {
            console.warn(
              `[power-chat] couldn't take a banned person off the members: ${error.message}`,
            );
            stillListed = true;
          });
      }
      await this.deps.standing.standingChanged(serverId, userId, true);
    });
    await this.deps.standing.mirrorTheirs(userId);
    // Also when they are still listed: they could come back as a guest.
    if (keepGuestsOut) await this.setGuests(serverId, false);
    if (stillListed) {
      throw new GraphQLError(
        `They are banned and can't use the chat any more, but couldn't be taken off its members. Ban them once more to try again.`,
        { extensions: { code: "STILL_LISTED" } },
      );
    }
  }

  /** Lets a banned person in again, with what the ban took from them. */
  async unban(
    clients: Clients,
    serverId: string,
    actor: string,
    userId: string,
  ): Promise<void> {
    const gaveBack = await withLock(`server:${serverId}`, async () => {
      const db = await this.deps.tables.moderation();
      const ban = (await bansOf(db, serverId)).find((b) => b.userId === userId);
      if (!ban) return true;
      const drive = ban.driveLevel
        ? await this.deps.driveRights.onDrive(
            clients.read,
            serverId,
            actor,
            userId,
          )
        : null;
      if (drive && ban.driveLevel) {
        // Nobody hands back more access than they have themselves.
        const refusal = driveRefusal(
          drive.actor,
          {
            level: ban.driveLevel,
            owner: false,
            runsSwitchboard: false,
            open: drive.target.open,
          },
          ban.userName || "This person",
          "unban",
        );
        if (refusal) {
          throw new GraphQLError(refusal, {
            extensions: { code: "DRIVE_ABOVE" },
          });
        }
      }
      await this.deps.standing.noteTheirs(userId);
      await liftBan(db, serverId, userId);
      this.deps.door.forget(serverId);
      this.deps.lockouts.forget();
      const failures: unknown[] = [];
      try {
        // Not over a grant someone gave them since.
        if (drive && ban.driveLevel && !drive.target.level) {
          await drive.grants.grantPermission(
            drive.id,
            userId,
            ban.driveLevel,
            actor,
          );
        }
      } catch (error) {
        failures.push(error);
      }
      try {
        if (ban.member) {
          await this.takeBack(clients, serverId, actor, userId, ban.member);
        }
      } catch (error) {
        failures.push(error);
      }
      for (const error of failures) {
        console.warn(
          `[power-chat] couldn't give back all a ban took: ${(error as Error).message}`,
        );
      }
      await this.deps.standing.standingChanged(serverId, userId, false);
      return failures.length === 0;
    });
    await this.deps.standing.mirrorTheirs(userId);
    if (!gaveBack) {
      throw new GraphQLError(
        "They are unbanned, but didn't get back everything the ban took. Look at their access to the drive, their roles and their private channels.",
        { extensions: { code: "NOT_ALL_GIVEN_BACK" } },
      );
    }
  }

  /**
   * Makes someone a member again as they were before a ban: name, roles and
   * their place in private channels. Whoever lifts the ban gives back only
   * what they may give anyone; a role or a channel that is gone stays gone.
   */
  private async takeBack(
    clients: Clients,
    serverId: string,
    actor: string,
    userId: string,
    kept: KeptMember,
  ): Promise<void> {
    const { state } = await this.deps.servers.loadServer(
      clients.read,
      serverId,
    );
    if (isMember(state, userId)) return;
    const handle = await clients.write.execute(serverId, "main", [
      ChatServer.actions.addMember({
        id: userId,
        // Someone may go by their name meanwhile.
        name: nameRefusal(state, userId, kept.name, kept.name)
          ? addressName(state, userId)
          : kept.name,
        avatarColor: kept.avatarColor,
        joinedAt: kept.joinedAt,
      }),
    ]);
    const { job } = await handle.readable;
    const failed = outcomesOf(job).find((o) => o.kind !== "applied");
    if (failed) throw rejection(failed);
    const again: ManageAction[] = [
      ...kept.roleIds.map((roleId) => ({
        type: "ASSIGN_ROLE",
        input: { memberId: userId, roleId },
      })),
      ...kept.access.map(({ channelId, level }) => ({
        type: "SET_CHANNEL_ACCESS",
        input: { channelId, memberId: userId, level },
      })),
    ];
    const failures: unknown[] = [];
    for (const action of again) {
      try {
        await this.deps.managing.applyManageLocked(clients, serverId, actor, [
          action,
        ]);
      } catch (error) {
        failures.push(error);
      }
    }
    if (failures.length)
      throw new Error(failures.map((e) => (e as Error).message).join(" "));
  }

  /** Takes away the access to the drive that a banned person still has. */
  async closeDrive(
    clients: Clients,
    serverId: string,
    actor: string,
    userId: string,
  ): Promise<void> {
    await withLock(`server:${serverId}`, async () => {
      const db = await this.deps.tables.moderation();
      const ban = (await bansOf(db, serverId)).find((b) => b.userId === userId);
      if (!ban) throw new GraphQLError("They aren't banned from this chat.");
      const drive = await this.deps.driveRights.onDrive(
        clients.read,
        serverId,
        actor,
        userId,
      );
      const level = drive?.target.level;
      if (!drive || !level || effectOn(drive.target) !== "TAKEN") return;
      const refusal = driveRefusal(
        drive.actor,
        drive.target,
        ban.userName || "This person",
      );
      if (refusal) {
        throw new GraphQLError(refusal, {
          extensions: { code: "DRIVE_ABOVE" },
        });
      }
      await noteDriveLevel(db, serverId, userId, level);
      if (await this.deps.driveRights.takeGrant(drive, userId)) return;
      throw new GraphQLError(
        "Their access to the drive couldn't be taken away. Try again in a moment.",
        { extensions: { code: "DRIVE_STAYS" } },
      );
    });
    await this.deps.standing.mirrorTheirs(userId);
  }

  /** Whether guests may be kept out by this caller: not by a guest, nor where one is the only administrator. */
  assertMayCloseToGuests(request: Context, state: ServerState): void {
    if (guestsManage(state)) {
      throw new GraphQLError(
        "Every administrator here is a guest and would be locked out. Make someone who is signed in an administrator first.",
        { extensions: { code: "ADMIN_IS_GUEST" } },
      );
    }
    // Or they would lock themselves out with everyone else.
    if (!request.user?.address) {
      throw new GraphQLError("Sign in with Renown to change this.", {
        extensions: { code: "SIGN_IN_REQUIRED" },
      });
    }
  }

  /** Lets guests into a chat, or keeps them out. */
  async setGuests(serverId: string, allowed: boolean): Promise<void> {
    await allowGuests(await this.deps.tables.moderation(), serverId, allowed);
    this.deps.door.forget(serverId);
    serverUpdated(serverId);
    void this.deps.voice.checkVoice();
  }
}
