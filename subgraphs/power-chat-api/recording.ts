/**
 * Recordings from the first microphone to the last deleted file. Everything
 * is a step from what the tables say, taken again until it worked: a restart
 * or an outage in the middle only delays it.
 */
import { randomBytes } from "node:crypto";
import { cutSpeech, type Piece } from "./ogg.js";
import type { Recorder } from "./recorder.js";
import type {
  FileRow,
  FileState,
  LineRow,
  RecordingRow,
  RecordingStore,
} from "./recording-store.js";
import type { RecordingStorage } from "./storage.js";
import { type Transcribe, TranscriptionError } from "./transcribe.js";
import type { InRoom } from "./voice.js";

export const MAX_RECORDING_MS = 4 * 60 * 60_000;
/** A room this long without anyone ends its recording. */
export const EMPTY_MS = 90_000;
/** Text that isn't there by then is given up, until someone tries again. */
export const GIVE_UP_MS = 24 * 60 * 60_000;
/** An answer from the recorder that never came. */
const START_LOST_MS = 60_000;
const DAY_MS = 24 * 60 * 60_000;
/** Pieces sent to be transcribed at the same time. */
const AT_ONCE = 4;
const LINES_AT_ONCE = 200;

export type MeetingUpdate =
  | { kind: "SPEAKER"; id: string; name: string }
  | {
      kind: "LINES";
      lines: Array<{
        id: string;
        speakerId: string;
        startMs: number;
        endMs: number;
        text: string;
      }>;
    }
  | {
      kind: "STATUS";
      status: "TRANSCRIBING" | "READY" | "INCOMPLETE";
      endedAt?: string;
    };

export type RecordingDeps = {
  db: RecordingStore;
  recorder: Recorder;
  storage: RecordingStorage;
  transcribe: Transcribe;
  /** Before every file's name in the storage. */
  prefix: string;
  keepDays: number;
  /** The channel's room now, and who is in it. */
  roomOf: (serverId: string, channelId: string) => Promise<string>;
  people: (room: string) => Promise<InRoom[]>;
  /** Whether this person may be heard there now. */
  mayTalk: (
    serverId: string,
    channelId: string,
    userId: string,
  ) => Promise<boolean>;
  /** Writes to the meeting document; accepted isn't yet written. */
  write: (documentId: string, updates: MeetingUpdate[]) => Promise<void>;
  /** The status in the meeting document, or null when it is gone. */
  statusOf: (documentId: string) => Promise<string | null>;
  removeDocument: (documentId: string) => Promise<void>;
  changed: (recording: RecordingRow) => void;
  now: () => number;
};

const newId = () => randomBytes(12).toString("hex");
const iso = (ms: number) => new Date(ms).toISOString();
const warn = (what: string, error: unknown) =>
  console.warn(`[power-chat] ${what}: ${(error as Error).message}`);

export function keepDays(
  env: Record<string, string | undefined> = process.env,
): number {
  const days = Number(env.RECORDING_KEEP_DAYS);
  return Number.isInteger(days) && days >= 1 && days <= 365 ? days : 30;
}

// ── what people do ────────────────────────────────────────────────────────

export async function runningIn(
  db: RecordingStore,
  serverId: string,
  channelId: string,
): Promise<RecordingRow | undefined> {
  return db
    .selectFrom("recordings")
    .selectAll()
    .where("server_id", "=", serverId)
    .where("channel_id", "=", channelId)
    .where("state", "=", "RECORDING")
    .executeTakeFirst();
}

export async function recordingById(
  db: RecordingStore,
  id: string,
): Promise<RecordingRow | undefined> {
  return db
    .selectFrom("recordings")
    .selectAll()
    .where("id", "=", id)
    .where("state", "!=", "DELETING")
    .executeTakeFirst();
}

export async function startRecording(
  db: RecordingStore,
  about: {
    serverId: string;
    channelId: string;
    channelName: string;
    title: string;
    documentId: string;
    startedBy: string;
    startedAt: string;
  },
): Promise<RecordingRow> {
  const row: RecordingRow = {
    id: newId(),
    server_id: about.serverId,
    channel_id: about.channelId,
    channel_name: about.channelName,
    title: about.title,
    document_id: about.documentId,
    state: "RECORDING",
    started_by: about.startedBy,
    started_at: about.startedAt,
    ended_at: null,
    seen_at: about.startedAt,
    problem: null,
    cleared_at: null,
  };
  await db.insertInto("recordings").values(row).execute();
  return row;
}

export async function stopRecording(
  db: RecordingStore,
  id: string,
  now: number,
): Promise<void> {
  await db
    .updateTable("recordings")
    .set({ state: "TRANSCRIBING", ended_at: iso(now) })
    .where("id", "=", id)
    .where("state", "=", "RECORDING")
    .execute();
}

/** Someone agrees to be recorded, or doesn't, or no longer does. */
export async function answer(
  db: RecordingStore,
  recordingId: string,
  person: { id: string; name: string },
  agreed: boolean,
): Promise<void> {
  const values = { user_name: person.name, agreed: agreed ? 1 : 0 };
  await db
    .insertInto("recording_answers")
    .values({ recording_id: recordingId, user_id: person.id, ...values })
    .onConflict((oc) =>
      oc.columns(["recording_id", "user_id"]).doUpdateSet(values),
    )
    .execute();
  if (agreed) return;
  // What was recorded of them so far goes too.
  await db
    .updateTable("recording_files")
    .set({ state: "UNWANTED" })
    .where("recording_id", "=", recordingId)
    .where("user_id", "=", person.id)
    .execute();
  await db
    .deleteFrom("recording_lines")
    .where("recording_id", "=", recordingId)
    .where("user_id", "=", person.id)
    .execute();
}

export async function answersOf(db: RecordingStore, recordingId: string) {
  const rows = await db
    .selectFrom("recording_answers")
    .selectAll()
    .where("recording_id", "=", recordingId)
    .execute();
  return new Map(
    rows.map((r) => [r.user_id, { name: r.user_name, agreed: r.agreed === 1 }]),
  );
}

export async function filesOf(
  db: RecordingStore,
  recordingId: string,
): Promise<FileRow[]> {
  return db
    .selectFrom("recording_files")
    .selectAll()
    .where("recording_id", "=", recordingId)
    .orderBy("created_at")
    .execute();
}

export async function deleteRecording(
  db: RecordingStore,
  id: string,
): Promise<void> {
  await db
    .updateTable("recordings")
    .set({ state: "DELETING" })
    .where("id", "=", id)
    .execute();
}

/** Tries the missing text again; false when the sound is gone. */
export async function tryAgain(
  db: RecordingStore,
  id: string,
): Promise<boolean> {
  const row = await recordingById(db, id);
  if (row?.state !== "INCOMPLETE" || row.cleared_at) return false;
  paused.delete(db);
  await db
    .updateTable("recording_files")
    .set({ state: "STORED", tries: 0, next_try: null })
    .where("recording_id", "=", id)
    .where("state", "=", "LOST")
    .where("started_at", "is not", null)
    .execute();
  await db
    .updateTable("recordings")
    .set({ state: "TRANSCRIBING", problem: null })
    .where("id", "=", id)
    .execute();
  return true;
}

/** A line's id says which piece of which file it is, to play it. */
export const lineId = (fileId: string, piece: number) => `${fileId}-${piece}`;

/** The sound of one line, or null when it isn't kept any more. */
export async function pieceOf(
  deps: Pick<RecordingDeps, "db" | "storage">,
  recordingId: string,
  line: string,
): Promise<Buffer | null> {
  const [, fileId, piece] = /^([0-9a-f]{24})-(\d{1,5})$/.exec(line) ?? [];
  if (!fileId) return null;
  const file = (await filesOf(deps.db, recordingId)).find(
    (f) => f.id === fileId && f.state === "DONE",
  );
  const bytes = file && (await deps.storage.read(file.storage_key));
  return (bytes && cutSpeech(bytes)[Number(piece)]?.file) ?? null;
}

// ── the steps ─────────────────────────────────────────────────────────────

const setFile = (
  db: RecordingStore,
  file: FileRow,
  values: Partial<FileRow>,
  /** Someone may have taken back their word meanwhile: that stays. */
  from: FileState = file.state,
) =>
  db
    .updateTable("recording_files")
    .set(values)
    .where("id", "=", file.id)
    .where("state", "=", from)
    .execute();

/** Starts a file for every microphone that may be recorded and isn't yet. */
async function recordRoom(
  deps: RecordingDeps,
  row: RecordingRow,
): Promise<void> {
  const { db, now } = deps;
  const room = await deps.roomOf(row.server_id, row.channel_id);
  const people = await deps.people(room);
  if (people.length > 0) {
    await db
      .updateTable("recordings")
      .set({ seen_at: iso(now()) })
      .where("id", "=", row.id)
      .execute();
  }
  if (
    now() - Date.parse(row.started_at) >= MAX_RECORDING_MS ||
    (people.length === 0 && now() - Date.parse(row.seen_at) >= EMPTY_MS)
  ) {
    await stopRecording(db, row.id, now());
    deps.changed({ ...row, state: "TRANSCRIBING", ended_at: iso(now()) });
    return;
  }
  const answers = await answersOf(db, row.id);
  const files = await filesOf(db, row.id);
  await Promise.all(
    people.map(async ({ identity, microphone }) => {
      if (!microphone || !answers.get(identity)?.agreed) return;
      const has = files.some(
        (f) =>
          f.track_id === microphone &&
          f.user_id === identity &&
          f.state === "RECORDING",
      );
      if (has) return;
      if (!(await deps.mayTalk(row.server_id, row.channel_id, identity))) {
        return;
      }
      const id = newId();
      const file: FileRow = {
        id,
        recording_id: row.id,
        user_id: identity,
        room,
        track_id: microphone,
        egress_id: null,
        storage_key: [deps.prefix, row.id, `${id}.ogg`]
          .filter(Boolean)
          .join("/"),
        state: "RECORDING",
        created_at: iso(now()),
        started_at: null,
        tries: 0,
        next_try: null,
      };
      // Written first: a file nobody knows of would never be deleted.
      await db.insertInto("recording_files").values(file).execute();
      try {
        const egress = await deps.recorder.start(
          room,
          microphone,
          file.storage_key,
        );
        await db
          .updateTable("recording_files")
          .set({ egress_id: egress })
          .where("id", "=", id)
          .execute();
      } catch (error) {
        // It may run all the same; `follow` finds that out.
        warn("a recording couldn't be started", error);
      }
    }),
  );
}

/** Asks the recorder how a file is doing, and ends what should end. */
async function follow(
  deps: RecordingDeps,
  row: RecordingRow,
  file: FileRow,
): Promise<void> {
  const { db, recorder, now } = deps;
  const unwanted = file.state === "UNWANTED" || row.state === "DELETING";
  const old = now() - Date.parse(file.created_at) >= START_LOST_MS;
  const found = file.egress_id
    ? await recorder.find(file.egress_id)
    : (await recorder.inRoom(file.room)).find(
        (f) => f.key === file.storage_key,
      );
  if (!found && !old) return;
  if (found && !file.egress_id) {
    await db
      .updateTable("recording_files")
      .set({ egress_id: found.egressId })
      .where("id", "=", file.id)
      .execute();
  }
  if (found?.state === "RUNNING") {
    if (found.startedAt !== null && !file.started_at) {
      await setFile(db, file, { started_at: iso(found.startedAt) });
    }
    if (unwanted || row.state !== "RECORDING") {
      await recorder.stop(found.egressId);
    }
    return;
  }
  if (unwanted) {
    await deps.storage.remove(file.storage_key);
    await db.deleteFrom("recording_files").where("id", "=", file.id).execute();
    return;
  }
  const started = found ? found.startedAt : null;
  if (found?.state === "DONE" && started !== null) {
    await setFile(db, file, { state: "STORED", started_at: iso(started) });
    return;
  }
  // The voice server restarted and forgot it. The recorder then ends the file
  // and stores it by itself; without its time the text couldn't be placed.
  if (!found && file.started_at) {
    await setFile(db, file, {
      state: "STORED",
      next_try: iso(now() + START_LOST_MS),
    });
    return;
  }
  if (found?.error) warn("a recording failed", new Error(found.error));
  await setFile(db, file, { state: "LOST" });
}

/** Runs through a list, a few at a time; stops at the first error. */
async function some<T>(
  list: T[],
  work: (item: T) => Promise<void>,
): Promise<void> {
  const left = [...list];
  let failed: { error: unknown } | null = null;
  await Promise.all(
    Array.from({ length: AT_ONCE }, async () => {
      for (;;) {
        const next = left.shift();
        if (next === undefined || failed) return;
        try {
          await work(next);
        } catch (error) {
          failed ??= { error };
        }
      }
    }),
  );
  if (failed) throw (failed as { error: unknown }).error;
}

/** Waits a minute, then two, four and so on, but never over an hour. */
const wait = (tries: number) => Math.min(60_000 * 2 ** tries, 60 * 60_000);

/** Until when the service needn't be asked: it refused everything. */
const paused = new WeakMap<RecordingStore, number>();

/** Turns one file into lines. What was done stays when a later piece fails. */
async function transcribeFile(
  deps: RecordingDeps,
  row: RecordingRow,
  file: FileRow,
): Promise<"DONE" | "WAIT" | "STOP"> {
  const { db, now } = deps;
  if (file.next_try && Date.parse(file.next_try) > now()) return "WAIT";
  if ((paused.get(db) ?? 0) > now()) return "STOP";
  try {
    const bytes = await deps.storage.read(file.storage_key);
    if (!bytes) {
      await setFile(db, file, { state: "LOST" });
      return "DONE";
    }
    const pieces = cutSpeech(bytes);
    const known = new Set(
      (
        await db
          .selectFrom("recording_lines")
          .select("piece")
          .where("file_id", "=", file.id)
          .execute()
      ).map((line) => line.piece),
    );
    const offset = Date.parse(file.started_at!) - Date.parse(row.started_at);
    const missing = [...pieces.entries()].filter(([i]) => !known.has(i));
    await some(missing, async ([piece, cut]: [number, Piece]) => {
      const text = await deps.transcribe(cut.file);
      const line: LineRow = {
        file_id: file.id,
        piece,
        recording_id: row.id,
        user_id: file.user_id,
        start_ms: Math.max(0, offset + cut.startMs),
        end_ms: Math.max(0, offset + cut.endMs),
        text,
      };
      await db
        .insertInto("recording_lines")
        .values(line)
        .onConflict((oc) => oc.columns(["file_id", "piece"]).doNothing())
        .execute();
    });
    await setFile(db, file, { state: "DONE" });
    return "DONE";
  } catch (error) {
    warn("a recording couldn't be transcribed", error);
    const all = error instanceof TranscriptionError && error.all;
    const later = {
      tries: file.tries + 1,
      next_try: iso(now() + wait(file.tries)),
    };
    await setFile(db, file, later);
    if (all) {
      // The others needn't ask to hear the same, nor those still to come.
      paused.set(db, Date.parse(later.next_try));
      await db
        .updateTable("recording_files")
        .set(later)
        .where("state", "=", "STORED")
        .where((eb) =>
          eb.or([
            eb("next_try", "is", null),
            eb("next_try", "<", later.next_try),
          ]),
        )
        .execute();
    }
    const problem =
      error instanceof TranscriptionError
        ? error.message
        : "The recording couldn't be read.";
    if (problem !== row.problem) {
      row.problem = problem;
      await db
        .updateTable("recordings")
        .set({ problem })
        .where("id", "=", row.id)
        .execute();
      deps.changed(row);
    }
    return all ? "STOP" : "WAIT";
  }
}

/** Puts the text into the meeting document, and checks that it got there. */
async function finish(
  deps: RecordingDeps,
  row: RecordingRow,
  files: FileRow[],
): Promise<void> {
  const { db } = deps;
  const status = files.some((f) => f.state === "LOST") ? "INCOMPLETE" : "READY";
  const written = await deps.statusOf(row.document_id);
  if (written === null) {
    // Someone deleted the document: the rest goes with it.
    await deleteRecording(db, row.id);
    return;
  }
  if (written === status) {
    await db
      .updateTable("recordings")
      .set({
        state: status,
        problem:
          status === "READY"
            ? null
            : (row.problem ?? "A part couldn't be recorded."),
      })
      .where("id", "=", row.id)
      .where("state", "=", "TRANSCRIBING")
      .execute();
    deps.changed({ ...row, state: status });
    return;
  }
  const lines = await db
    .selectFrom("recording_lines")
    .selectAll()
    .where("recording_id", "=", row.id)
    .where("text", "!=", "")
    .orderBy("start_ms")
    .execute();
  const answers = await answersOf(db, row.id);
  const speakers = new Set(
    files.filter((f) => f.state !== "UNWANTED").map((f) => f.user_id),
  );
  const updates: MeetingUpdate[] = [...speakers].map((id) => ({
    kind: "SPEAKER",
    id,
    name: answers.get(id)?.name ?? id,
  }));
  for (let i = 0; i < lines.length; i += LINES_AT_ONCE) {
    updates.push({
      kind: "LINES",
      lines: lines.slice(i, i + LINES_AT_ONCE).map((line) => ({
        id: lineId(line.file_id, line.piece),
        speakerId: line.user_id,
        startMs: line.start_ms,
        endMs: line.end_ms,
        text: line.text,
      })),
    });
  }
  updates.push({
    kind: "STATUS",
    status,
    endedAt: row.ended_at ?? undefined,
  });
  await deps.write(row.document_id, updates);
}

/** Everything of a deleted recording, the row last of all. */
async function remove(deps: RecordingDeps, row: RecordingRow): Promise<void> {
  const { db, storage } = deps;
  for (const file of await filesOf(db, row.id)) {
    if (file.state === "RECORDING" || file.state === "UNWANTED") continue;
    await storage.remove(file.storage_key);
    await db.deleteFrom("recording_files").where("id", "=", file.id).execute();
  }
  if ((await filesOf(db, row.id)).length > 0) return;
  if ((await deps.statusOf(row.document_id)) !== null) {
    await deps.removeDocument(row.document_id);
    return;
  }
  for (const table of ["recording_lines", "recording_answers"] as const) {
    await db.deleteFrom(table).where("recording_id", "=", row.id).execute();
  }
  await db.deleteFrom("recordings").where("id", "=", row.id).execute();
}

/** One step at a time for each recording, whoever takes it. */
const busy = new Map<string, Promise<unknown>>();
async function alone(id: string, step: () => Promise<void>): Promise<void> {
  const mine = (busy.get(id) ?? Promise.resolve()).then(step, step);
  busy.set(id, mine);
  try {
    await mine;
  } finally {
    if (busy.get(id) === mine) busy.delete(id);
  }
}

export type Course = "RECORDING" | "TRANSCRIBING" | "DELETING";

/**
 * Takes every recording one step further; false when all are at rest. Those
 * that run are taken apart from those that end, which can take minutes.
 */
export async function advance(
  deps: RecordingDeps,
  states: Course[] = ["RECORDING", "TRANSCRIBING", "DELETING"],
): Promise<boolean> {
  const { db, now } = deps;
  const rows = await db
    .selectFrom("recordings")
    .selectAll()
    .where("state", "in", states)
    .orderBy("started_at")
    .execute();
  let stop = false;
  const read = (id: string) =>
    db
      .selectFrom("recordings")
      .selectAll()
      .where("id", "=", id)
      .executeTakeFirst();
  const step = async (id: string): Promise<void> => {
    const before = await read(id);
    if (before?.state === "RECORDING") await recordRoom(deps, before);
    const row = await read(id);
    if (!row) return;
    for (const file of await filesOf(db, id)) {
      if (file.state !== "RECORDING" && file.state !== "UNWANTED") continue;
      await follow(deps, row, file);
    }
    if (row.state === "DELETING") {
      await remove(deps, row);
      return;
    }
    // Only where it may take its time.
    if (row.state !== "TRANSCRIBING" || !states.includes("TRANSCRIBING")) {
      return;
    }
    const given =
      now() - Date.parse(row.ended_at ?? row.started_at) >= GIVE_UP_MS;
    for (const file of await filesOf(db, id)) {
      if (file.state !== "STORED") continue;
      // Asked to try again a day later, it gets its tries.
      if (given && file.tries >= 5) {
        await setFile(db, file, { state: "LOST" });
      } else if (!stop) {
        stop = (await transcribeFile(deps, row, file)) === "STOP";
      }
    }
    const after = await filesOf(db, id);
    const open = ["RECORDING", "STORED", "UNWANTED"];
    if (!after.some((f) => open.includes(f.state))) {
      await finish(deps, row, after);
    }
  };
  for (const { id } of rows) {
    await alone(id, () => step(id)).catch((error: unknown) =>
      warn("a recording has to wait", error),
    );
  }
  if (states.includes("DELETING")) await clear(deps);
  return rows.length > 0;
}

/** Deletes the sound of finished recordings when its days are over. */
async function clear(deps: RecordingDeps): Promise<void> {
  const { db, now, storage } = deps;
  const due = await db
    .selectFrom("recordings")
    .selectAll()
    .where("state", "in", ["READY", "INCOMPLETE"])
    .where("cleared_at", "is", null)
    .where("started_at", "<", iso(now() - deps.keepDays * DAY_MS))
    .execute();
  for (const row of due) {
    try {
      for (const file of await filesOf(db, row.id)) {
        await storage.remove(file.storage_key);
      }
      await db
        .updateTable("recordings")
        .set({ cleared_at: iso(now()) })
        .where("id", "=", row.id)
        .execute();
      deps.changed(row);
    } catch (error) {
      warn("a recording couldn't be deleted", error);
    }
  }
}
