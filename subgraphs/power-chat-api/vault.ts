/**
 * Recorded meetings on their way to a knowledge vault. This side decides what
 * goes there, writes a summary and hands out the text; the workflow of the
 * Meetings piece carries it over, with the rights of whoever published it.
 *
 * A meeting can only go to the vault its people were told about before they
 * agreed. That is the row in `meeting_sends`: no row, no way there.
 */
import { answersOf, linesOf, recordingById } from "./recording.js";
import type {
  RecordingRow,
  RecordingStore,
  SendRow,
  VaultRow,
  WorkflowRow,
} from "./recording-store.js";
import type { Summarize } from "./summary.js";

const MINUTE = 60_000;
/** A summary is tried this often, then the text goes without one. */
export const SUMMARY_TRIES = 3;
/** So long the workflow has, before it says that nothing happens. */
export const LATE_MS = 15 * MINUTE;
/** Text that is in the vault without its task, after this long, counts. */
const SETTLED_MS = 10 * MINUTE;

const iso = (ms: number) => new Date(ms).toISOString();

/** What of a meeting is in the vault: nothing, its text since then, or all. */
export type Arrival = "NONE" | { textSince: string } | "ALL";

export type VaultDeps = {
  db: RecordingStore;
  /** Null without a text model: the text goes without a summary. */
  summarize: Summarize | null;
  /** Whether the room is private now, or gone. */
  isPrivate: (serverId: string, channelId: string) => Promise<boolean>;
  /** An id for a new source, and the header it is made from. */
  newSource: () => Promise<{ id: string; header: string }>;
  arrival: (sourceId: string, driveId: string) => Promise<Arrival>;
  /**
   * Whether who chose the vault may still do so: someone who left must not
   * go on getting this server's meetings.
   */
  mayChoose: (vault: VaultRow) => Promise<boolean>;
  /** What to call people of this server now, given their name back then. */
  names: (
    serverId: string,
  ) => Promise<(userId: string, name: string) => string>;
  changed: (recording: RecordingRow) => void;
  now: () => number;
};

// ── the vault of a chat server ────────────────────────────────────────────

export const vaultOf = (
  db: RecordingStore,
  serverId: string,
): Promise<VaultRow | undefined> =>
  db
    .selectFrom("meeting_vaults")
    .selectAll()
    .where("server_id", "=", serverId)
    .executeTakeFirst();

export async function setVault(
  db: RecordingStore,
  serverId: string,
  vault: { driveId: string; name: string; by: string } | null,
  now: number,
): Promise<void> {
  if (!vault) {
    await db
      .deleteFrom("meeting_vaults")
      .where("server_id", "=", serverId)
      .execute();
    return;
  }
  const values = {
    drive_id: vault.driveId,
    drive_name: vault.name,
    set_by: vault.by,
    set_at: iso(now),
  };
  await db
    .insertInto("meeting_vaults")
    .values({ server_id: serverId, ...values })
    .onConflict((oc) => oc.column("server_id").doUpdateSet(values))
    .execute();
}

/** The workflow of someone who chose a vault, as far as it is known. */
export const workflowOf = (
  db: RecordingStore,
  userId: string,
): Promise<WorkflowRow | undefined> =>
  db
    .selectFrom("meeting_workflows")
    .selectAll()
    .where("user_id", "=", userId)
    .executeTakeFirst();

export async function noteWorkflow(
  db: RecordingStore,
  userId: string,
  values: { workflow_id: string } | { asked_at: string },
): Promise<void> {
  await db
    .insertInto("meeting_workflows")
    .values({
      user_id: userId,
      workflow_id: null,
      asked_at: null,
      ...values,
    })
    .onConflict((oc) => oc.column("user_id").doUpdateSet(values))
    .execute();
}

/** It asks twice a minute; so long without it, and it doesn't run. */
export const SILENT_MS = 5 * MINUTE;
export const runs = (workflow: WorkflowRow | undefined, now: number) =>
  now - Date.parse(workflow?.asked_at ?? iso(0)) < SILENT_MS;

// ── one meeting ───────────────────────────────────────────────────────────

export const sendOf = (
  db: RecordingStore,
  recordingId: string,
): Promise<SendRow | undefined> =>
  db
    .selectFrom("meeting_sends")
    .selectAll()
    .where("recording_id", "=", recordingId)
    .executeTakeFirst();

/** Notes, as a recording starts, which vault its people are told about. */
export async function tellVault(
  db: RecordingStore,
  recording: Pick<RecordingRow, "id" | "server_id">,
  isPrivate: boolean,
): Promise<void> {
  const vault = await vaultOf(db, recording.server_id);
  if (!vault) return;
  await db
    .insertInto("meeting_sends")
    .values({
      recording_id: recording.id,
      server_id: recording.server_id,
      drive_id: vault.drive_id,
      drive_name: vault.drive_name,
      source_id: null,
      source_header: null,
      by_hand: isPrivate ? 1 : 0,
      state: "TOLD",
      round: 0,
      asked_by: null,
      summary: null,
      tries: 0,
      next_try: null,
      ready_at: null,
      sent_at: null,
    })
    .onConflict((oc) => oc.column("recording_id").doNothing())
    .execute();
}

export type SendRefusal = "NOT_TOLD" | "VAULT_OFF" | "NOT_READY";

/** Someone sends a meeting themselves. Null when it is on its way or there. */
export async function sendToVault(
  db: RecordingStore,
  recording: RecordingRow,
  by: string,
): Promise<SendRefusal | null> {
  if (recording.state !== "READY" && recording.state !== "INCOMPLETE") {
    return "NOT_READY";
  }
  const send = await sendOf(db, recording.id);
  if (!send) return "NOT_TOLD";
  const vault = await vaultOf(db, recording.server_id);
  if (vault?.drive_id !== send.drive_id) return "VAULT_OFF";
  await db
    .updateTable("meeting_sends")
    .set({ state: "ASKED", asked_by: by, tries: 0, next_try: null })
    .where("recording_id", "=", recording.id)
    .where("state", "in", ["TOLD", "EMPTY"])
    .execute();
  return null;
}

const change = (
  db: RecordingStore,
  send: SendRow,
  values: Partial<SendRow>,
): Promise<SendRow | undefined> =>
  db
    .updateTable("meeting_sends")
    .set(values)
    .where("recording_id", "=", send.recording_id)
    // Whatever someone did meanwhile counts.
    .where("state", "=", send.state)
    .where("tries", "=", send.tries)
    .where("round", "=", send.round)
    .returningAll()
    .executeTakeFirst();

/** `[1:05] Ann: …`, a line for each turn. */
export function transcriptOf(
  lines: ReadonlyArray<{ speaker: string; startMs: number; text: string }>,
): string {
  const turns: Array<{ speaker: string; startMs: number; text: string }> = [];
  for (const line of lines) {
    const last = turns.at(-1);
    if (last?.speaker === line.speaker) last.text += ` ${line.text}`;
    else turns.push({ ...line });
  }
  const two = (n: number) => String(n).padStart(2, "0");
  return turns
    .map(({ speaker, startMs, text }) => {
      const s = Math.max(0, Math.floor(startMs / 1000));
      const time =
        s >= 3600
          ? `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`
          : `${Math.floor(s / 60)}:${two(s % 60)}`;
      return `**${speaker}** (${time}): ${text}`;
    })
    .join("\n\n");
}

/** What was said by those who agree, and who they are, by name only. */
async function saidIn(
  { db, names: namesOf }: Pick<VaultDeps, "db" | "names">,
  recording: RecordingRow,
) {
  const [lines, answers, nameNow] = await Promise.all([
    linesOf(db, recording.id),
    answersOf(db, recording.id),
    namesOf(recording.server_id),
  ]);
  const agreed = lines.filter((line) => answers.get(line.speakerId)?.agreed);
  // Two people of one name are still two.
  const names = new Map<string, string>();
  for (const { speakerId } of agreed) {
    if (names.has(speakerId)) continue;
    const then = answers.get(speakerId)?.name ?? "";
    const name = nameNow(speakerId, then) || "Someone";
    const taken = new Set(names.values());
    let free = name;
    for (let n = 2; taken.has(free); n++) free = `${name} (${n})`;
    names.set(speakerId, free);
  }
  const spoken = agreed.map((line) => ({
    ...line,
    speaker: names.get(line.speakerId)!,
  }));
  return { spoken, people: [...new Set(spoken.map((l) => l.speaker))] };
}

async function prepare(
  deps: VaultDeps,
  send: SendRow,
  recording: RecordingRow,
): Promise<boolean> {
  const { db, now } = deps;
  // Its missing text is tried again: it goes there with it.
  if (recording.state === "TRANSCRIBING") return false;
  if (send.next_try && Date.parse(send.next_try) > now()) return true;
  const { spoken } = await saidIn(deps, recording);
  if (spoken.length === 0) {
    if (await change(db, send, { state: "EMPTY" })) deps.changed(recording);
    return false;
  }
  // First: where it fails, as without the vault's app on this Switchboard, no
  // model is paid again and again for nothing.
  const source = send.source_id
    ? {}
    : await deps
        .newSource()
        .then(({ id, header }) => ({ source_id: id, source_header: header }));
  let summary: string | null = null;
  if (deps.summarize) {
    try {
      summary = await deps.summarize({
        title: recording.title,
        transcript: transcriptOf(spoken),
      });
    } catch (error) {
      console.warn(
        `[power-chat] a meeting couldn't be summed up: ${(error as Error).message}`,
      );
      if (send.tries + 1 < SUMMARY_TRIES) {
        await change(db, send, {
          tries: send.tries + 1,
          next_try: iso(now() + MINUTE * 2 ** send.tries),
        });
        return true;
      }
    }
  }
  // Nothing changes if someone took their words back while the model was at
  // it: that began a new round.
  const ready = await change(db, send, {
    ...source,
    state: "READY",
    summary,
    tries: 0,
    next_try: null,
    ready_at: iso(now()),
  });
  if (ready) deps.changed(recording);
  return !ready;
}

/** What had no words has some since a second try: the usual rules apply. */
async function lookAgainAtEmpty(deps: VaultDeps): Promise<void> {
  const { db } = deps;
  const found = await db
    .selectFrom("meeting_sends as send")
    .innerJoin(
      "recording_files as file",
      "file.recording_id",
      "send.recording_id",
    )
    .innerJoin("recording_lines as line", "line.file_id", "file.id")
    .innerJoin("recording_answers as answer", (join) =>
      join
        .onRef("answer.recording_id", "=", "send.recording_id")
        .onRef("answer.user_id", "=", "line.user_id"),
    )
    .select("send.recording_id")
    .distinct()
    .where("send.state", "=", "EMPTY")
    .where("file.state", "!=", "UNWANTED")
    .where("line.text", "!=", "")
    .where("answer.agreed", "=", 1)
    .execute();
  for (const { recording_id: id } of found) {
    await db
      .updateTable("meeting_sends")
      .set({ state: "TOLD" })
      .where("recording_id", "=", id)
      .where("state", "=", "EMPTY")
      .execute();
    const recording = await recordingById(db, id);
    if (recording) deps.changed(recording);
  }
}

/** True while there is more to do soon. */
export async function tendVault(deps: VaultDeps): Promise<boolean> {
  const { db } = deps;
  await lookAgainAtEmpty(deps);
  const sends = await db
    .selectFrom("meeting_sends")
    .selectAll()
    .where("state", "in", ["TOLD", "ASKED", "READY"])
    // Those wait for a person, not for this.
    .where((eb) => eb.or([eb("state", "!=", "TOLD"), eb("by_hand", "=", 0)]))
    .execute();
  let soon = false;
  for (const found of sends) {
    try {
      const recording = await recordingById(db, found.recording_id);
      if (!recording) continue;
      let send: SendRow | undefined = found;
      if (send.state !== "READY") {
        // No model is paid for a vault that isn't chosen any more.
        const vault = await vaultOf(db, recording.server_id);
        if (vault?.drive_id !== send.drive_id) continue;
      }
      if (send.state === "TOLD") {
        // By itself only what is complete, and from a room open to all.
        if (recording.state !== "READY" || send.by_hand) continue;
        if (await deps.isPrivate(recording.server_id, recording.channel_id)) {
          await change(db, send, { by_hand: 1 });
          continue;
        }
        send = await change(db, send, { state: "ASKED" });
        if (!send) continue;
        deps.changed(recording);
      }
      if (send.state === "ASKED") {
        soon = (await prepare(deps, send, recording)) || soon;
      } else if (!(await noteArrival(deps, send, recording))) {
        // The workflow has just taken it: it is there in a moment.
        const taken = send.next_try && Date.parse(send.next_try) > deps.now();
        soon ||= !!taken && send.tries <= 2;
      }
    } catch (error) {
      console.warn(
        `[power-chat] a meeting for the vault has to wait: ${(error as Error).message}`,
      );
    }
  }
  return soon;
}

/** Whether it is in the vault, and notes it. */
async function noteArrival(
  deps: Pick<VaultDeps, "db" | "arrival" | "changed" | "now">,
  send: SendRow,
  recording: RecordingRow,
): Promise<boolean> {
  if (!send.source_id) return false;
  const there = await deps.arrival(send.source_id, send.drive_id);
  if (there === "NONE") return false;
  if (
    there !== "ALL" &&
    deps.now() - Date.parse(there.textSince) <= SETTLED_MS
  ) {
    return false;
  }
  const sent = await change(deps.db, send, {
    state: "SENT",
    // It is in the vault now; here nobody needs it.
    summary: null,
    sent_at: iso(deps.now()),
  });
  if (sent) deps.changed(recording);
  return true;
}

// ── for the workflow ──────────────────────────────────────────────────────

export type MeetingForVault = {
  recordingId: string;
  serverId: string;
  driveId: string;
  sourceId: string;
};

/** What this person's workflow is to bring over now, ids only. */
export async function meetingsFor(
  deps: Omit<VaultDeps, "summarize" | "isPrivate">,
  userId: string,
): Promise<MeetingForVault[]> {
  const { db, now } = deps;
  await noteWorkflow(db, userId, { asked_at: iso(now()) });
  const rows = await db
    .selectFrom("meeting_sends as send")
    .innerJoin("meeting_vaults as vault", (join) =>
      join
        .onRef("vault.server_id", "=", "send.server_id")
        .onRef("vault.drive_id", "=", "send.drive_id"),
    )
    .selectAll("send")
    .where("send.state", "=", "READY")
    .where("vault.set_by", "=", userId)
    .execute();
  const due: MeetingForVault[] = [];
  const may = new Map<string, boolean>();
  for (const send of rows) {
    if (!may.has(send.server_id)) {
      const vault = await vaultOf(db, send.server_id);
      may.set(send.server_id, !!vault && (await deps.mayChoose(vault)));
    }
    if (!may.get(send.server_id)) continue;
    if (!send.source_id) continue;
    if (send.next_try && Date.parse(send.next_try) > now()) continue;
    const recording = await recordingById(db, send.recording_id);
    if (!recording || (await noteArrival(deps, send, recording))) continue;
    // Handed out again if it doesn't arrive, less and less often.
    const wait = Math.min(2 ** send.tries, 60) * 2 * MINUTE;
    const taken = await change(db, send, {
      tries: send.tries + 1,
      next_try: iso(now() + wait),
    });
    if (!taken) continue;
    due.push({
      recordingId: send.recording_id,
      serverId: send.server_id,
      driveId: send.drive_id,
      sourceId: send.source_id,
    });
  }
  return due;
}

export type VaultText = {
  /** Of the document to create, as JSON. */
  header: string;
  title: string;
  description: string;
  content: string;
  author: string;
  startedAt: string;
};

/**
 * A meeting as the vault gets it, or null when it isn't this person's to
 * bring or no longer goes there.
 */
export async function textForVault(
  { db, mayChoose, names }: Pick<VaultDeps, "db" | "mayChoose" | "names">,
  recordingId: string,
  userId: string,
): Promise<VaultText | null> {
  const [recording, send] = await Promise.all([
    recordingById(db, recordingId),
    sendOf(db, recordingId),
  ]);
  if (!recording || send?.state !== "READY") return null;
  if (recording.state === "TRANSCRIBING") return null;
  const vault = await vaultOf(db, recording.server_id);
  if (vault?.drive_id !== send.drive_id || vault.set_by !== userId) return null;
  if (!(await mayChoose(vault))) return null;
  const { spoken, people } = await saidIn({ db, names }, recording);
  if (spoken.length === 0) return null;
  const start = recording.started_at.slice(0, 16).replace("T", " ");
  const minutes = recording.ended_at
    ? Math.max(
        1,
        Math.round(
          (Date.parse(recording.ended_at) - Date.parse(recording.started_at)) /
            MINUTE,
        ),
      )
    : null;
  const facts = [
    `Recorded in Power Chat, in the room ${recording.channel_name}, on ${start} UTC${minutes ? `, ${minutes} min` : ""}.`,
    `People: ${people.join(", ")}. Only those who agreed were recorded; others may have been there.`,
    ...(recording.state === "INCOMPLETE"
      ? ["A part of this meeting couldn't be written down."]
      : []),
  ].join("\n");
  return {
    header: send.source_header ?? "{}",
    title: `Meeting in ${recording.channel_name}, ${start} UTC`,
    description: send.summary
      ? firstSentence(send.summary)
      : `A recorded meeting of ${people.join(", ")}.`,
    content: [
      facts,
      ...(send.summary
        ? [`## Summary\n\nWritten by a text model.\n\n${send.summary}`]
        : []),
      `## What was said\n\n${transcriptOf(spoken)}`,
    ].join("\n\n"),
    author: people.join(", "),
    startedAt: recording.started_at,
  };
}

function firstSentence(summary: string): string {
  const plain = summary
    .split("\n")
    .map((line) => line.replace(/^[#>*\-\s]+/, "").replace(/\*\*/g, ""))
    .find((line) => line.trim() !== "");
  const first = /^.{20,}?[.!?](?=\s|$)/.exec(plain ?? "")?.[0] ?? plain ?? "";
  return first.length > 200 ? `${first.slice(0, 199)}…` : first;
}

// ── what people see ───────────────────────────────────────────────────────

/**
 * NOT_TOLD: recorded before a vault was chosen, so it stays here.
 * TOLD goes there by itself once it is ready; HAND waits for someone to send
 * it; COMING is on its way; LATE should be there by now; EMPTY has no words;
 * OFF: that vault isn't chosen any more.
 */
export type VaultState =
  | "NOT_TOLD"
  | "TOLD"
  | "HAND"
  | "COMING"
  | "LATE"
  | "SENT"
  | "EMPTY"
  | "OFF";

/** What a meeting shows about the vault; null when there is nothing to say. */
export function shownVault(
  send: SendRow | undefined,
  recording: Pick<RecordingRow, "state">,
  vault: VaultRow | undefined,
  now: number,
) {
  const about = send ?? vault;
  if (!about) return null;
  return {
    state: send
      ? shownState(send, recording, vault?.drive_id === send.drive_id, now)
      : ("NOT_TOLD" as const),
    driveId: about.drive_id,
    driveName: about.drive_name,
    /** Only once it is there: a link to what isn't leads nowhere. */
    sourceId: send?.state === "SENT" ? send.source_id : null,
  };
}

export function shownState(
  send: SendRow,
  recording: Pick<RecordingRow, "state">,
  on: boolean,
  now: number,
): VaultState {
  switch (send.state) {
    case "SENT":
    case "EMPTY":
      return send.state;
    case "TOLD":
      if (!on) return "OFF";
      return send.by_hand || recording.state === "INCOMPLETE" ? "HAND" : "TOLD";
    default:
      if (!on) return "OFF";
      return send.ready_at && now - Date.parse(send.ready_at) > LATE_MS
        ? "LATE"
        : "COMING";
  }
}
