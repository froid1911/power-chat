/**
 * Calls in conversations: who is rung, where their devices show it, and the
 * message that says how the call went. The rules lie in calls.ts.
 */
import type { Subgraph } from "@powerhousedao/reactor-api";
import { generateId } from "document-model";
import { GraphQLError } from "graphql";
import { MessageBucket } from "../../../document-models/message-bucket/index.js";
import {
  CALL_STARTED,
  callEnded,
  callNoteId,
} from "../../../editors/power-chat/lib/call-note.js";
import type { Access } from "../access/access.js";
import type { Entrance } from "../access/entrance.js";
import { publish } from "../bus.js";
import { type Call, CallBook, CallPush } from "../calls.js";
import { blocksOf, callChannelOf, titleOf } from "../conversations.js";
import {
  activeWindows,
  cache,
  chimingDevices,
  deviceKey,
  online,
  placeKey,
} from "../core/cache.js";
import type { OwnWriter } from "../core/own-writer.js";
import type { Tables } from "../core/tables.js";
import { now } from "../core/time.js";
import type { Clients, MessageDto } from "../core/types.js";
import type { Lockouts } from "../lockout.js";
import type { Finding } from "../messages/finding.js";
import type { MessageStore } from "../messages/storing.js";
import type { Devices } from "../notices/devices.js";
import type { Telling } from "../notices/telling.js";
import type { Servers } from "../places/servers.js";
import { isGone } from "../push-send.js";
import { endSubscription, levelFor } from "../push-store.js";
import { callOf, Pace, roomOf } from "../voice.js";
import { assertNoBotIn } from "./no-bots.js";

/** What {@link Ringing} needs of the rest of the chat. */
export type RingingDeps = {
  readonly clientsOf: Subgraph["clientsOf"];
  readonly tables: Pick<Tables, "personal" | "pushes" | "voices">;
  readonly servers: Pick<Servers, "glance" | "loadServer">;
  readonly ownWriter: Pick<OwnWriter, "unasked">;
  readonly finding: Pick<Finding, "findMessage">;
  readonly access: Pick<Access, "assertNotBlocked">;
  readonly entrance: Pick<Entrance, "toRing">;
  readonly messages: Pick<MessageStore, "applyToMessage" | "storeMessage">;
  readonly devices: Pick<Devices, "devicesFor" | "pushService">;
  readonly telling: Pick<Telling, "notifyOf">;
  readonly lockouts: Pick<Lockouts, "shutOut">;
};

/** Rings people, and notes how their calls went. */
export class Ringing {
  constructor(private readonly deps: RingingDeps) {}

  readonly calls = new CallBook(
    {
      now: () => Date.now(),
      inside: (conversationId) =>
        online()
          .live(conversationId, Date.now())
          .filter((p) => p.voiceChannelId === callChannelOf(conversationId))
          .map((p) => p.userId),
      inUse: (userId) =>
        activeWindows().isActive(placeKey(userId, ""), Date.now()),
      changed: (conversationId) =>
        publish({ kind: "CALL", serverId: conversationId, at: now() }),
      ring: (call, userId) => void this.callPush.ring(call, userId),
      hush: (call, userId, why, here) =>
        void this.callPush.hush(call, userId, why, here),
      over: (call, outcome, lastedMs) =>
        void this.noteEnd(call, callEnded(outcome, lastedMs)),
    },
    (cache().calls ??= new Map<string, Call>()),
    (cache().callAskers ??= new Set<string>()),
  );

  /** What each call writes into its conversation, until it is over. */
  private readonly callNotes = (cache().callNotes ??= new Map<
    string,
    Promise<MessageDto | null>
  >());

  private readonly callPush = new CallPush({
    now: () => Date.now(),
    wait: (ms) =>
      new Promise((resolve) => {
        setTimeout(resolve, ms).unref();
      }),
    sent: (call, userId, devices) => this.calls.notified(call, userId, devices),
    names: async (call, userId) => {
      const { conversation } = await this.deps.servers.glance(
        call.conversationId,
      );
      const people = conversation?.participants ?? [];
      return {
        caller: people.find((p) => p.id === call.callerId)?.name ?? "Someone",
        group:
          conversation?.kind === "GROUP" ? titleOf(conversation, userId) : null,
      };
    },
    devices: async (call, userId) =>
      (await this.deps.devices.devicesFor(call.conversationId)).filter(
        (device) => device.userId === userId,
      ),
    isActive: (userId) =>
      activeWindows().isActive(placeKey(userId, ""), Date.now()),
    showsCalls: (userId) => this.calls.showsCalls(userId),
    isChiming: ({ userId, serverId, endpoint }) =>
      chimingDevices().isActive(
        deviceKey(userId, serverId, endpoint),
        Date.now(),
      ),
    // Its message in the conversation tells them, once they leave the chat.
    missed: async (call, userId) => {
      const note = await this.deps.finding.findMessage(call.id);
      if (!note) return;
      const read = this.deps.clientsOf(undefined).read;
      const place = await this.deps.servers.loadServer(
        read,
        call.conversationId,
      );
      this.deps.telling.notifyOf(
        { ...note, content: callEnded("MISSED", 0) },
        place,
        [userId],
      );
    },
    send: async (device, payload, ttl) => {
      const answer = await this.deps.devices.pushService.send(
        device,
        payload,
        ttl,
      );
      // One made for another key has ended too, though its status doesn't say so.
      return isGone(answer) ? 410 : answer.status;
    },
    remove: async (endpoint) =>
      endSubscription(await this.deps.tables.pushes(), endpoint, now()),
  });

  /** Rings everyone else in a conversation whose call the caller is in. */
  async ringOthers(
    clients: Clients,
    conversationId: string,
    actor: string,
    video: boolean,
  ): Promise<void> {
    const { conversation } = await this.deps.servers.loadServer(
      clients.read,
      conversationId,
    );
    const caller = conversation?.participants.find((p) => p.id === actor);
    if (!conversation || !caller) {
      throw new GraphQLError(
        "Only people in a direct message or a group can be called.",
        { extensions: { code: "NOT_A_CONVERSATION" } },
      );
    }
    assertNoBotIn(conversation);
    await this.deps.access.assertNotBlocked(conversation, actor, "call");
    const db = await this.deps.tables.voices();
    const room = await roomOf(
      db,
      conversationId,
      callChannelOf(conversationId),
    );
    if ((await callOf(db, actor))?.room !== room) {
      throw new GraphQLError("Join the call before you call someone.", {
        extensions: { code: "NOT_IN_CALL" },
      });
    }
    const pace = (cache().callStarts ??= new Pace(12, 10 * 60_000));
    if (!pace.allows(actor, Date.now())) {
      throw new GraphQLError(
        "You called many times in a few minutes. Try again a little later.",
        { extensions: { code: "TOO_MANY_CALLS" } },
      );
    }
    const others = await this.deps.entrance.toRing(
      conversation.participants.map((p) => p.id),
      actor,
    );
    const [levels, { byThem, ofThem }] = await Promise.all([
      levelFor(
        await this.deps.tables.pushes(),
        conversationId,
        conversationId,
        others,
        now(),
        "ALL",
      ),
      blocksOf(await this.deps.tables.personal(), actor),
    ]);
    const id = callNoteId(generateId());
    const call = this.calls.start({
      id,
      conversationId,
      direct: conversation.kind === "DIRECT",
      callerId: actor,
      video,
      others: others.map((other) => ({
        id: other,
        quiet:
          levels.get(other) === "NOTHING" ||
          byThem.has(other) ||
          ofThem.has(other),
      })),
    });
    // It ran already: only rung again.
    if (call.id !== id) return;
    const noted = this.deps.messages
      .storeMessage(
        clients,
        {
          id,
          serverId: conversationId,
          channelId: conversationId,
          channelName: titleOf(conversation),
          authorId: actor,
          authorName: caller.name,
          authorColor: caller.avatarColor ?? null,
          content: CALL_STARTED,
        },
        conversation,
      )
      .then(
        ({ message }) => message,
        (error: Error) => {
          console.warn(`[power-chat] couldn't note a call: ${error.message}`);
          return null;
        },
      );
    this.callNotes.set(id, noted);
    await noted;
  }

  /** Has the call's message say how it went. */
  private async noteEnd(call: Call, content: string): Promise<void> {
    try {
      const note = await this.callNotes.get(call.id);
      const clients = this.deps.ownWriter.unasked();
      if (!note || !clients) return;
      await this.deps.messages.applyToMessage(
        clients,
        note,
        MessageBucket.actions.editMessage({
          id: note.id,
          content,
          editedAt: now(),
        }),
        "MESSAGE_UPDATED",
      );
    } catch (error) {
      console.warn(
        `[power-chat] couldn't note how a call went: ${(error as Error).message}`,
      );
    } finally {
      this.callNotes.delete(call.id);
    }
  }

  /** The calls in the viewer's conversations, ringing or running. */
  async callsOf(viewer: string, windowId?: string | null) {
    // Only an app that shows calls asks, so one that rings for them shows now.
    this.calls.shown(viewer, windowId?.slice(0, 64));
    const calls = await Promise.all(
      this.calls.all().map(async (call) => {
        // One that can't be read hides none of the others.
        const seen = await this.deps.servers
          .glance(call.conversationId)
          .catch(() => null);
        const conversation = seen?.conversation;
        const people = conversation?.participants ?? [];
        if (!conversation || !people.some((p) => p.id === viewer)) return [];
        if (await this.deps.lockouts.shutOut(viewer, call.conversationId))
          return [];
        const caller = people.find((p) => p.id === call.callerId);
        return [
          {
            id: call.id,
            conversationId: call.conversationId,
            kind: conversation.kind ?? "GROUP",
            title: titleOf(conversation, viewer),
            callerId: call.callerId,
            callerName: caller?.name ?? "Someone",
            callerColor: caller?.avatarColor ?? null,
            video: call.video,
            startedAt: new Date(call.startedAt).toISOString(),
            answeredAt:
              call.answeredAt === null
                ? null
                : new Date(call.answeredAt).toISOString(),
            // Whoever muted it doesn't hear it; the others aren't told so.
            ringing: [...call.ringing]
              .filter(([id, { quiet }]) => !quiet || id !== viewer)
              .map(([id]) => id),
            people: this.calls.people(call),
            // For those in it: where the others are is not everyone's to know.
            reach: this.calls.people(call).includes(viewer)
              ? this.calls.reach(call)
              : [],
          },
        ];
      }),
    );
    return calls.flat();
  }
}
