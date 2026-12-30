/**
 * What goes on after a meeting without anybody asking: a recording ends, is
 * written down and summed up, goes into a vault, and is deleted in time.
 */
import type { Subgraph } from "@powerhousedao/reactor-api";
import { Meeting } from "../../../document-models/meeting/index.js";
import { serverWriter } from "../../../processors/message-index/server-writer.js";
import { publish } from "../bus.js";
import type { Tables } from "../core/tables.js";
import { now } from "../core/time.js";
import type { Names } from "../members/names.js";
import { can } from "../permissions.js";
import type { Servers } from "../places/servers.js";
import { liveKitRecorder } from "../recorder.js";
import type { RecordingRow } from "../recording-store.js";
import {
  dropOrphans,
  keepDays,
  type RecordingDeps,
  record as takeRecordings,
  tidy,
  transcribe as transcribeRecordings,
} from "../recording.js";
import type { VoiceRooms } from "../rooms/voice-rooms.js";
import { objectStorage, storageConfig } from "../storage.js";
import { summarizer, summaryConfig } from "../summary.js";
import { transcriber, transcriptionConfig } from "../transcribe.js";
import { tendVault, type VaultDeps } from "../vault.js";
import { liveKit, roomOf, voiceConfig } from "../voice.js";

/** What {@link Tending} needs of the rest of the chat. */
export type TendingDeps = {
  readonly clientsOf: Subgraph["clientsOf"];
  readonly authorizationService: Subgraph["authorizationService"];
  readonly tables: Pick<Tables, "recordings" | "voices">;
  readonly servers: Pick<Servers, "chatNow" | "documentOrNull" | "loadServer">;
  readonly names: Pick<Names, "namesNow">;
  readonly voice: Pick<VoiceRooms, "voiceRightNow">;
  /** Whether this subgraph is stopped, or replaced after a change of the code. */
  readonly isClosed: () => boolean;
};

/** Moves recordings on, step by step. */
export class Tending {
  constructor(private readonly deps: TendingDeps) {}

  recordingChanged(row: RecordingRow): void {
    publish({
      kind: "RECORDING",
      serverId: row.server_id,
      channelId: row.channel_id,
      at: now(),
    });
  }

  /**
   * Takes the recordings further, and goes on until all are at rest. Those
   * that run don't wait for the text of others.
   */
  tendRecordings(): void {
    void this.tend("live", takeRecordings);
    void this.tend("ended", async (deps) => {
      const more = await transcribeRecordings(deps);
      // On its own: a slow text model must not hold up the next meeting.
      this.tendVaults();
      return more;
    });
    void this.tend("unwanted", async (deps) => {
      if (Date.now() - this.orphansAt > 10 * 60_000) {
        this.orphansAt = Date.now();
        await dropOrphans(deps);
      }
      return tidy(deps);
    });
  }

  tendVaults(): void {
    void this.tend("vault", async () => tendVault(await this.vaultDeps()));
  }

  /** One pass at a time and one timer for each, however often it is asked. */
  private async tend(
    which: string,
    pass: (deps: RecordingDeps) => Promise<boolean>,
  ): Promise<void> {
    const course = this.courses.get(which) ?? { again: false, busy: false };
    this.courses.set(which, course);
    if (course.busy) {
      course.again = true;
      return;
    }
    course.busy = true;
    clearTimeout(course.timer);
    let more = false;
    try {
      const deps = await this.recordingDeps();
      do {
        course.again = false;
        more = deps !== null && (await pass(deps));
      } while (course.again && !this.deps.isClosed());
    } catch (error) {
      console.warn(
        `[power-chat] couldn't look after the recordings: ${(error as Error).message}`,
      );
    } finally {
      course.busy = false;
    }
    if (!more || this.deps.isClosed()) return;
    course.timer = setTimeout(() => {
      if (!this.deps.isClosed()) void this.tend(which, pass);
    }, 3000);
    course.timer.unref();
  }

  /** Leaves the courses where they are, for the next process to go on. */
  stopTending(): void {
    for (const { timer } of this.courses.values()) clearTimeout(timer);
  }

  private courses = new Map<
    string,
    { again: boolean; busy: boolean; timer?: ReturnType<typeof setTimeout> }
  >();

  private orphansAt = 0;

  /**
   * Also with only a part of it set up: what runs must still end, and what
   * is to be deleted must go.
   */
  private async recordingDeps(): Promise<RecordingDeps | null> {
    const voice = voiceConfig();
    const storage = storageConfig();
    const transcription = transcriptionConfig();
    const writer = serverWriter();
    if (!writer) return null;
    const silent = () => Promise.reject(new Error("Voice isn't set up."));
    const none = () =>
      Promise.reject(new Error("The recording storage isn't set up."));
    const rooms = await this.deps.tables.voices();
    const live = voice && liveKit(voice);
    const read = this.deps.clientsOf(undefined).read;
    return {
      db: await this.deps.tables.recordings(),
      recorder: voice
        ? liveKitRecorder(voice, storage)
        : { start: silent, stop: silent, find: silent, inRoom: silent },
      storage: storage
        ? objectStorage(storage)
        : { stream: none, part: none, remove: none },
      transcribe: transcription && transcriber(transcription),
      prefix: storage?.prefix ?? "",
      keepDays: keepDays(),
      roomOf: (serverId, channelId) => roomOf(rooms, serverId, channelId),
      people: async (room) => {
        if (!live) return silent();
        return (await live.among([room])).length > 0 ? live.people(room) : [];
      },
      mayTalk: async (serverId, channelId, userId) =>
        (await this.deps.voice.voiceRightNow(serverId, channelId, userId)) ===
        "TALK",
      exists: async (serverId, channelId) => {
        const document = await this.deps.servers.documentOrNull(serverId);
        if (!document) return false;
        const { state } = await this.deps.servers.loadServer(read, serverId);
        return state.channels.some((c) => c.id === channelId);
      },
      setStatus: async (documentId, status, endedAt) => {
        await writer.execute(documentId, "main", [
          Meeting.actions.setMeetingStatus({ status, endedAt }),
        ]);
      },
      statusOf: async (documentId) => {
        const document = await this.deps.servers.documentOrNull(documentId);
        if (!Meeting.utils.isDocumentOfType(document)) return null;
        const { status, endedAt } = document.state.global;
        return { status: status ?? "NONE", endedAt: endedAt ?? null };
      },
      removeDocument: async (documentId) => {
        await writer.deleteDocument(documentId, "none");
      },
      changed: (row) => this.recordingChanged(row),
      now: () => Date.now(),
    };
  }

  async vaultDeps(): Promise<VaultDeps> {
    const summary = summaryConfig();
    const read = this.deps.clientsOf(undefined).read;
    return {
      db: await this.deps.tables.recordings(),
      summarize: summary && summarizer(summary),
      isPrivate: async (serverId, channelId) => {
        const { state } = await this.deps.servers.loadServer(read, serverId);
        const channel = state.channels.find((c) => c.id === channelId);
        // One that is gone may have been private.
        return !channel || !!channel.private;
      },
      newSource: async () => {
        const { header } = await read.newDocument("bai/source");
        const { id, sig, createdAtUtcIso, protocolVersions } = header;
        return {
          id,
          header: JSON.stringify({
            id,
            sig,
            createdAtUtcIso,
            protocolVersions,
          }),
        };
      },
      arrival: async (sourceId, driveId) => {
        const source = await this.deps.servers.documentOrNull(sourceId);
        const { content, status } = ((
          source?.state as { global?: unknown } | undefined
        )?.global ?? {}) as {
          content?: string | null;
          status?: string | null;
        };
        if (!content) return "NONE";
        // The workflow sets the status last, when its task is there too. A
        // vault without a pipeline gets no task, and its source stays new.
        if (status !== "INBOX") return "ALL";
        const queues = await read.find({
          type: "bai/pipeline-queue",
          parentId: driveId,
        });
        return source && queues.results.length > 0
          ? { textSince: source.header.lastModifiedAtUtcIso }
          : "ALL";
      },
      mayChoose: async (vault) => {
        const state = await this.deps.servers.chatNow(vault.server_id);
        return (
          state !== null &&
          can(state, vault.set_by, "MANAGE_SERVER") &&
          (await this.managesDrive(vault.drive_id, vault.set_by))
        );
      },
      names: (serverId) => this.deps.names.namesNow(serverId),
      changed: (row) => this.recordingChanged(row),
      now: () => Date.now(),
    };
  }

  managesDrive(driveId: string, address: string | undefined) {
    return this.deps.authorizationService.canManage(
      driveId as Parameters<typeof this.deps.authorizationService.canManage>[0],
      address?.toLowerCase(),
    );
  }
}
