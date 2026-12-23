/**
 * What is known of each recording: kept in tables, so that a restart of
 * Switchboard loses neither a recording that runs nor text already paid for.
 * The text is here and nowhere else. A document would keep what was deleted
 * from it in its history, and words must go when their speaker says so.
 */
import type { IRelationalDb } from "@powerhousedao/shared/processors";

export const RECORDING_NAMESPACE = "power-chat-recording";

/**
 * RECORDING until it is stopped, then TRANSCRIBING. READY has all the text,
 * INCOMPLETE lacks some. DELETING goes away with everything it left.
 */
export type RecordingState =
  | "RECORDING"
  | "TRANSCRIBING"
  | "READY"
  | "INCOMPLETE"
  | "DELETING";

/**
 * A file is RECORDING until the recorder is done with it, STORED until its
 * text is there, then DONE; LOST has no file, or not all of its text.
 * UNWANTED goes away unheard: its speaker doesn't agree, or no longer does, or
 * the recording is being deleted. Nothing leads back from there.
 */
export type FileState = "RECORDING" | "STORED" | "DONE" | "LOST" | "UNWANTED";

export type RecordingRow = {
  id: string;
  server_id: string;
  channel_id: string;
  channel_name: string;
  title: string;
  /** The meeting document. */
  document_id: string;
  state: RecordingState;
  started_by: string;
  /** ISO times throughout. */
  started_at: string;
  ended_at: string | null;
  /** When missing text is given up. */
  give_up_at: string | null;
  /** When someone was last in the room. */
  seen_at: string;
  /** Why text is late or missing, as people may read it. */
  problem: string | null;
  /** When the sound was deleted. */
  cleared_at: string | null;
};
export type AnswerRow = {
  recording_id: string;
  user_id: string;
  user_name: string;
  agreed: number;
};
export type FileRow = {
  id: string;
  recording_id: string;
  user_id: string;
  room: string;
  track_id: string;
  egress_id: string | null;
  storage_key: string;
  state: FileState;
  created_at: string;
  /** The file's first moment. */
  started_at: string | null;
  length_ms: number | null;
  tries: number;
  next_try: string | null;
};
export type LineRow = {
  file_id: string;
  piece: number;
  recording_id: string;
  user_id: string;
  start_ms: number;
  end_ms: number;
  text: string;
  /** Where its sound is in the file; see `Piece`. */
  from_sample: number;
  to_sample: number;
  from_byte: number;
  to_byte: number;
};

/** The knowledge vault a chat server's meetings go to. */
export type VaultRow = {
  server_id: string;
  drive_id: string;
  drive_name: string;
  /** Who chose it. Their workflow brings the meetings over. */
  set_by: string;
  set_at: string;
};
/**
 * TOLD: its people know that it may go to the vault. ASKED: it goes, and waits
 * for a summary. READY: the workflow may take it. EMPTY: nothing was said.
 */
export type SendRow = {
  recording_id: string;
  server_id: string;
  drive_id: string;
  drive_name: string;
  /**
   * The document it becomes in the vault: chosen once, before the workflow
   * hears of it, so that no retry can make a second one. An id is made from
   * its header, so that is kept too.
   */
  source_id: string | null;
  source_header: string | null;
  /** 1 when it goes only if someone sends it: its room is or was private. */
  by_hand: number;
  state: "TOLD" | "ASKED" | "READY" | "SENT" | "EMPTY";
  /** Counts up when words go: what was made of them before is void. */
  round: number;
  asked_by: string | null;
  summary: string | null;
  /** Of the summary, then of handing it to the workflow. */
  tries: number;
  next_try: string | null;
  ready_at: string | null;
  sent_at: string | null;
};

/** The workflow with which someone brings meetings to a vault. */
export type WorkflowRow = {
  user_id: string;
  workflow_id: string | null;
  /** When it last asked for meetings: the sign that it runs. */
  asked_at: string | null;
};

export interface RecordingDB {
  meeting_workflows: WorkflowRow;
  meeting_vaults: VaultRow;
  meeting_sends: SendRow;
  recordings: RecordingRow;
  recording_answers: AnswerRow;
  recording_files: FileRow;
  recording_lines: LineRow;
}
export type RecordingStore = IRelationalDb<RecordingDB>;

export async function setUpRecording(db: RecordingStore): Promise<void> {
  await db.schema
    .createTable("recordings")
    .ifNotExists()
    .addColumn("id", "varchar(64)", (c) => c.primaryKey())
    .addColumn("server_id", "varchar(255)", (c) => c.notNull())
    .addColumn("channel_id", "varchar(255)", (c) => c.notNull())
    .addColumn("channel_name", "varchar(255)", (c) => c.notNull())
    .addColumn("title", "varchar(255)", (c) => c.notNull())
    .addColumn("document_id", "varchar(255)", (c) => c.notNull())
    .addColumn("state", "varchar(16)", (c) => c.notNull())
    .addColumn("started_by", "varchar(255)", (c) => c.notNull())
    .addColumn("started_at", "varchar(32)", (c) => c.notNull())
    .addColumn("ended_at", "varchar(32)")
    .addColumn("give_up_at", "varchar(32)")
    .addColumn("seen_at", "varchar(32)", (c) => c.notNull())
    .addColumn("problem", "text")
    .addColumn("cleared_at", "varchar(32)")
    .execute();
  await db.schema
    .createIndex("recordings_channel")
    .ifNotExists()
    .on("recordings")
    .columns(["server_id", "channel_id"])
    .execute();
  await db.schema
    .createTable("meeting_vaults")
    .ifNotExists()
    .addColumn("server_id", "varchar(255)", (c) => c.primaryKey())
    .addColumn("drive_id", "varchar(255)", (c) => c.notNull())
    .addColumn("drive_name", "varchar(255)", (c) => c.notNull())
    .addColumn("set_by", "varchar(255)", (c) => c.notNull())
    .addColumn("set_at", "varchar(32)", (c) => c.notNull())
    .execute();
  await db.schema
    .createTable("meeting_workflows")
    .ifNotExists()
    .addColumn("user_id", "varchar(255)", (c) => c.primaryKey())
    .addColumn("workflow_id", "varchar(255)")
    .addColumn("asked_at", "varchar(32)")
    .execute();
  await db.schema
    .createTable("meeting_sends")
    .ifNotExists()
    .addColumn("recording_id", "varchar(64)", (c) => c.primaryKey())
    .addColumn("server_id", "varchar(255)", (c) => c.notNull())
    .addColumn("drive_id", "varchar(255)", (c) => c.notNull())
    .addColumn("drive_name", "varchar(255)", (c) => c.notNull())
    .addColumn("source_id", "varchar(64)")
    .addColumn("source_header", "text")
    .addColumn("by_hand", "integer", (c) => c.notNull())
    .addColumn("state", "varchar(16)", (c) => c.notNull())
    .addColumn("round", "integer", (c) => c.notNull())
    .addColumn("asked_by", "varchar(255)")
    .addColumn("summary", "text")
    .addColumn("tries", "integer", (c) => c.notNull())
    .addColumn("next_try", "varchar(32)")
    .addColumn("ready_at", "varchar(32)")
    .addColumn("sent_at", "varchar(32)")
    .execute();
  await db.schema
    .createTable("recording_answers")
    .ifNotExists()
    .addColumn("recording_id", "varchar(64)", (c) => c.notNull())
    .addColumn("user_id", "varchar(255)", (c) => c.notNull())
    .addColumn("user_name", "varchar(255)", (c) => c.notNull())
    .addColumn("agreed", "integer", (c) => c.notNull())
    .addPrimaryKeyConstraint("recording_answers_pk", [
      "recording_id",
      "user_id",
    ])
    .execute();
  await db.schema
    .createTable("recording_files")
    .ifNotExists()
    .addColumn("id", "varchar(64)", (c) => c.primaryKey())
    .addColumn("recording_id", "varchar(64)", (c) => c.notNull())
    .addColumn("user_id", "varchar(255)", (c) => c.notNull())
    .addColumn("room", "varchar(64)", (c) => c.notNull())
    .addColumn("track_id", "varchar(64)", (c) => c.notNull())
    .addColumn("egress_id", "varchar(64)")
    .addColumn("storage_key", "varchar(512)", (c) => c.notNull())
    .addColumn("state", "varchar(16)", (c) => c.notNull())
    .addColumn("created_at", "varchar(32)", (c) => c.notNull())
    .addColumn("started_at", "varchar(32)")
    .addColumn("length_ms", "integer")
    .addColumn("tries", "integer", (c) => c.notNull())
    .addColumn("next_try", "varchar(32)")
    .execute();
  await db.schema
    .createIndex("recording_files_recording")
    .ifNotExists()
    .on("recording_files")
    .column("recording_id")
    .execute();
  await db.schema
    .createTable("recording_lines")
    .ifNotExists()
    .addColumn("file_id", "varchar(64)", (c) => c.notNull())
    .addColumn("piece", "integer", (c) => c.notNull())
    .addColumn("recording_id", "varchar(64)", (c) => c.notNull())
    .addColumn("user_id", "varchar(255)", (c) => c.notNull())
    .addColumn("start_ms", "integer", (c) => c.notNull())
    .addColumn("end_ms", "integer", (c) => c.notNull())
    .addColumn("text", "text", (c) => c.notNull())
    .addColumn("from_sample", "integer", (c) => c.notNull())
    .addColumn("to_sample", "integer", (c) => c.notNull())
    .addColumn("from_byte", "integer", (c) => c.notNull())
    .addColumn("to_byte", "integer", (c) => c.notNull())
    .addPrimaryKeyConstraint("recording_lines_pk", ["file_id", "piece"])
    .execute();
}
