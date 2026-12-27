/**
 * The Power Chat API: history, search, posting, reactions, presence and live
 * events for Power Chat.
 *
 * Writes go to Message Bucket documents through the reactor, so every message
 * is a signed operation. Reads come from the Message Index processor's tables,
 * so a page of history costs the same with a hundred messages as with
 * millions. Typing and presence go through an in-process bus, never into
 * documents.
 *
 * This file starts the chat, stops it, and gathers its GraphQL calls. What it
 * is made of, and how that hangs together, is in parts.ts.
 */
import type {
  Context,
  SchemaBuilder,
  SubgraphSchemaEntry,
} from "@powerhousedao/reactor-api";
import type { Access } from "./access/access.js";
import type { Callers } from "./access/callers.js";
import type { Entrance } from "./access/entrance.js";
import { accessEntries } from "./access/graphql.js";
import { KeyBox } from "./bot-ai/index.js";
import { botAppEntries } from "./bots-graphql/apps.js";
import { botDirectoryEntries } from "./bots-graphql/directory.js";
import { botJobEntries } from "./bots-graphql/jobs.js";
import { botTriggerEntries } from "./bots-graphql/triggers.js";
import { botKeyEntries } from "./bots-graphql/keys.js";
import { botEntries } from "./bots-graphql/settings.js";
import { botTaskEntries } from "./bots-graphql/tasks.js";
import type { Schema } from "./chat-api.js";
import { now } from "./core/time.js";
import { fileEntries } from "./files/graphql.js";
import { linkEntries } from "./links/graphql.js";
import { liveEntries } from "./live/graphql.js";
import { behindTheDoor } from "./lockout.js";
import { meetingEntries } from "./meetings/graphql.js";
import { memberEntries } from "./members/graphql.js";
import { messageEntries } from "./messages/graphql.js";
import { noticeEntries } from "./notices/graphql.js";
import { outgoingCalls } from "./outgoing-calls.js";
import { ChatParts } from "./parts.js";
import { placeEntries } from "./places/graphql.js";
import { roomEntries } from "./rooms/graphql.js";
import { talkEntries } from "./talks/graphql.js";
import { CHECK_EVERY_MS } from "./voice.js";
import { webhookEntries } from "./webhooks-graphql.js";

/**
 * When notifications go on after a restart: open windows report every 15
 * seconds, so by then it is known again who uses the chat.
 */
const RESUME_PUSHES_AFTER_MS = 20_000;

export class PowerChatApiSubgraph extends ChatParts {
  static override readonly subgraphName = "power-chat-api";

  private voiceTimer: ReturnType<typeof setInterval> | undefined;
  private callTimer: ReturnType<typeof setInterval> | undefined;
  private resumeTimer: ReturnType<typeof setTimeout> | undefined;

  // What lockout.ts asks before every call; see behindTheDoor there.

  /** Whether a ban keeps the caller out: then it throws. */
  letIn(...call: Parameters<Entrance["letIn"]>) {
    return this.entrance.letIn(...call);
  }

  /** What a live line says before it ends. */
  lastWord(...call: Parameters<Entrance["lastWord"]>) {
    return this.entrance.lastWord(...call);
  }

  // What outgoing-calls.ts asks of the chat itself; other calls ask the parts.

  /** Who acts: see {@link Callers.actor}. */
  actor(...call: Parameters<Callers["actor"]>) {
    return this.callers.actor(...call);
  }

  assertCanUseServer(...call: Parameters<Access["assertCanUseServer"]>) {
    return this.access.assertCanUseServer(...call);
  }

  moderator(...call: Parameters<Access["moderator"]>) {
    return this.access.moderator(...call);
  }

  requireMember(...call: Parameters<Access["requireMember"]>) {
    return this.access.requireMember(...call);
  }

  /** Whether this Switchboard vouches for the caller. */
  vouched(request: Context) {
    return this.callers.vouched(request);
  }

  override async onSetup(): Promise<void> {
    await super.onSetup();
    clearInterval(this.voiceTimer);
    this.voiceTimer = setInterval(() => {
      void this.voice.checkVoice();
      void this.grants.retryMirrors();
      this.tending.tendRecordings();
    }, CHECK_EVERY_MS);
    this.voiceTimer.unref();
    clearInterval(this.callTimer);
    this.callTimer = setInterval(() => this.ringing.calls.tick(), 1000);
    this.callTimer.unref();
    this.closed = false;
    clearTimeout(this.resumeTimer);
    const startedAt = now();
    this.resumeTimer = setTimeout(() => {
      void this.telling
        .resumePushes(startedAt)
        .catch((error: Error) =>
          console.warn(
            `[power-chat] couldn't go on notifying: ${error.message}`,
          ),
        );
    }, RESUME_PUSHES_AFTER_MS);
    this.resumeTimer.unref();
    void this.grants.catchUp();
    void this.standing.catchUpWithBans();
    this.paths.openForPeople();
    try {
      await this.webhooks.start(this.http.webhooks);
    } catch (error) {
      console.warn(
        `[power-chat] services can't write through webhooks: ${(error as Error).message}`,
      );
    }
    let box: KeyBox | null = null;
    try {
      box = KeyBox.from(process.env);
    } catch (error) {
      console.warn(
        `[power-chat] bots' keys can't be kept: ${(error as Error).message}`,
      );
    }
    this.paths.openForAnswers();
    this.paths.openForServiceBots();
    this.outgoing.start(box);
    try {
      await this.outgoing.addresses.start(this.http.webhooks);
    } catch (error) {
      console.warn(
        `[power-chat] bots can't have an address of their own: ${(error as Error).message}`,
      );
    }
    this.paths.openForComputers();
    try {
      await this.bots.start(box);
    } catch (error) {
      console.warn(
        `[power-chat] there are no bots: ${(error as Error).message}`,
      );
    }
    // What came in meanwhile is noted already.
    if (this.bots.isOn || this.outgoing.isOn) this.hookHost.gathering.start();
    await this.hearing.start();
  }

  override async onDisconnect(): Promise<void> {
    clearInterval(this.voiceTimer);
    clearInterval(this.callTimer);
    clearTimeout(this.resumeTimer);
    this.closed = true;
    this.tables.catchingUp.stop();
    this.tending.stopTending();
    this.paths.close();
    await this.webhooks.stop();
    await this.hookHost.gathering.stop();
    await this.hearing.stop();
    await this.outgoing.stop();
    await this.bots.stop();
    await super.onDisconnect();
  }

  static override getSchema(
    open: SchemaBuilder<PowerChatApiSubgraph>,
  ): readonly SubgraphSchemaEntry<PowerChatApiSubgraph>[] {
    // Every call below asks first whether a ban keeps its caller out.
    const schema = behindTheDoor(open);
    // The calls of an area know the parts they work with, and not this class.
    const chat = schema as unknown as Schema;
    return [
      ...messageEntries(chat),
      ...linkEntries(chat),
      ...placeEntries(chat),
      ...webhookEntries(chat),
      ...outgoingCalls(schema),
      ...botEntries(chat),
      ...botDirectoryEntries(chat),
      ...botAppEntries(chat),
      ...botJobEntries(chat),
      ...botTriggerEntries(chat),
      ...botTaskEntries(chat),
      ...botKeyEntries(chat),
      ...accessEntries(chat),
      ...memberEntries(chat),
      ...fileEntries(chat),
      ...noticeEntries(chat),
      ...roomEntries(chat),
      ...meetingEntries(chat),
      ...talkEntries(chat),
      ...liveEntries(chat),
    ];
  }
}
