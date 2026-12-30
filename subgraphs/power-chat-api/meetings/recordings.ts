/**
 * Recording meetings: starting and stopping, asking everybody inside, and who
 * may see and hear what was recorded.
 */
import {
  type Context,
  ForbiddenError,
  type Subgraph,
} from "@powerhousedao/reactor-api";
import { GraphQLError } from "graphql";
import { Meeting } from "../../../document-models/meeting/index.js";
import { serverWriter } from "../../../processors/message-index/server-writer.js";
import type { Access } from "../access/access.js";
import type { Callers } from "../access/callers.js";
import { withLock } from "../core/cache.js";
import { outcomesOf, rejection } from "../core/documents.js";
import type { Tables } from "../core/tables.js";
import { now } from "../core/time.js";
import type { Clients, ReadClient } from "../core/types.js";
import type { Names } from "../members/names.js";
import { atLeast, channelLevel } from "../permissions.js";
import type { ArchiveDrive } from "../places/archive-drive.js";
import type { Servers } from "../places/servers.js";
import type { RecordingRow, SendRow, VaultRow } from "../recording-store.js";
import {
  answer,
  answersOf,
  answersOfAll,
  keepDays,
  recordingById,
  runningIn,
  soundOf,
  startRecording,
} from "../recording.js";
import type { VoiceRooms } from "../rooms/voice-rooms.js";
import { objectStorage, storageConfig } from "../storage.js";
import { transcriptionConfig } from "../transcribe.js";
import { sendOf, shownVault, tellVault, vaultOf } from "../vault.js";
import { callOf, liveKit, roomOf, voiceConfig } from "../voice.js";
import type { Tending } from "./tending.js";

const notInCall = () =>
  new GraphQLError("Join the room first.", {
    extensions: { code: "NOT_IN_CALL" },
  });

/** What {@link Recordings} needs of the rest of the chat. */
export type RecordingsDeps = {
  readonly clientsOf: Subgraph["clientsOf"];
  readonly tables: Pick<Tables, "recordings" | "voices">;
  readonly callers: Pick<Callers, "actorFor" | "checksIdentity">;
  readonly servers: Pick<Servers, "loadServer">;
  readonly archive: Pick<ArchiveDrive, "archiveDriveId">;
  readonly access: Pick<Access, "assertCanUseServer" | "barred">;
  readonly names: Pick<Names, "namesNow">;
  readonly voice: Pick<VoiceRooms, "voiceUser">;
  readonly tending: Pick<Tending, "recordingChanged" | "tendRecordings">;
};

/** Records meetings, once everybody in them agreed. */
export class Recordings {
  constructor(private readonly deps: RecordingsDeps) {}

  /**
   * What recording needs: voice, a storage, and someone to write it down. And
   * to know who is who: where anyone may claim to be anyone, a yes is worth
   * nothing.
   */
  canRecord(): boolean {
    return (
      this.deps.callers.checksIdentity() &&
      voiceConfig() !== null &&
      storageConfig() !== null &&
      transcriptionConfig() !== null &&
      serverWriter() !== undefined
    );
  }

  /** Someone's rights over the recordings of a channel they can see. */
  private async recordingRights(
    read: ReadClient,
    serverId: string,
    channelId: string,
    viewer: string,
  ) {
    const { state } = await this.deps.servers.loadServer(read, serverId);
    const channel = state.channels.find((c) => c.id === channelId);
    const level = channelLevel(state, viewer, channel);
    if (!channel || level === "NONE") {
      throw new ForbiddenError("to see this room's recordings");
    }
    return { state, channel, manages: atLeast(level, "ADMIN") };
  }

  private asRecording(
    row: RecordingRow,
    answers: Awaited<ReturnType<typeof answersOf>>,
    viewer: string,
    manages: boolean,
    send: SendRow | undefined,
    vault: VaultRow | undefined,
    nameNow: Awaited<ReturnType<Names["namesNow"]>>,
  ) {
    return {
      vault: shownVault(send, row, vault, Date.now()),
      id: row.id,
      title: row.title,
      state: row.state,
      startedBy: row.started_by,
      startedAt: row.started_at,
      // Until the text is there, `ended_at` is when the end was noticed.
      endedAt: row.state === "TRANSCRIBING" ? row.seen_at : row.ended_at,
      problem: row.problem,
      audioUntil: row.cleared_at
        ? null
        : new Date(
            Date.parse(row.started_at) + keepDays() * 86_400_000,
          ).toISOString(),
      people: [...answers]
        .filter(([, one]) => one.agreed)
        .map(([id, { name }]) => ({ id, name: nameNow(id, name) })),
      agreed: answers.get(viewer)?.agreed ?? null,
      mine: manages || row.started_by === viewer,
    };
  }

  async listRecordings(
    read: ReadClient,
    serverId: string,
    channelId: string,
    viewer: string,
  ) {
    const { channel, manages } = await this.recordingRights(
      read,
      serverId,
      channelId,
      viewer,
    );
    const db = await this.deps.tables.recordings();
    const rows = await db
      .selectFrom("recordings")
      .selectAll()
      .where("server_id", "=", serverId)
      .where("channel_id", "=", channelId)
      .where("state", "!=", "DELETING")
      .orderBy("started_at", "desc")
      .limit(1000)
      .execute();
    const ids = rows.map((row) => row.id);
    const [answers, vault, sends] = await Promise.all([
      answersOfAll(db, ids),
      vaultOf(db, serverId),
      ids.length === 0
        ? []
        : db
            .selectFrom("meeting_sends")
            .selectAll()
            .where("recording_id", "in", ids)
            .execute(),
    ]);
    const nameNow = await this.deps.names.namesNow(serverId);
    const sendsById = new Map(sends.map((send) => [send.recording_id, send]));
    return {
      canRecord: manages && channel.kind === "VOICE" && this.canRecord(),
      items: rows.map((row) =>
        this.asRecording(
          row,
          answers.get(row.id)!,
          viewer,
          manages,
          sendsById.get(row.id),
          vault,
          nameNow,
        ),
      ),
    };
  }

  /** A recording of this server that the viewer may see, or an error. */
  async recordingFor(
    read: ReadClient,
    serverId: string,
    recordingId: string,
    viewer: string,
  ) {
    const row = await recordingById(
      await this.deps.tables.recordings(),
      recordingId,
    );
    if (!row || row.server_id !== serverId) {
      throw new GraphQLError("There is no such recording.", {
        extensions: { code: "RECORDING_NOT_FOUND" },
      });
    }
    const { state, manages } = await this.recordingRights(
      read,
      serverId,
      row.channel_id,
      viewer,
    );
    return { row, state, mine: manages || row.started_by === viewer };
  }

  /** Refuses whoever isn't in this room's call with this very window. */
  async assertInCall(
    serverId: string,
    channelId: string,
    userId: string,
    windowId: string,
  ): Promise<void> {
    const rooms = await this.deps.tables.voices();
    const [call, room] = await Promise.all([
      callOf(rooms, userId),
      roomOf(rooms, serverId, channelId),
    ]);
    // Only the window knows its id: on an open Switchboard, where anyone may
    // claim to be anyone, nobody else can say yes for them.
    if (call?.room !== room || call.windowId !== windowId) {
      throw notInCall();
    }
    // The table keeps the last call of someone who has left.
    const config = voiceConfig();
    const people = config ? await liveKit(config).people(room) : [];
    if (!people.some((p) => p.identity === userId)) throw notInCall();
  }

  /** Whether someone lets themselves be recorded; false when it has ended. */
  async answerRecording(
    request: Context,
    args: {
      serverId: string;
      recordingId: string;
      userId: string;
      windowId: string;
      agreed: boolean;
    },
  ): Promise<boolean> {
    const userId = this.deps.voice.voiceUser(request, args.userId);
    // In the order they were given: a yes takes longer to check than a no,
    // and must not come out of it as the last word.
    return withLock(`answer:${args.recordingId}:${userId}`, () =>
      this.answerInTurn(request, args, userId),
    );
  }

  private async answerInTurn(
    request: Context,
    args: Parameters<Recordings["answerRecording"]>[1],
    userId: string,
  ): Promise<boolean> {
    const db = await this.deps.tables.recordings();
    if (!args.agreed) {
      // A no needs nothing but to be theirs: not the room, which they may
      // have lost, nor a recording that still runs.
      const row = await recordingById(db, args.recordingId);
      if (!row || row.server_id !== args.serverId) return true;
      const before = (await answersOf(db, row.id)).get(userId);
      if (before || row.state === "RECORDING") {
        const name = before?.name ?? "";
        await answer(db, row.id, { id: userId, name }, false);
        this.deps.tending.recordingChanged(row);
        this.deps.tending.tendRecordings();
      }
      return true;
    }
    await this.deps.access.assertCanUseServer(args.serverId, request, userId);
    const { row, state } = await this.recordingFor(
      request.clients.read,
      args.serverId,
      args.recordingId,
      userId,
    );
    await this.assertInCall(
      args.serverId,
      row.channel_id,
      userId,
      args.windowId,
    );
    if (row.state !== "RECORDING") return false;
    // The name everyone knows them by here, not one they send along.
    const name = state.members.find((m) => m.id === userId)?.name ?? userId;
    await answer(db, row.id, { id: userId, name }, true);
    this.deps.tending.recordingChanged(row);
    this.deps.tending.tendRecordings();
    return true;
  }

  /** A recording the caller may stop, delete or retry, or an error. */
  async ownRecording(
    request: Context,
    args: { serverId: string; recordingId: string; userId: string },
  ): Promise<RecordingRow> {
    const userId = this.deps.voice.voiceUser(request, args.userId);
    await this.deps.access.assertCanUseServer(args.serverId, request, userId);
    const { row, mine } = await this.recordingFor(
      request.clients.read,
      args.serverId,
      args.recordingId,
      userId,
    );
    if (!mine) throw new ForbiddenError("to change this recording");
    return row;
  }

  /** Records the call someone is in, for everyone who then agrees. */
  async record(
    clients: Clients,
    serverId: string,
    channelId: string,
    userId: string,
    windowId: string,
  ) {
    if (!this.canRecord()) {
      throw new GraphQLError("Recording isn't set up on this Switchboard.", {
        extensions: { code: "RECORDING_OFF" },
      });
    }
    const { channel, manages } = await this.recordingRights(
      clients.read,
      serverId,
      channelId,
      userId,
    );
    if (!manages || channel.kind !== "VOICE") {
      throw new ForbiddenError("to record this room");
    }
    await this.assertInCall(serverId, channelId, userId, windowId);
    const db = await this.deps.tables.recordings();
    const row = await withLock(`record:${serverId}:${channelId}`, async () => {
      const running = await runningIn(db, serverId, channelId);
      if (running) return running;
      const startedAt = now();
      const archive = await this.deps.archive.archiveDriveId(clients);
      const document = await clients.read.newDocument("powerchat/meeting", {
        name: `Meeting in ${channel.name}`,
      });
      const created = await clients.write.create(document, archive);
      await created.written;
      const handle = await clients.write.execute(created.documentId, "main", [
        Meeting.actions.startMeeting({
          title: channel.name,
          serverId,
          channelId,
          channelName: channel.name,
          private: channel.private === true,
          startedBy: userId,
          startedAt,
        }),
      ]);
      const { job } = await handle.readable;
      const failed = outcomesOf(job).find((o) => o.kind !== "applied");
      if (failed) throw rejection(failed);
      const started = await startRecording(db, {
        serverId,
        channelId,
        channelName: channel.name,
        title: channel.name,
        documentId: created.documentId,
        startedBy: userId,
        startedAt,
      });
      // Before anyone is asked: the question says where the text goes.
      await tellVault(db, started, channel.private === true);
      return started;
    });
    this.deps.tending.recordingChanged(row);
    this.deps.tending.tendRecordings();
    const [answers, send, vault] = await Promise.all([
      answersOf(db, row.id),
      sendOf(db, row.id),
      vaultOf(db, serverId),
    ]);
    return this.asRecording(
      row,
      answers,
      userId,
      manages,
      send,
      vault,
      await this.deps.names.namesNow(serverId),
    );
  }

  /** The sound of one line, for whoever may read it. */
  async serveLine(
    recordingId: string,
    line: string,
    address: string | undefined,
    claimed: string,
  ): Promise<Response> {
    const missing = () =>
      Response.json({ error: "No such recording." }, { status: 404 });
    const db = await this.deps.tables.recordings();
    const row = await recordingById(db, recordingId);
    const storage = storageConfig();
    if (!row || row.cleared_at || !storage) return missing();
    try {
      if (await this.deps.access.barred(row.server_id, address, claimed))
        return missing();
      await this.recordingRights(
        this.deps.clientsOf(undefined).read,
        row.server_id,
        row.channel_id,
        this.deps.callers.actorFor(address, claimed),
      );
    } catch {
      return missing();
    }
    const sound = await soundOf(
      { db, storage: objectStorage(storage) },
      row.id,
      line,
    );
    if (!sound) return missing();
    return new Response(new Uint8Array(sound), {
      headers: {
        "content-type": "audio/ogg",
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff",
      },
    });
  }
}
