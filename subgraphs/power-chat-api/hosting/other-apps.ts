/** The other apps on this Switchboard, for bots that are let into them. */
import type { Subgraph } from "@powerhousedao/reactor-api";
import { ARCHIVE_DRIVE_SLUG } from "../../../processors/message-index/config.js";
import { appsOn } from "../bots/app-source.js";
import type { AppsDeps } from "../bots/apps.js";
import { asUser, mutateHere } from "../mutate-here.js";

/** What {@link OtherApps} needs of the rest of the chat. */
export type OtherAppsDeps = {
  readonly clientsOf: Subgraph["clientsOf"];
  readonly authorizationService: Subgraph["authorizationService"];
  readonly documentPermissionService: Subgraph["documentPermissionService"];
  readonly relationalDb: Subgraph["relationalDb"];
  readonly graphqlManager: Subgraph["graphqlManager"];
  readonly reactorClient: Subgraph["reactorClient"];
};

/** Opens the Switchboard's other apps to the bots. */
export class OtherApps {
  constructor(private readonly deps: OtherAppsDeps) {}

  /** The other apps on this Switchboard, for bots that are let into them. */
  get otherApps(): AppsDeps {
    const { authorizationService: authorization } = this.deps;
    const read = this.deps.clientsOf(undefined).read;
    return appsOn({
      read,
      archiveId: () =>
        read.resolveIdOrSlug(ARCHIVE_DRIVE_SLUG).catch(() => undefined),
      canRead: (id, address) =>
        authorization.canRead(
          id as Parameters<typeof authorization.canRead>[0],
          address,
        ),
      hasLists: authorization.config.policy === "DOCUMENT_PERMISSIONS",
      isAdmin: (address) => authorization.isSupremeAdmin(address),
      hasGrant: async (driveId, address) =>
        !!(await this.deps.documentPermissionService?.getUserPermission(
          driveId,
          address,
        )),
      ask: (subgraph, query, variables, address) =>
        this.deps.graphqlManager.executeSubgraph(subgraph, {
          query,
          variables,
          ...(address && { user: asUser(address) }),
        }),
      canWrite: (id, address) =>
        authorization.canWrite(
          id as Parameters<typeof authorization.canWrite>[0],
          address,
        ),
      change: (name, mutation, variables, address) =>
        mutateHere(
          this.deps.graphqlManager.getSubgraphByName(name),
          { mutation, variables },
          {
            user: asUser(address),
            headers: {},
            db: this.deps.relationalDb,
            // No request is running that could lend its own.
            clients: { read, write: this.deps.reactorClient.write },
          },
        ),
    });
  }
}
