/**
 * What the drive of a chat server lets somebody do, outside the chat: the
 * grants on it, and who has rights on everything.
 */
import type { Subgraph } from "@powerhousedao/reactor-api";
import type { ReadClient } from "../core/types.js";
import {
  type DriveStanding,
  type Grants,
  standingOn,
} from "../drive-access.js";
import type { Servers } from "../places/servers.js";
import { RENOWN_ADDRESS } from "./addresses.js";

/** What {@link DriveRights} needs of the rest of the chat. */
export type DriveRightsDeps = {
  readonly authorizationService: Subgraph["authorizationService"];
  readonly documentPermissionService: Subgraph["documentPermissionService"];
  readonly servers: Pick<Servers, "serverDriveId">;
};

/** Looks at the grants on a server's drive, and takes them away. */
export class DriveRights {
  constructor(private readonly deps: DriveRightsDeps) {}

  /** Where the actor and someone else stand on a chat's drive; null where no lists are kept. */
  async onDrive(
    read: ReadClient,
    serverId: string,
    actor: string,
    userId: string,
  ): Promise<{
    id: string;
    grants: Grants;
    actor: DriveStanding;
    target: DriveStanding;
  } | null> {
    const grants = this.deps.documentPermissionService as Grants | undefined;
    if (!grants) return null;
    const id = await this.deps.servers.serverDriveId(read, serverId);
    if (!id) return null;
    const { admins } = this.deps.authorizationService.config;
    const [mine, theirs] = await Promise.all([
      standingOn(grants, admins, id, actor),
      standingOn(grants, admins, id, userId),
    ]);
    return { id, grants, actor: mine, target: theirs };
  }

  /** Takes someone's grant on the drive away; false when it couldn't be, also not at the third try. */
  async takeGrant(
    drive: { id: string; grants: Grants },
    userId: string,
  ): Promise<boolean> {
    for (let attempt = 1; ; attempt++) {
      try {
        await drive.grants.revokePermission(drive.id, userId);
        return true;
      } catch (error) {
        if (attempt < 3) {
          await new Promise((resolve) => setTimeout(resolve, 200 * attempt));
          continue;
        }
        console.warn(
          `[power-chat] couldn't take a banned person's access to drive ${drive.id}: ${(error as Error).message}`,
        );
        return false;
      }
    }
  }

  /**
   * Whether a banned person can open the chat's document though its drive is
   * closed to them: whoever may edit the drive can link the document to one
   * of their own, and Switchboard goes by that as well. Null if it can't say.
   */
  async anotherWayIn(
    serverId: string,
    userId: string,
  ): Promise<boolean | null> {
    if (!RENOWN_ADDRESS.test(userId)) return false;
    return this.deps.authorizationService
      .canRead(
        serverId as Parameters<
          typeof this.deps.authorizationService.canRead
        >[0],
        userId.toLowerCase(),
      )
      .catch(() => null);
  }
}
