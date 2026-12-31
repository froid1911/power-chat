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
/** After an outage of the voice server, apps need up to 30 seconds to be back. */
export const BACK_MS = 45_000;
/** Text that isn't there by then is given up, until someone tries again. */
export const GIVE_UP_MS = DAY;
/** An answer from the recorder that never came. */
const START_LOST_MS = MINUTE;
/**
 * A recorder nobody hears from may still store its file: for so long an
 * unwanted one is deleted again and again.
 */
export const LATE_FILE_MS = 6 * 60 * MINUTE;
/** So long nobody knows whether an unwanted file still comes, at most. */
const UNKNOWN_MS = DAY;
/** So many files one microphone gets before it is left alone. */
const MAX_FILES = 5;
/** And one person, however often they change their mind. */
const MAX_FILES_EACH = 40;
/** A room has to be gone for so long before its recordings go. */
const GONE_MS = 60 * MINUTE;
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
  /** What the meeting document says, or null when it is gone. */
  statusOf: (
    documentId: string,
  ) => Promise<{ status: string; endedAt: string | null } | null>;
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
  /** When someone was last there: earlier if it ends by itself. */
  seenAt = iso(now),
): Promise<void> {
  await db
    .updateTable("recordings")
    .set({
      state: "TRANSCRIBING",
      ended_at: iso(now),
      seen_at: seenAt,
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
  await forgetForVault(db, recordingId, userId === undefined);
}

/**
 * What isn't in the knowledge vault yet doesn't go there with these words, nor
 * with a summary that may repeat them or lacks what is still to come. A copy
 * that is there stays: a document keeps its history, so changing it wouldn't
 * take the words out.
 */
async function forgetForVault(
  db: RecordingStore,
  recordingId: string,
  all: boolean,
): Promise<void> {
  if (all) {
    await db
      .deleteFrom("meeting_sends")
      .where("recording_id", "=", recordingId)
      .execute();
    return;
  }
  await db
    .updateTable("meeting_sends")
    .set((eb) => ({
      round: eb("round", "+", 1),
      state: "ASKED" as const,
      summary: null,
      tries: 0,
      next_try: null,
      ready_at: null,
    }))
    .where("recording_id", "=", recordingId)
    .where("state", "in", ["ASKED", "READY"])
    .execute();
}

/** The answers of several recordings at once. */
export async function answersOfAll(db: RecordingStore, ids: string[]) {
  const all = new Map(
    ids.map((id) => [id, new Map<string, { name: string; agreed: boolean }>()]),
  );
  if (ids.length === 0) return all;
  const rows = await db
    .selectFrom("recording_answers")
    .selectAll()
    .where("recording_id", "in", ids)
    .execute();
  for (const r of rows) {
    all
      .get(r.recording_id)
      ?.set(r.user_id, { name: r.user_name, agreed: r.agreed === 1 });
  }
  return all;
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
  // After that, so that whoever sees the new round also sees that it waits.
  await forgetForVault(db, id, false);
  await db
    .updateTable("meeting_sends")
    .set({ state: "TOLD" })
    .where("recording_id", "=", id)
    .where("state", "=", "EMPTY")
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
  // The microphone is still there, so its file shouldn't have ended, however
  // it ended. Soon again at first, for a recorder that was restarted.
  const over = same.filter((f) => f.state !== "UNWANTED");
  if (over.some((f) => f.state === "LOST")) {
    await setProblem(deps, row, "A part couldn't be recorded.");
  }
  const theirs = before.filter((f) => f.user_id === userId);
  const isEnough = theirs.length >= MAX_FILES_EACH || over.length >= MAX_FILES;
  if (isEnough) {
    // A lost file, once, says that a part is missing.
    if (theirs.some((f) => f.state === "LOST" && !f.started_at)) return;
  } else if (over.length > 0) {
    const last = Date.parse(over.at(-1)!.created_at);
    if (now() - last < 10_000 * 4 ** (over.length - 1)) return;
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
    state: isEnough ? "LOST" : "RECORDING",
    created_at: iso(now()),
    started_at: null,
    length_ms: null,
    tries: 0,
    next_try: null,
  };
  // Written first: a file nobody knows of would never be deleted.
  await db.insertInto("recording_files").values(file).execute();
  if (!(await agrees(db, row.id, userId))) {
    await db.deleteFrom("recording_files").where("id", "=", id).execute();
    return;
  }
  if (isEnough) {
    await setProblem(deps, row, "A part couldn't be recorded.");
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

/** What is known of a recording's room since someone was last seen there. */
type LastSeen = {
  /** Who that was. */
  readonly who: readonly string[];
  /** Whether it couldn't be asked about before it was found empty. */
  isAway: boolean;
  /**
   * When it was first empty. Later failures don't change that, or an empty
   * room would never end its recording.
   */
  emptyAt: number | null;
};

const lastSeen = new WeakMap<RecordingStore, Map<string, LastSeen>>();

function lastSeenIn(db: RecordingStore): Map<string, LastSeen> {
  const known = lastSeen.get(db) ?? new Map<string, LastSeen>();
  lastSeen.set(db, known);
  return known;
}

/** Starts a file for every microphone that may be recorded and isn't yet. */
async function recordRoom(
  deps: RecordingDeps,
  row: RecordingRow,
): Promise<void> {
  const { db, now } = deps;
  const rooms = lastSeenIn(db);
  const last = rooms.get(row.id) ?? { who: [], isAway: false, emptyAt: null };
  rooms.set(row.id, last);
  const isTooLong = now() - Date.parse(row.started_at) >= MAX_RECORDING_MS;
  const room = await deps.roomOf(row.server_id, row.channel_id);
  const people = await deps.people(room).catch((error: unknown) => {
    // It ends all the same.
    if (isTooLong) return [];
    last.isAway = true;
    throw error;
  });
  if (people.length === 0) {
    // An outage only threw them out if the room wasn't empty before it.
    last.emptyAt ??= last.isAway ? now() : Date.parse(row.seen_at);
    if (!isTooLong && now() - last.emptyAt < BACK_MS) return;
  }
  const answers = await answersOf(db, row.id);
  // After an outage they may be others, in a call that began later. Who was
  // asked or seen before may only have lost the connection.
  const emptyFrom = Date.parse(row.seen_at) + EMPTY_MS;
  const wasInCall = (one: InRoom) =>
    now() < emptyFrom ||
    one.joinedAt * 1000 < emptyFrom ||
    (!isTooLong &&
      (answers.has(one.identity) || last.who.includes(one.identity)));
  const seenAt = people.some(wasInCall) ? iso(now()) : row.seen_at;
  if (isTooLong || now() - Date.parse(seenAt) >= EMPTY_MS) {
    await stopRecording(db, row.id, now(), seenAt);
    deps.changed(row);
    return;
  }
  if (people.length > 0) {
    await db
      .updateTable("recordings")
      .set({ seen_at: seenAt })
      .where("id", "=", row.id)
      .execute();
    const who = people.map(({ identity }) => identity);
    rooms.set(row.id, { who, isAway: false, emptyAt: null });
  }
  const files = await filesOf(db, row.id);
  await Promise.all(
    people.map(async ({ identity, microphone }) => {
      if (!microphone || !answers.get(identity)?.agreed) return;
      // What goes wrong for one must not keep the others from it.
      await recordPerson(deps, row, room, identity, microphone, files).catch(
        (error: unknown) => warn("someone couldn't be recorded", error),
      );
    }),
  );
}

/** Someone was still there at that time, so the meeting ends no earlier. */
async function thereUntil(
  deps: RecordingDeps,
  row: RecordingRow,
  time: number,
): Promise<void> {
  const later = await deps.db
    .updateTable("recordings")
    .set({ seen_at: iso(time) })
    .where("id", "=", row.id)
    .where("seen_at", "<", iso(time))
    .returning("id")
    .execute();
  if (later.length > 0 && row.state === "TRANSCRIBING") deps.changed(row);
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
  // A recorder that is gone for good must not hold up everyone's text.
  const isGivenUp =
    row.give_up_at !== null && Date.parse(row.give_up_at) <= now();
  const unlessGivenUp = (error: unknown) => {
    if (!isGivenUp) throw error;
    return null;
  };
  const found = await recorded(deps, file).catch(unlessGivenUp);
  if (!found && now() - Date.parse(file.created_at) < START_LOST_MS) return;
  let startedAt = file.started_at;
  if (found?.state === "RUNNING") {
    startedAt ??= found.startedAt === null ? null : iso(found.startedAt);
    await setFile(db, file, {
      egress_id: found.egressId,
      started_at: startedAt,
    });
    if (row.state !== "RECORDING") {
      await deps.recorder.stop(found.egressId).catch(unlessGivenUp);
    }
    if (!isGivenUp) return;
  }
  const end = row.ended_at ? Date.parse(row.ended_at) : now();
  /** Where the recorder doesn't say how long a file is: at most so long. */
  const upToNow = (start: number) =>
    // What fits its column.
    Math.min(end - start, 24 * DAY);
  if (found?.state === "DONE" && found.startedAt !== null) {
    if (found.lengthMs !== null) {
      const until = Math.min(found.startedAt + found.lengthMs, end);
      await thereUntil(deps, row, until);
    }
    await setFile(db, file, {
      state: "STORED",
      started_at: iso(found.startedAt),
      length_ms: found.lengthMs ?? upToNow(found.startedAt),
    });
    return;
  }
  // The voice server restarted and forgot it. The recorder then ends the file
  // and stores it by itself; without its time the text couldn't be placed.
  if ((!found || found.state === "RUNNING") && startedAt) {
    await setFile(db, file, {
      state: "STORED",
      length_ms: upToNow(Date.parse(startedAt)),
      // A day later it is there, or never comes.
      next_try: isGivenUp ? null : iso(now() + START_LOST_MS),
    });
    return;
  }
  if (found?.error) warn("a recording failed", new Error(found.error));
  await setFile(db, file, {
    state: "LOST",
    // A second try may find a part of it, and has to know what can be true.
    length_ms: startedAt ? upToNow(Date.parse(startedAt)) : null,
  });
}

// ── what nobody wants ─────────────────────────────────────────────────────

/** Ends an unwanted file and deletes it, for as long as it may still come. */
async function discard(deps: RecordingDeps, file: FileRow): Promise<void> {
  const { db, now, recorder, storage } = deps;
  const age = now() - Date.parse(file.created_at);
  // Whatever the recorder says, and also when it says nothing: it may be
  // switched off for good by now.
  const [removed, found] = await Promise.allSettled([
    storage.remove(file.storage_key),
    recorded(deps, file).then(async (one) => {
      if (one?.state === "RUNNING") await recorder.stop(one.egressId);
      return one;
    }),
  ]);
  const known = found.status === "fulfilled" ? found.value : undefined;
  const over = known
    ? known.state !== "RUNNING"
    : age >= (known === null ? LATE_FILE_MS : UNKNOWN_MS);
  if (removed.status === "fulfilled" && over) {
    // Once more: it may have come in just after the first time.
    if (known) await storage.remove(file.storage_key);
    await db
      .deleteFrom("recording_lines")
      .where("file_id", "=", file.id)
      .execute();
    await db.deleteFrom("recording_files").where("id", "=", file.id).execute();
    return;
  }
  // It may be about to start or to end, too.
  const soon = known?.state === "RUNNING" || age < 2 * START_LOST_MS;
  await setFile(db, file, {
    next_try: iso(now() + (soon ? 3000 : 10 * MINUTE)),
  });
  if (removed.status === "rejected") throw removed.reason;
}

/**
 * What is left of a deleted recording; the row goes last of all. False while
 * it only waits for files.
 */
async function removeRest(
  deps: RecordingDeps,
  row: RecordingRow,
): Promise<boolean> {
  const { db } = deps;
  await forget(db, row.id);
  if ((await deps.statusOf(row.document_id)) !== null) {
    await deps.removeDocument(row.document_id);
    return true;
  }
  if ((await filesOf(db, row.id)).length > 0) return false;
  await db
    .deleteFrom("recording_answers")
    .where("recording_id", "=", row.id)
    .execute();
  await db.deleteFrom("recordings").where("id", "=", row.id).execute();
  return true;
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
    work: (item: T) => Promise<unknown>,
  ) => {
    for (const item of list) {
      try {
        if ((await work(item)) !== false) done += 1;
      } catch (error) {
        warn(what, error);
      }
    }
  };
  // A no that was written down, but not all that follows from it.
  const refused = await db
    .selectFrom("recording_answers as answer")
    .innerJoin("recording_files as file", (join) =>
      join
        .onRef("file.recording_id", "=", "answer.recording_id")
        .onRef("file.user_id", "=", "answer.user_id"),
    )
    .select(["answer.recording_id", "answer.user_id"])
    .distinct()
    .where("answer.agreed", "=", 0)
    .where("file.state", "!=", "UNWANTED")
    .execute();
  await each(refused, "someone's recording couldn't be deleted", (one) =>
    forget(db, one.recording_id, one.user_id),
  );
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
  const old = iso(now() - deps.keepDays * DAY);
  // Of all that were ever made, only those with something left to do.
  const rows = await db
    .selectFrom("recordings")
    .selectAll()
    .where((eb) =>
      eb.or([
        eb("state", "=", "DELETING"),
        eb.and([eb("cleared_at", "is", null), eb("started_at", "<", old)]),
      ]),
    )
    .execute();
  const deleting = rows.filter((row) => row.state === "DELETING");
  await each(deleting, "a recording couldn't be deleted", (row) =>
    removeRest(deps, row),
  );
  // The sound of every recording that ended, when its days are over.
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

/** Since when a room has been seen to be gone. */
const goneSince = new Map<string, number>();

/**
 * Recordings whose channel or server is gone: nobody could delete them. Only
 * after an hour of it, since a Switchboard that has just started, or is in
 * trouble, may not find what is there.
 */
export async function dropOrphans(deps: RecordingDeps): Promise<void> {
  const { db, now } = deps;
  const rows = await db
    .selectFrom("recordings")
    .select(["id", "server_id", "channel_id"])
    .where("state", "!=", "DELETING")
    .execute();
  const rooms = new Map<string, typeof rows>();
  for (const row of rows) {
    const key = `${row.server_id} ${row.channel_id}`;
    rooms.set(key, [...(rooms.get(key) ?? []), row]);
  }
  for (const [key, list] of rooms) {
    try {
      if (await deps.exists(list[0].server_id, list[0].channel_id)) {
        goneSince.delete(key);
        continue;
      }
      const since = goneSince.get(key) ?? now();
      goneSince.set(key, since);
      if (now() - since < GONE_MS) continue;
      for (const row of list) await deleteRecording(db, row.id);
      goneSince.delete(key);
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
      (file.length_ms ??
        Date.parse(row.ended_at ?? iso(now())) - Date.parse(file.started_at!)) +
      MINUTE / 2;
    const known = new Set(
      (
        await db
          .selectFrom("recording_lines")
          .select("piece")
          .where("file_id", "=", file.id)
          .execute()
      ).map((line) => line.piece),
    );
    const spoken = [...pieces.entries()].filter(([, cut]) => cut.endMs <= most);
    const last = spoken.at(-1)?.[1];
    if (last) {
      await thereUntil(deps, row, Date.parse(file.started_at!) + last.endMs);
    }
    await some(
      spoken.filter(([piece]) => !known.has(piece)),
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
  // That it was over may have been noticed days later, after an outage.
  const endedAt = row.seen_at;
  if (written && (written.status !== status || written.endedAt !== endedAt)) {
    await deps.setStatus(row.document_id, status, endedAt);
    return;
  }
  // Without its document the text is there all the same.
  await db
    .updateTable("recordings")
    .set({
      state: status,
      ended_at: endedAt,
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
  const rooms = lastSeenIn(deps.db);
  for (const id of rooms.keys()) {
    if (!rows.some((row) => row.id === id)) rooms.delete(id);
  }
  // Together: a recorder that is slow for one room must not hold up another.
  await Promise.all(
    rows.map(async (row) => {
      await recordRoom(deps, row).catch((error: unknown) =>
        warn("a recording has to wait", error),
      );
      await followAll(deps, row.id);
    }),
  );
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
    const isOver = () =>
      row.give_up_at !== null && Date.parse(row.give_up_at) <= now();
    if (isOver() && deps.transcribe && file.tries === 0) {
      // The day went by in an outage, before anyone tried: it begins anew.
      row.give_up_at = iso(now() + GIVE_UP_MS);
      await db
        .updateTable("recordings")
        .set({ give_up_at: row.give_up_at })
        .where("id", "=", row.id)
        .execute();
    }
    if (isOver()) {
      await setFile(db, file, { state: "LOST" });
    } else if (!deps.transcribe) {
      await setProblem(deps, row, "Transcription isn't set up here yet.");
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
