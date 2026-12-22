/**
 * Recordings from the first microphone to the last deleted file. Everything
 * is a step from what the tables say, taken again until it worked: a restart
 * or an outage in the middle only delays it.
 *
 * What people say always wins over what runs. `answer` first writes down the
 * answer and then marks the files; whoever adds a file or a line does it the
 * other way round: add, then look whether it is still wanted. So whichever
 * comes last sees the other.
 */
import { randomBytes } from "node:crypto";
import { cutOut, findSpeech, type Piece } from "./ogg.js";
import type { Recorder } from "./recorder.js";
import type {
  FileRow,
  FileState,
  RecordingRow,
  RecordingStore,
} from "./recording-store.js";
import type { RecordingStorage } from "./storage.js";
import { type Transcribe, TranscriptionError } from "./transcribe.js";
import type { InRoom } from "./voice.js";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
export const MAX_RECORDING_MS = 4 * 60 * MINUTE;
/** A room this long without anyone ends its recording. */
export const EMPTY_MS = 90_000;
/** Text that isn't there by then is given up, until someone tries again. */
export const GIVE_UP_MS = DAY;
/** An answer from the recorder that never came. */
const START_LOST_MS = MINUTE;
/**
 * A recorder nobody hears from may still store its file: for so long an
 * unwanted one is deleted again and again.
 */
export const LATE_FILE_MS = 6 * 60 * MINUTE;
/** So often one microphone may fail before it is left alone. */
const MAX_FAILS = 3;
/** Pieces sent to be transcribed at the same time. */
const AT_ONCE = 4;

export type RecordingDeps = {
  db: RecordingStore;
  recorder: Recorder;
  storage: RecordingStorage;
  /** Null while transcription isn't set up: the text waits. */
  transcribe: Transcribe | null;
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
  /** False once the channel or its server is gone; throws when unknown. */
  exists: (serverId: string, channelId: string) => Promise<boolean>;
  /** Tells the meeting document; accepted isn't yet written. */
  setStatus: (
    documentId: string,
    status: "READY" | "INCOMPLETE",
    endedAt: string | null,
  ) => Promise<void>;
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

const rowOf = (db: RecordingStore, id: string) =>
  db
    .selectFrom("recordings")
    .selectAll()
    .where("id", "=", id)
    .executeTakeFirst();

export async function recordingById(
  db: RecordingStore,
  id: string,
): Promise<RecordingRow | undefined> {
  const row = await rowOf(db, id);
  return row?.state === "DELETING" ? undefined : row;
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
    give_up_at: null,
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
    .set({
      state: "TRANSCRIBING",
      ended_at: iso(now),
      give_up_at: iso(now + GIVE_UP_MS),
    })
    .where("id", "=", id)
    .where("state", "=", "RECORDING")
    .execute();
}

/**
 * Someone agrees to be recorded, or doesn't, or no longer does. A no counts
 * at any time, after the meeting too: their sound and their words go.
 */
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
  if (!agreed) await forget(db, recordingId, person.id);
}

/** Has files deleted, and deletes the words at once. */
async function forget(
  db: RecordingStore,
  recordingId: string,
  userId?: string,
): Promise<void> {
  let files = db
    .updateTable("recording_files")
    .set({ state: "UNWANTED", next_try: null })
    .where("recording_id", "=", recordingId)
    .where("state", "!=", "UNWANTED");
  let lines = db
    .deleteFrom("recording_lines")
    .where("recording_id", "=", recordingId);
  if (userId !== undefined) {
    files = files.where("user_id", "=", userId);
    lines = lines.where("user_id", "=", userId);
  }
  await files.execute();
  await lines.execute();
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
  await forget(db, id);
}

/** Tries the missing text again; false when the sound is gone. */
export async function tryAgain(
  db: RecordingStore,
  id: string,
  now: number,
): Promise<boolean> {
  const row = await recordingById(db, id);
  if (row?.state !== "INCOMPLETE" || row.cleared_at) return false;
  paused.delete(db);
  const lost = await db
    .updateTable("recording_files")
    .set({ state: "STORED", tries: 0, next_try: null })
    .where("recording_id", "=", id)
    .where("state", "=", "LOST")
    .where("started_at", "is not", null)
    .returning("id")
    .execute();
  if (lost.length === 0) return false;
  await db
    .updateTable("recordings")
    .set({
      state: "TRANSCRIBING",
      problem: null,
      give_up_at: iso(now + GIVE_UP_MS),
    })
    .where("id", "=", id)
    .where("state", "=", "INCOMPLETE")
    .execute();
  return true;
}

export type Line = {
  id: string;
  speakerId: string;
  startMs: number;
  endMs: number;
  text: string;
};

/** What was said, in order, by those who agree to it. */
export async function linesOf(
  db: RecordingStore,
  recordingId: string,
): Promise<Line[]> {
  const rows = await db
    .selectFrom("recording_lines as line")
    .innerJoin("recording_files as file", "file.id", "line.file_id")
    .select([
      "line.file_id",
      "line.piece",
      "line.user_id",
      "line.start_ms",
      "line.end_ms",
      "line.text",
    ])
    .where("line.recording_id", "=", recordingId)
    .where("file.state", "!=", "UNWANTED")
    .where("line.text", "!=", "")
    .orderBy("line.start_ms")
    .orderBy("line.file_id")
    .execute();
  return rows.map((row) => ({
    id: `${row.file_id}-${row.piece}`,
    speakerId: row.user_id,
    startMs: row.start_ms,
    endMs: row.end_ms,
    text: row.text,
  }));
}

/** The sound of one line, or null when it isn't kept any more. */
export async function soundOf(
  deps: Pick<RecordingDeps, "db" | "storage">,
  recordingId: string,
  lineId: string,
): Promise<Buffer | null> {
  const [, fileId, piece] = /^([0-9a-f]{24})-(\d{1,5})$/.exec(lineId) ?? [];
  if (!fileId) return null;
  const row = await deps.db
    .selectFrom("recording_lines as line")
    .innerJoin("recording_files as file", "file.id", "line.file_id")
    .select([
      "file.storage_key",
      "line.from_sample",
      "line.to_sample",
      "line.from_byte",
      "line.to_byte",
    ])
    .where("line.recording_id", "=", recordingId)
    .where("line.file_id", "=", fileId)
    .where("line.piece", "=", Number(piece))
    .where("file.state", "!=", "UNWANTED")
    .executeTakeFirst();
  if (!row) return null;
  const bytes = await deps.storage.part(
    row.storage_key,
    row.from_byte,
    row.to_byte,
  );
  return bytes && cutOut(bytes, { from: row.from_sample, to: row.to_sample });
}

// ── while it runs ─────────────────────────────────────────────────────────

const setFile = (
  db: RecordingStore,
  file: FileRow,
  values: Partial<FileRow>,
  /** Someone may have said no meanwhile: that stays. */
  from: FileState = file.state,
) =>
  db
    .updateTable("recording_files")
    .set(values)
    .where("id", "=", file.id)
    .where("state", "=", from)
    .execute();

/** Whether someone agrees at this moment, to a recording in this state. */
async function agrees(
  db: RecordingStore,
  recordingId: string,
  userId: string,
): Promise<boolean> {
  const [row, answers] = await Promise.all([
    rowOf(db, recordingId),
    answersOf(db, recordingId),
  ]);
  return row?.state === "RECORDING" && answers.get(userId)?.agreed === true;
}

async function setProblem(
  deps: RecordingDeps,
  row: RecordingRow,
  problem: string,
): Promise<void> {
  if (problem === row.problem) return;
  row.problem = problem;
  await deps.db
    .updateTable("recordings")
    .set({ problem })
    .where("id", "=", row.id)
    .execute();
  deps.changed(row);
}

async function recordPerson(
  deps: RecordingDeps,
  row: RecordingRow,
  room: string,
  userId: string,
  trackId: string,
  before: FileRow[],
): Promise<void> {
  const { db, now } = deps;
  const same = before.filter(
    (f) => f.track_id === trackId && f.user_id === userId,
  );
  if (same.some((f) => f.state === "RECORDING")) return;
  const failed = same.filter((f) => f.state === "LOST");
  if (failed.length > 0) {
    await setProblem(deps, row, "A part couldn't be recorded.");
    const last = Date.parse(failed.at(-1)!.created_at);
    if (failed.length >= MAX_FAILS || now() - last < wait(failed.length)) {
      return;
    }
  }
  if (!(await deps.mayTalk(row.server_id, row.channel_id, userId))) return;
  const id = newId();
  const file: FileRow = {
    id,
    recording_id: row.id,
    user_id: userId,
    room,
    track_id: trackId,
    egress_id: null,
    storage_key: [deps.prefix, row.id, `${id}.ogg`].filter(Boolean).join("/"),
    state: "RECORDING",
    created_at: iso(now()),
    started_at: null,
    tries: 0,
    next_try: null,
  };
  // Written first: a file nobody knows of would never be deleted.
  await db.insertInto("recording_files").values(file).execute();
  if (!(await agrees(db, row.id, userId))) {
    await db.deleteFrom("recording_files").where("id", "=", id).execute();
    return;
  }
  // A no from here on finds the file, and `discard` ends it.
  try {
    const egress = await deps.recorder.start(room, trackId, file.storage_key);
    await db
      .updateTable("recording_files")
      .set({ egress_id: egress })
      .where("id", "=", id)
      .execute();
    // Said no while it started: not a moment longer.
    if (!(await agrees(db, row.id, userId))) await deps.recorder.stop(egress);
  } catch (error) {
    // It may run all the same; `follow` finds that out.
    warn("a recording couldn't be started", error);
  }
}

/** Starts a file for every microphone that may be recorded and isn't yet. */
async function recordRoom(
  deps: RecordingDeps,
  row: RecordingRow,
): Promise<void> {
  const { db, now } = deps;
  if (now() - Date.parse(row.started_at) >= MAX_RECORDING_MS) {
    await stopRecording(db, row.id, now());
    deps.changed(row);
    return;
  }
  const room = await deps.roomOf(row.server_id, row.channel_id);
  const people = await deps.people(room);
  if (people.length > 0) {
    await db
      .updateTable("recordings")
      .set({ seen_at: iso(now()) })
      .where("id", "=", row.id)
      .execute();
  } else if (now() - Date.parse(row.seen_at) >= EMPTY_MS) {
    await stopRecording(db, row.id, now());
    deps.changed(row);
    return;
  }
  const answers = await answersOf(db, row.id);
  const files = await filesOf(db, row.id);
  for (const { identity, microphone } of people) {
    if (!microphone || !answers.get(identity)?.agreed) continue;
    // What goes wrong for one must not keep the others from it.
    await recordPerson(deps, row, room, identity, microphone, files).catch(
      (error: unknown) => warn("someone couldn't be recorded", error),
    );
  }
}

const recorded = (deps: RecordingDeps, file: FileRow) =>
  file.egress_id
    ? deps.recorder.find(file.egress_id)
    : deps.recorder
        .inRoom(file.room)
        .then((all) => all.find((f) => f.key === file.storage_key) ?? null);

/** Asks the recorder how a file is doing, and ends it with the recording. */
async function follow(
  deps: RecordingDeps,
  row: RecordingRow,
  file: FileRow,
): Promise<void> {
  const { db, now } = deps;
  const found = await recorded(deps, file);
  if (!found && now() - Date.parse(file.created_at) < START_LOST_MS) return;
  if (found?.state === "RUNNING") {
    await setFile(db, file, {
      egress_id: found.egressId,
      started_at:
        file.started_at ??
        (found.startedAt === null ? null : iso(found.startedAt)),
    });
    if (row.state !== "RECORDING") await deps.recorder.stop(found.egressId);
    return;
  }
  if (found?.state === "DONE" && found.startedAt !== null) {
    await setFile(db, file, {
      state: "STORED",
      started_at: iso(found.startedAt),
    });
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

// ── what nobody wants ─────────────────────────────────────────────────────

/** Ends an unwanted file and deletes it, for as long as it may still come. */
async function discard(deps: RecordingDeps, file: FileRow): Promise<void> {
  const { db, now, recorder, storage } = deps;
  const found = await recorded(deps, file);
  if (found?.state === "RUNNING") {
    await recorder.stop(found.egressId);
    return;
  }
  await storage.remove(file.storage_key);
  const over =
    found !== null || now() - Date.parse(file.created_at) >= LATE_FILE_MS;
  if (over) {
    await db
      .deleteFrom("recording_lines")
      .where("file_id", "=", file.id)
      .execute();
    await db.deleteFrom("recording_files").where("id", "=", file.id).execute();
  } else {
    // It may be about to start, too.
    const young = now() - Date.parse(file.created_at) < 2 * START_LOST_MS;
    const later = young ? 5000 : 10 * MINUTE;
    await setFile(db, file, { next_try: iso(now() + later) });
  }
}

/** What is left of a deleted recording; the row goes last of all. */
async function removeRest(
  deps: RecordingDeps,
  row: RecordingRow,
): Promise<void> {
  const { db } = deps;
  await forget(db, row.id);
  if ((await deps.statusOf(row.document_id)) !== null) {
    await deps.removeDocument(row.document_id);
    return;
  }
  if ((await filesOf(db, row.id)).length > 0) return;
  await db
    .deleteFrom("recording_answers")
    .where("recording_id", "=", row.id)
    .execute();
  await db.deleteFrom("recordings").where("id", "=", row.id).execute();
}

const due = (file: FileRow, now: number) =>
  !file.next_try || Date.parse(file.next_try) <= now;

/** Everything that is to be deleted. True while there is more to do soon. */
export async function tidy(deps: RecordingDeps): Promise<boolean> {
  const { db, now, storage } = deps;
  let done = 0;
  const each = async <T>(
    list: T[],
    what: string,
    work: (item: T) => Promise<void>,
  ) => {
    for (const item of list) {
      try {
        await work(item);
        done += 1;
      } catch (error) {
        warn(what, error);
      }
    }
  };
  const unwanted = (
    await db
      .selectFrom("recording_files")
      .selectAll()
      .where("state", "=", "UNWANTED")
      .execute()
  ).filter((file) => due(file, now()));
  await each(unwanted, "a recording couldn't be deleted", (file) =>
    discard(deps, file),
  );
  const rows = await db.selectFrom("recordings").selectAll().execute();
  const deleting = rows.filter((row) => row.state === "DELETING");
  await each(deleting, "a recording couldn't be deleted", (row) =>
    removeRest(deps, row),
  );
  // The sound of every recording that ended, when its days are over.
  const old = iso(now() - deps.keepDays * DAY);
  await each(
    rows.filter(
      (row) =>
        row.state !== "RECORDING" &&
        row.state !== "DELETING" &&
        !row.cleared_at &&
        row.started_at < old,
    ),
    "a recording couldn't be deleted",
    async (row) => {
      for (const file of await filesOf(db, row.id)) {
        await storage.remove(file.storage_key);
        await setFile(db, file, { state: "LOST" }, "STORED");
      }
      await db
        .updateTable("recordings")
        .set({ cleared_at: iso(now()) })
        .where("id", "=", row.id)
        .execute();
      deps.changed(row);
    },
  );
  // What failed is tried again too, but not at once.
  return done > 0;
}

/** Recordings whose channel or server is gone: nobody could delete them. */
export async function dropOrphans(deps: RecordingDeps): Promise<void> {
  const { db } = deps;
  const rows = await db
    .selectFrom("recordings")
    .select(["id", "server_id", "channel_id"])
    .where("state", "!=", "DELETING")
    .execute();
  const known = new Map<string, Promise<boolean>>();
  for (const row of rows) {
    const key = `${row.server_id} ${row.channel_id}`;
    if (!known.has(key)) {
      known.set(key, deps.exists(row.server_id, row.channel_id));
    }
    try {
      if (!(await known.get(key))) await deleteRecording(db, row.id);
    } catch (error) {
      warn("a recording's room couldn't be looked up", error);
    }
  }
}

// ── the text ──────────────────────────────────────────────────────────────

/** Until when the service needn't be asked: it refused everything. */
const paused = new WeakMap<RecordingStore, number>();

/** Waits a minute, then two, four and so on, but never over an hour. */
function wait(tries: number): number {
  return Math.min(MINUTE * 2 ** tries, 60 * MINUTE);
}

/** Runs through a list, a few at a time; stops at the first error. */
async function some<T>(
  list: T[],
  work: (item: T) => Promise<void>,
): Promise<void> {
  const left = [...list];
  const failed: unknown[] = [];
  await Promise.all(
    Array.from({ length: AT_ONCE }, async () => {
      while (failed.length === 0) {
        const next = left.shift();
        if (next === undefined) return;
        await work(next).catch((error: unknown) => failed.push(error));
      }
    }),
  );
  if (failed.length > 0) throw failed[0];
}

class NoLongerWanted extends Error {}

/** Whether a file's text is still to be had: nobody said no or deleted it. */
async function stillWanted(db: RecordingStore, file: FileRow) {
  const now = await db
    .selectFrom("recording_files")
    .select("state")
    .where("id", "=", file.id)
    .executeTakeFirst();
  return now?.state === "STORED";
}

async function writeDown(
  deps: RecordingDeps,
  row: RecordingRow,
  file: FileRow,
  piece: number,
  cut: Piece,
): Promise<void> {
  const { db } = deps;
  if (!(await stillWanted(db, file))) throw new NoLongerWanted();
  const bytes = await deps.storage.part(
    file.storage_key,
    cut.fromByte,
    cut.toByte,
  );
  if (!bytes) throw new Error("The file is gone.");
  // Asked again after the download: it is the last moment to hold it back.
  if (!(await stillWanted(db, file))) throw new NoLongerWanted();
  const text = await deps.transcribe!(cutOut(bytes, cut));
  const offset = Date.parse(file.started_at!) - Date.parse(row.started_at);
  await db
    .insertInto("recording_lines")
    .values({
      file_id: file.id,
      piece,
      recording_id: row.id,
      user_id: file.user_id,
      start_ms: Math.max(0, offset + cut.startMs),
      end_ms: Math.max(0, offset + cut.endMs),
      text,
      from_sample: cut.from,
      to_sample: cut.to,
      from_byte: cut.fromByte,
      to_byte: cut.toByte,
    })
    .onConflict((oc) => oc.columns(["file_id", "piece"]).doNothing())
    .execute();
  if (!(await stillWanted(db, file))) {
    await db
      .deleteFrom("recording_lines")
      .where("file_id", "=", file.id)
      .execute();
    throw new NoLongerWanted();
  }
}

/** Turns one file into lines. What was done stays when a later piece fails. */
async function transcribeFile(
  deps: RecordingDeps,
  row: RecordingRow,
  file: FileRow,
): Promise<void> {
  const { db, now } = deps;
  try {
    const chunks = await deps.storage.stream(file.storage_key);
    if (!chunks) {
      await setFile(db, file, { state: "LOST" });
      return;
    }
    let pieces: Piece[];
    try {
      pieces = await findSpeech(chunks);
    } catch (error) {
      if (!/Ogg|Opus/.test((error as Error).message)) throw error;
      // It won't get better.
      warn("a recording can't be read", error);
      await setFile(db, file, { state: "LOST", started_at: null });
      return;
    }
    // Nobody speaks for longer than the meeting was: it would only cost.
    const most =
      Date.parse(row.ended_at ?? iso(now())) -
      Date.parse(file.started_at!) +
      MINUTE;
    const known = new Set(
      (
        await db
          .selectFrom("recording_lines")
          .select("piece")
          .where("file_id", "=", file.id)
          .execute()
      ).map((line) => line.piece),
    );
    await some(
      [...pieces.entries()].filter(
        ([piece, cut]) => !known.has(piece) && cut.endMs <= most,
      ),
      ([piece, cut]) => writeDown(deps, row, file, piece, cut),
    );
    await setFile(db, file, { state: "DONE" });
  } catch (error) {
    if (error instanceof NoLongerWanted) return;
    warn("a recording couldn't be transcribed", error);
    const next = now() + wait(file.tries);
    if (error instanceof TranscriptionError && error.all) paused.set(db, next);
    await setFile(db, file, { tries: file.tries + 1, next_try: iso(next) });
    await setProblem(
      deps,
      row,
      error instanceof TranscriptionError
        ? error.message
        : "The recording couldn't be read.",
    );
  }
}

/** Says in the meeting document that the text is there, and checks it. */
async function finish(
  deps: RecordingDeps,
  row: RecordingRow,
  files: FileRow[],
): Promise<void> {
  const { db } = deps;
  const status = files.some((f) => f.state === "LOST") ? "INCOMPLETE" : "READY";
  const written = await deps.statusOf(row.document_id);
  if (written !== null && written !== status) {
    await deps.setStatus(row.document_id, status, row.ended_at);
    return;
  }
  // Without its document the text is there all the same.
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
}

// ── the steps ─────────────────────────────────────────────────────────────

async function followAll(deps: RecordingDeps, id: string): Promise<void> {
  const row = await rowOf(deps.db, id);
  if (!row) return;
  for (const file of await filesOf(deps.db, id)) {
    if (file.state !== "RECORDING") continue;
    await follow(deps, row, file).catch((error: unknown) =>
      warn("a recording couldn't be followed", error),
    );
  }
}

const inState = (db: RecordingStore, state: RecordingRow["state"]) =>
  db
    .selectFrom("recordings")
    .selectAll()
    .where("state", "=", state)
    .orderBy("started_at")
    .execute();

/** The recordings that run. True while there are any. */
export async function record(deps: RecordingDeps): Promise<boolean> {
  const rows = await inState(deps.db, "RECORDING");
  for (const row of rows) {
    await recordRoom(deps, row).catch((error: unknown) =>
      warn("a recording has to wait", error),
    );
    await followAll(deps, row.id);
  }
  return rows.length > 0;
}

/** The text of those that ended. True while there is more to do soon. */
export async function transcribe(deps: RecordingDeps): Promise<boolean> {
  const { db, now } = deps;
  const rows = await inState(db, "TRANSCRIBING");
  for (const row of rows) await followAll(deps, row.id);
  // The least tried first, whoever's it is, so that one that always fails
  // doesn't keep the others waiting.
  const files = (
    await Promise.all(rows.map((row) => filesOf(db, row.id)))
  ).flatMap((list, i) => list.map((file) => ({ file, row: rows[i] })));
  files.sort((a, b) => a.file.tries - b.file.tries);
  let soon = false;
  for (const { file, row } of files) {
    if (file.state !== "STORED") {
      soon ||= file.state === "RECORDING";
      continue;
    }
    if (row.give_up_at && Date.parse(row.give_up_at) <= now()) {
      await setFile(db, file, { state: "LOST" });
    } else if (!deps.transcribe) {
      await setProblem(deps, row, "Transcription isn't set up.");
    } else if (due(file, now()) && (paused.get(db) ?? 0) <= now()) {
      await transcribeFile(deps, row, file);
      soon = true;
    }
  }
  for (const { id } of rows) {
    const [row, list] = await Promise.all([rowOf(db, id), filesOf(db, id)]);
    if (row?.state !== "TRANSCRIBING") continue;
    if (list.some((f) => f.state === "RECORDING" || f.state === "STORED")) {
      continue;
    }
    await finish(deps, row, list).catch((error: unknown) =>
      warn("a meeting couldn't be finished", error),
    );
    soon = true;
  }
  return soon;
}
