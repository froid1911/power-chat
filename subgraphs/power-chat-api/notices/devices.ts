/**
 * The browsers that take push notifications, and what each person wants to be
 * told of.
 */
import {
  type Context,
  ForbiddenError,
  type Subgraph,
} from "@powerhousedao/reactor-api";
import { GraphQLError } from "graphql";
import { TEST_TAG } from "../../../editors/power-chat/lib/push.js";
import type { Access } from "../access/access.js";
import { cache } from "../core/cache.js";
import type { Tables } from "../core/tables.js";
import { now } from "../core/time.js";
import type { Lockouts } from "../lockout.js";
import type { Door } from "../moderation.js";
import { isMember } from "../permissions.js";
import type { Servers } from "../places/servers.js";
import { isGone } from "../push-send.js";
import { PushService, serviceOf } from "../push-service.js";
import {
  devicesOf,
  endSubscription,
  mutesOf,
  subscriptionsFor,
  vapidKeys,
} from "../push-store.js";
import { Pace } from "../voice.js";

/** Nobody waits longer for a test notification. */
const TEST_TTL_SECONDS = 5 * 60;

/** What {@link Devices} needs of the rest of the chat. */
export type DevicesDeps = {
  readonly clientsOf: Subgraph["clientsOf"];
  readonly tables: Pick<Tables, "pushes">;
  readonly servers: Pick<
    Servers,
    "isConversation" | "loadServer" | "serverDriveId"
  >;
  readonly access: Pick<Access, "assertCanUseServer">;
  readonly door: Pick<Door, "rules">;
  readonly lockouts: Pick<Lockouts, "shutOutAmong">;
};

/** Knows whose devices get notifications. */
export class Devices {
  constructor(private readonly deps: DevicesDeps) {}

  /**
   * The wallet that asks for notifications, from its token only. The id the
   * app claims is never enough: it would send someone's mentions elsewhere.
   */
  pushUser(request: Context): string {
    const address = request.user?.address;
    if (!address) {
      throw new GraphQLError("Sign in to get notifications.", {
        extensions: { code: "SIGN_IN_REQUIRED" },
      });
    }
    return address.toLowerCase();
  }

  /** {@link pushUser}, who must also be a member of the server. */
  async pushMember(
    request: Context,
    serverId: string,
    takes: "SERVER" | "ANY" = "SERVER",
  ): Promise<string> {
    const user = this.pushUser(request);
    await this.deps.access.assertCanUseServer(serverId, request, user, takes);
    const { state } = await this.deps.servers.loadServer(
      request.clients.read,
      serverId,
    );
    if (!isMember(state, user)) {
      throw new ForbiddenError("to follow a server you haven't joined");
    }
    return user;
  }

  async pushSettings(user: string, serverId: string) {
    const db = await this.deps.tables.pushes();
    const { level, chosen, server, channels } = await mutesOf(
      db,
      user,
      serverId,
      now(),
    );
    return {
      publicKey: (await vapidKeys(db)).publicKey,
      level,
      chosen,
      mutedUntil: server,
      mutedChannels: Object.entries(channels).map(([channelId, until]) => ({
        channelId,
        until,
      })),
    };
  }

  private keys: ReturnType<typeof vapidKeys> | null = null;

  /** The pair this server signs its pushes with: once made, it stays. */
  private pushKeys(): ReturnType<typeof vapidKeys> {
    this.keys ??= this.deps.tables
      .pushes()
      .then(vapidKeys)
      .catch((error: unknown) => {
        this.keys = null;
        throw error;
      });
    return this.keys;
  }

  readonly pushService = new PushService({
    keys: () => this.pushKeys(),
    now: () => Date.now(),
    log: (text) => console.warn(`[power-chat] ${text}`),
  });

  /** Sends one of the caller's devices a notification, to see that it works. */
  async testPush(userId: string, serverId: string, endpoint: string) {
    const pace = (cache().pushTests ??= new Pace(30, 10 * 60_000));
    if (!pace.allows(userId, Date.now())) {
      throw new GraphQLError(
        "You sent many tests in a few minutes. Try again a little later.",
        { extensions: { code: "TOO_MANY_TESTS" } },
      );
    }
    const db = await this.deps.tables.pushes();
    const device = (await subscriptionsFor(db, serverId)).find(
      (s) => s.userId === userId && s.endpoint === endpoint,
    );
    if (!device) return { result: "UNKNOWN", service: "" };
    const service = serviceOf(endpoint);
    const read = this.deps.clientsOf(undefined).read;
    const driveId = await this.deps.servers.serverDriveId(read, serverId);
    const send = () =>
      this.pushService.send(
        device,
        {
          title: "Notifications work",
          body: "This is how Power Chat tells you of new messages.",
          tag: TEST_TAG,
          path: device.drivePath,
          icon: driveId ?? serverId,
          silent: false,
        },
        TEST_TTL_SECONDS,
      );
    let answer = await send();
    // Google may say so of a brand-new address too, for its first seconds.
    for (const ms of [3000, 5000]) {
      if (!isGone(answer)) break;
      await new Promise((resolve) => setTimeout(resolve, ms));
      answer = await send();
    }
    if (isGone(answer)) {
      await endSubscription(db, endpoint, now());
      return { result: "ENDED", service };
    }
    const { status } = answer;
    if (status >= 200 && status < 300) return { result: "SENT", service };
    const isBusy = status === 0 || status === 429 || status >= 500;
    return { result: isBusy ? "BUSY" : "REFUSED", service };
  }

  /**
   * The devices to notify of a message: a server's own, or for a conversation
   * all devices of its people, by whichever chat they asked for notifications.
   */
  async devicesFor(serverId: string) {
    const db = await this.deps.tables.pushes();
    const read = this.deps.clientsOf(undefined).read;
    if (!(await this.deps.servers.isConversation(read, serverId))) {
      // A banned person's devices stay on the list for when the ban is
      // lifted, and get nothing until then.
      const listed = await subscriptionsFor(db, serverId);
      const bannedHere = (await this.deps.door.rules(serverId)).banned;
      return listed.filter((device) => !bannedHere.has(device.userId));
    }
    const { state } = await this.deps.servers.loadServer(read, serverId);
    const people = state.members.map((m) => m.id);
    const out = await this.deps.lockouts.shutOutAmong(people);
    const devices = await devicesOf(
      db,
      people.filter((id) => !out.has(id)),
    );
    return Promise.all(
      devices.map(async (device) => ({
        ...device,
        iconDriveId: await this.deps.servers
          .serverDriveId(read, device.serverId)
          .catch(() => undefined),
        // Its open window reports for the server it shows, not for this.
        serverId: "",
      })),
    );
  }
}
