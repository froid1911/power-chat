/**
 * Voice rooms: who may enter one, the pass that lets them in, and whether
 * those inside still may be there.
 */
import {
  type Context,
  ForbiddenError,
  type Subgraph,
} from "@powerhousedao/reactor-api";
import { GraphQLError } from "graphql";
import type { Access } from "../access/access.js";
import { RENOWN_ADDRESS } from "../access/addresses.js";
import type { Callers } from "../access/callers.js";
import type { CallBook } from "../calls.js";
import { blocksOf } from "../conversations.js";
import { chatDeleted, isMarkedDeleted } from "../core/documents.js";
import type { Tables } from "../core/tables.js";
import type { ReadClient } from "../core/types.js";
import type { Servers } from "../places/servers.js";
import {
  allRooms,
  callOf,
  checkRooms,
  entryPass,
  liveKit,
  MAX_IN_ROOM,
  replaceRoom,
  retiredRooms,
  roomOf,
  setCall,
  voiceConfig,
  voiceRight,
  type VoiceRight,
  type VoiceServer,
} from "../voice.js";
import { assertNoBotIn } from "./no-bots.js";

/** What {@link VoiceRooms} needs of the rest of the chat. */
export type VoiceRoomsDeps = {
  readonly clientsOf: Subgraph["clientsOf"];
  readonly authorizationService: Subgraph["authorizationService"];
  readonly tables: Pick<Tables, "personal" | "voices">;
  readonly callers: Pick<Callers, "actor">;
  readonly servers: Pick<Servers, "isChatGone" | "loadServer">;
  readonly access: Pick<Access, "assertNotBlocked" | "barred">;
  readonly calls: () => Pick<CallBook, "answer">;
};

/** Lets people into voice rooms, and sees them out. */
export class VoiceRooms {
  constructor(private readonly deps: VoiceRoomsDeps) {}

  /**
   * Who asks to talk. On a Switchboard that checks identity only a signed-in
   * wallet: other members can see a guest's id and could take their place.
   */
  voiceUser(request: Context, claimed: string): string {
    const checksIdentity =
      this.deps.authorizationService.config.policy !== "OPEN";
    if (checksIdentity && !request.user?.address) {
      throw new GraphQLError("Sign in to join voice.", {
        extensions: { code: "SIGN_IN" },
      });
    }
    const userId = this.deps.callers.actor(request, claimed);
    if (!userId) throw new ForbiddenError("to join voice");
    return userId;
  }

  /** Lets someone into a voice channel, and out of the one they were in. */
  async joinVoice(
    read: ReadClient,
    serverId: string,
    channelId: string,
    person: {
      id: string;
      name: string;
      /** The window that asks. */
      windowId: string;
      /** It was in the call and lost it, and nobody pressed Join. */
      rejoin?: boolean;
    },
    server?: VoiceServer,
  ): Promise<{ url: string; token: string; canTalk: boolean }> {
    const config = voiceConfig();
    if (!config) {
      throw new GraphQLError("Voice isn't set up here yet.", {
        extensions: { code: "VOICE_OFF" },
      });
    }
    const { state, conversation, document } =
      await this.deps.servers.loadServer(read, serverId);
    // A conversation comes without its document.
    if (isMarkedDeleted(document ?? (await read.get(serverId)))) {
      throw chatDeleted();
    }
    assertNoBotIn(conversation);
    await this.deps.access.assertNotBlocked(conversation, person.id, "call");
    const right = voiceRight(state, person.id, channelId);
    if (right === "NONE") throw new ForbiddenError("to join this voice room");
    const live = server ?? liveKit(config);
    const db = await this.deps.tables.voices();
    const before = await callOf(db, person.id);
    // A device that slept must not take the call back from the one in use.
    if (person.rejoin && before && before.windowId !== person.windowId) {
      throw new GraphQLError("You joined voice from another device or tab.", {
        extensions: { code: "VOICE_ELSEWHERE" },
      });
    }
    let room = await roomOf(db, serverId, channelId);
    let full: boolean;
    try {
      for (;;) {
        full =
          (await live.open(room)) >= MAX_IN_ROOM &&
          !(await live.people(room)).some((p) => p.identity === person.id);
        // The channel may have got a new room meanwhile.
        const now = await roomOf(db, serverId, channelId);
        if (now === room) break;
        room = now;
      }
    } catch (error) {
      console.warn(
        `[power-chat] the voice server failed: ${(error as Error).message}`,
      );
      throw new GraphQLError(
        "We can't connect calls right now. Try again in a moment.",
        {
          extensions: { code: "VOICE_DOWN" },
        },
      );
    }
    if (full) {
      throw new GraphQLError("This room is full.", {
        extensions: { code: "VOICE_FULL" },
      });
    }
    await setCall(db, person.id, { room, windowId: person.windowId });
    if (before && before.room !== room) {
      await live.remove(before.room, person.id).catch(() => undefined);
    }
    if (conversation) {
      this.deps.calls().answer(serverId, person.id, true, person.windowId);
    }
    return {
      url: config.url,
      token: entryPass(config, person, room, right),
      canTalk: right === "TALK",
    };
  }

  /** What someone in a call may do now: the drive first, then the channel. */
  async voiceRightNow(
    serverId: string,
    channelId: string,
    personId: string,
  ): Promise<VoiceRight> {
    const address = RENOWN_ADDRESS.test(personId) ? personId : undefined;
    if (await this.deps.access.barred(serverId, address, personId))
      return "NONE";
    const { state, conversation } = await this.deps.servers.loadServer(
      this.deps.clientsOf(undefined).read,
      serverId,
    );
    if (conversation?.kind === "DIRECT") {
      const others = conversation.participants.map((p) => p.id);
      const { byThem, ofThem } = await blocksOf(
        await this.deps.tables.personal(),
        personId,
      );
      if (others.some((id) => byThem.has(id) || ofThem.has(id))) return "NONE";
    }
    return voiceRight(state, personId, channelId);
  }

  private voiceCheck: Promise<void> | null = null;

  private voiceCheckAgain = false;

  /**
   * Puts out of the voice rooms who may no longer be there. One check runs at
   * a time; asked for during one, another follows, since rights may have
   * changed after the first one read them.
   */
  checkVoice(): Promise<void> {
    const config = voiceConfig();
    if (!config) return Promise.resolve();
    if (this.voiceCheck) {
      this.voiceCheckAgain = true;
      return this.voiceCheck;
    }
    this.voiceCheck = (async () => {
      do {
        this.voiceCheckAgain = false;
        const db = await this.deps.tables.voices();
        await checkRooms({
          server: liveKit(config),
          rooms: () => allRooms(db),
          replace: (room) => replaceRoom(db, room),
          retired: () => retiredRooms(db),
          current: async (personId) => (await callOf(db, personId))?.room,
          right: (serverId, channelId, personId) =>
            this.voiceRightNow(serverId, channelId, personId),
          isGone: (serverId) => this.deps.servers.isChatGone(serverId),
        });
      } while (this.voiceCheckAgain);
    })()
      .catch((error: unknown) => {
        console.warn(
          `[power-chat] couldn't check the voice rooms: ${(error as Error).message}`,
        );
      })
      .finally(() => {
        this.voiceCheck = null;
      });
    return this.voiceCheck;
  }
}
