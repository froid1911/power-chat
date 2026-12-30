import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ChatServer } from "../../document-models/chat-server/index.js";
import { Recordings } from "./meetings/recordings.js";
import { type OpusPacket, writeOpus } from "./ogg.js";
import type { RecorderFile } from "./recorder.js";
import {
  answer,
  BACK_MS,
  deleteRecording,
  dropOrphans,
  EMPTY_MS,
  filesOf,
  GIVE_UP_MS,
  keepDays,
  LATE_FILE_MS,
  linesOf,
  MAX_RECORDING_MS,
  record,
  type RecordingDeps,
  recordingById,
  soundOf,
  startRecording,
  stopRecording,
  tidy,
  transcribe,
  tryAgain,
} from "./recording.js";
import {
  RECORDING_NAMESPACE,
  type RecordingDB,
  type RecordingStore,
  setUpRecording,
} from "./recording-store.js";
import { TranscriptionError } from "./transcribe.js";
import type { InRoom } from "./voice.js";

const T0 = Date.parse("2026-12-22T10:00:00.000Z");
const MINUTE = 60_000;

/** Speech and silence by turns, in seconds. */
function sound(...seconds: number[]): Buffer {
  const packets: OpusPacket[] = [];
  let at = 0;
  for (const [i, length] of seconds.entries()) {
    for (let n = 0; n < length * 50; n++) {
      const data = Buffer.alloc(i % 2 ? 3 : 300, 1);
      data[0] = 252;
      packets.push({ data, at, samples: 960 });
      at += 960;
    }
  }
  return writeOpus(packets);
}

/** A LiveKit, a storage, OpenRouter and a document that do as they're told. */
class World {
  time = T0;
  room = "room-1";
  inside: InRoom[] = [];
  silenced = new Set<string>();
  running = new Map<string, RecorderFile & { room: string; track: string }>();
  files = new Map<string, Buffer>();
  heard = 0;
  asked = 0;
  failWith: Error | null = null;
  document: string | null = "RECORDING";
  documentEnd: string | null = null;
  /** Runs while the recorder starts, or a piece is being transcribed. */
  meanwhile: (() => Promise<void>) | null = null;
  gone = false;
  recorderFails = false;

  constructor(readonly db: RecordingStore) {}

  enter(...ids: string[]) {
    for (const id of ids) {
      this.inside.push({
        identity: id,
        joinedAt: 0,
        canPublish: true,
        microphone: `mic-${id}`,
      });
    }
  }
  /** The recorder ends a file, as when its microphone goes away. */
  end(who: string, bytes: Buffer | null, lengthMs: number | null = null) {
    for (const file of this.running.values()) {
      if (file.track !== `mic-${who}` || file.state !== "RUNNING") continue;
      file.state = bytes ? "DONE" : "FAILED";
      file.lengthMs = lengthMs;
      if (bytes) this.files.set(file.key, bytes);
    }
  }
  deps: RecordingDeps = {
    db: undefined as unknown as RecordingStore,
    prefix: "env",
    keepDays: 30,
    now: () => this.time,
    recorder: {
      start: async (room, track, key) => {
        const egressId = `eg-${this.running.size}`;
        this.running.set(egressId, {
          egressId,
          key,
          room,
          track,
          state: "RUNNING",
          startedAt: this.time,
          lengthMs: null,
          error: null,
        });
        await this.meanwhile?.();
        if (this.recorderFails) throw new Error("timeout");
        return egressId;
      },
      stop: (id) => {
        const file = this.running.get(id)!;
        file.state = "DONE";
        this.files.set(file.key, sound(2));
        return Promise.resolve();
      },
      find: (id) => Promise.resolve(this.running.get(id) ?? null),
      inRoom: (room) =>
        Promise.resolve(
          [...this.running.values()].filter((f) => f.room === room),
        ),
    },
    storage: {
      stream: (key) => {
        const file = this.files.get(key);
        return Promise.resolve(file ? [file] : null);
      },
      part: (key, from, to) =>
        Promise.resolve(this.files.get(key)?.subarray(from, to) ?? null),
      remove: (key) => {
        this.files.delete(key);
        return Promise.resolve();
      },
    },
    transcribe: async () => {
      this.asked += 1;
      await this.meanwhile?.();
      if (this.failWith) throw this.failWith;
      this.heard += 1;
      return `text ${this.heard}`;
    },
    roomOf: () => Promise.resolve(this.room),
    people: () => Promise.resolve(this.inside),
    mayTalk: (_server, _channel, id) => Promise.resolve(!this.silenced.has(id)),
    exists: () => Promise.resolve(!this.gone),
    setStatus: (_id, status, endedAt) => {
      this.document = status;
      this.documentEnd = endedAt;
      return Promise.resolve();
    },
    statusOf: () =>
      Promise.resolve(
        this.document === null
          ? null
          : { status: this.document, endedAt: this.documentEnd },
      ),
    removeDocument: () => {
      this.document = null;
      return Promise.resolve();
    },
    changed: () => undefined,
  };
}

let world: World;
let id: string;
const step = (times = 1) =>
  (async () => {
    for (let i = 0; i < times; i++) {
      await record(world.deps);
      await transcribe(world.deps);
      await tidy(world.deps);
    }
  })();
const agree = (who: string, yes = true) =>
  answer(world.db, id, { id: who, name: who.toUpperCase() }, yes);
const lines = () => linesOf(world.db, id);
const files = () => filesOf(world.db, id);
const row = () => recordingById(world.db, id);

beforeEach(async () => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  const db =
    await createTestRelationalDb().createNamespace<RecordingDB>(
      RECORDING_NAMESPACE,
    );
  await setUpRecording(db);
  world = new World(db);
  world.deps.db = db;
  const started = await startRecording(db, {
    serverId: "s",
    channelId: "c",
    channelName: "Standup",
    title: "Standup",
    documentId: "doc",
    startedBy: "ann",
    startedAt: new Date(T0).toISOString(),
  });
  id = started.id;
});

describe("who is recorded", () => {
  it("records only who agreed, once each", async () => {
    world.enter("ann", "bob", "cleo");
    await agree("ann");
    await agree("bob", false);
    await step(3);
    expect((await files()).map((f) => f.user_id)).toEqual(["ann"]);
    expect(world.running.size).toBe(1);
  });

  it("doesn't record someone who may only listen", async () => {
    world.enter("ann");
    world.silenced.add("ann");
    await agree("ann");
    await step();
    expect(world.running.size).toBe(0);
  });

  it("starts another file when someone comes back or the room is replaced", async () => {
    world.enter("ann");
    await agree("ann");
    await step();
    world.end("ann", sound(1));
    world.inside[0].microphone = "mic-ann-2";
    world.room = "room-2";
    await step();
    expect((await files()).map((f) => [f.room, f.track_id])).toEqual([
      ["room-1", "mic-ann"],
      ["room-2", "mic-ann-2"],
    ]);
  });

  it("deletes what was recorded of someone who changes their mind", async () => {
    world.enter("ann", "bob");
    await agree("ann");
    await agree("bob");
    await step();
    await agree("bob", false);
    await step(3);
    expect((await files()).map((f) => f.user_id)).toEqual(["ann"]);
    expect([...world.files.keys()]).toEqual([]);
    await stopRecording(world.db, id, world.time);
    await step(3);
    expect((await lines()).every((l) => l.speakerId === "ann")).toBe(true);
  });

  it("finds a file the recorder started although its answer got lost", async () => {
    world.enter("ann");
    await agree("ann");
    world.recorderFails = true;
    await step();
    world.recorderFails = false;
    await step();
    expect(world.running.size).toBe(1);
    expect((await files())[0].egress_id).toBe("eg-0");
  });
});

describe("someone with more files than one may have", () => {
  const recordAll = async (count: number, mic: (i: number) => string) => {
    world.enter("ann");
    await agree("ann");
    for (let i = 0; world.running.size < count; i++) {
      world.inside[0].microphone = `mic-${mic(i)}`;
      await step();
      world.end(mic(i), sound(1));
      world.time += 20_000;
    }
    await step();
  };
  const finished = async () => {
    await stopRecording(world.db, id, world.time);
    await step(3);
    return row();
  };

  it.each([
    ["for one microphone", 5, () => "ann"],
    ["for many", 40, (i: number) => `ann-${i}`],
  ])("isn't recorded further, and it is said: %s", async (_, most, mic) => {
    await recordAll(most, mic);
    world.inside[0].microphone = `mic-${mic(most)}`;
    await step(3);
    expect(world.running.size).toBe(most);
    expect((await row())?.problem).toBe("A part couldn't be recorded.");
    expect(await finished()).toMatchObject({
      state: "INCOMPLETE",
      problem: "A part couldn't be recorded.",
    });
    expect(await lines()).toHaveLength(most);
    expect(await files()).toHaveLength(most + 1);
  });

  it("lacks nothing if they left with the last one", async () => {
    await recordAll(4, () => "ann");
    while (world.running.size < 5) {
      world.time += MINUTE;
      await step();
    }
    world.end("ann", sound(1));
    world.inside = [];
    await step();
    expect(await finished()).toMatchObject({ state: "READY", problem: null });
  });
});

describe("the end of a recording", () => {
  it("comes by itself when the room stays empty", async () => {
    world.time += EMPTY_MS - 1;
    await step();
    expect((await row())?.state).toBe("RECORDING");
    world.time += 1;
    await step();
    expect((await row())?.state).not.toBe("RECORDING");
  });

  it("comes after four hours", async () => {
    world.enter("ann");
    world.time += MAX_RECORDING_MS;
    await step();
    expect((await row())?.ended_at).toBe(new Date(world.time).toISOString());
  });

  it("is when the room was last in use, though it was noticed days later", async () => {
    const told: Array<string | null> = [];
    const { setStatus } = world.deps;
    world.deps.setStatus = (doc, status, endedAt) => {
      told.push(endedAt);
      return setStatus(doc, status, endedAt);
    };
    world.enter("ann");
    await agree("ann");
    await step();
    // The call goes on for a while without Switchboard, and then ends.
    world.end("ann", sound(20));
    world.inside = [];
    world.time += 3 * 24 * 60 * MINUTE;
    await step(4);
    expect(await lines()).not.toEqual([]);
    const end = new Date(T0 + 20_000).toISOString();
    expect(await row()).toMatchObject({ state: "READY", ended_at: end });
    expect(told).toEqual([end]);
  });

  it("is when someone was last seen if the sound went down with it all", async () => {
    world.enter("ann");
    await agree("ann");
    await step();
    world.time += MINUTE;
    await step();
    const seen = new Date(world.time).toISOString();
    world.running.clear();
    world.inside = [];
    world.time += 24 * 60 * MINUTE;
    await step();
    world.time += 2 * MINUTE;
    await step(3);
    expect(await row()).toMatchObject({ state: "INCOMPLETE", ended_at: seen });
  });

  /** As the app gets it, for the list of recordings. */
  const shown = async () => {
    const { actions, reducer, utils } = ChatServer;
    const state = [
      actions.addChannel({ id: "c", name: "Standup", kind: "VOICE" }),
      actions.addMember({
        id: "ann",
        name: "Ann",
        joinedAt: new Date(T0).toISOString(),
      }),
    ].reduce((d, action) => reducer(d, action), utils.createDocument()).state
      .global;
    const recordings = new Recordings({
      tables: { recordings: () => Promise.resolve(world.db) },
      servers: { loadServer: () => Promise.resolve({ state }) },
      names: { namesNow: () => Promise.resolve((_: string, n: string) => n) },
      callers: { checksIdentity: () => false },
    } as never);
    const list = await recordings.listRecordings(
      undefined as never,
      "s",
      "c",
      "ann",
    );
    return list.items[0];
  };

  it("is known while the text is still awaited, and stays so", async () => {
    world.enter("ann");
    await agree("ann");
    await step();
    expect((await shown()).endedAt).toBeNull();
    // The recorder went on for an hour while Switchboard was down.
    world.end("ann", sound(50, 5, 5), 60 * MINUTE);
    world.inside = [];
    world.time += 3 * 24 * 60 * MINUTE;
    const transcriber = world.deps.transcribe;
    world.deps.transcribe = null;
    const changed = vi.spyOn(world.deps, "changed");
    await step();
    const end = new Date(T0 + 60 * MINUTE).toISOString();
    expect(await shown()).toMatchObject({
      state: "TRANSCRIBING",
      endedAt: end,
    });
    expect(changed).toHaveBeenCalled();
    world.time += GIVE_UP_MS;
    await step(2);
    expect(await shown()).toMatchObject({ state: "INCOMPLETE", endedAt: end });
    world.deps.transcribe = transcriber;
    await tryAgain(world.db, id, world.time);
    await step(3);
    expect(await shown()).toMatchObject({ state: "READY", endedAt: end });
  });

  it("counts what was said though it couldn't be written down", async () => {
    world.enter("ann");
    await agree("ann");
    await step(2);
    // The recorder doesn't say how long it is.
    world.end("ann", sound(50, 5, 5));
    world.inside = [];
    world.failWith = new TranscriptionError("It answered 400.", false);
    world.time += 60 * MINUTE;
    await step();
    world.time += GIVE_UP_MS;
    await step(3);
    expect(await row()).toMatchObject({
      state: "INCOMPLETE",
      ended_at: new Date(T0 + MINUTE).toISOString(),
    });
  });

  it("is put right by words that come on a second try", async () => {
    world.enter("ann");
    await agree("ann");
    await step(2);
    world.end("ann", sound(50, 5, 5));
    world.inside = [];
    const { storage } = world.deps;
    const stream = () => Promise.reject(new Error("down"));
    world.deps.storage = { ...storage, stream };
    world.time += 60 * MINUTE;
    await step();
    world.time += GIVE_UP_MS;
    await step(3);
    expect(await row()).toMatchObject({
      state: "INCOMPLETE",
      ended_at: new Date(T0).toISOString(),
    });
    world.deps.storage = storage;
    await tryAgain(world.db, id, world.time);
    await step(3);
    expect(await row()).toMatchObject({
      state: "READY",
      ended_at: new Date(T0 + MINUTE).toISOString(),
    });
  });

  it("keeps the words of a failed file that is there on a second try", async () => {
    world.enter("ann");
    await agree("ann");
    await step(2);
    world.end("ann", null);
    world.inside = [];
    world.time += 60 * MINUTE;
    await step(3);
    expect((await row())?.state).toBe("INCOMPLETE");
    world.files.set((await files())[0].storage_key, sound(50, 5, 5));
    expect(await tryAgain(world.db, id, world.time)).toBe(true);
    await step(3);
    // The long part went in two pieces.
    expect(await lines()).toHaveLength(3);
    expect(await row()).toMatchObject({
      state: "READY",
      ended_at: new Date(T0 + MINUTE).toISOString(),
    });
  });

  it("is right in the document too when a second try is still incomplete", async () => {
    world.enter("ann", "bob");
    await agree("ann");
    await agree("bob");
    await step(2);
    world.end("ann", null);
    world.end("bob", null);
    world.inside = [];
    world.time += 60 * MINUTE;
    await step(3);
    expect(world).toMatchObject({
      document: "INCOMPLETE",
      documentEnd: new Date(T0).toISOString(),
    });
    const anns = (await files()).find((f) => f.user_id === "ann")!;
    world.files.set(anns.storage_key, sound(50, 5, 5));
    await tryAgain(world.db, id, world.time);
    await step(4);
    const end = new Date(T0 + MINUTE).toISOString();
    expect(await row()).toMatchObject({ state: "INCOMPLETE", ended_at: end });
    expect(world).toMatchObject({ document: "INCOMPLETE", documentEnd: end });
  });

  it.each([
    ["an hour", 60 * MINUTE],
    ["three days", 3 * 24 * 60 * MINUTE],
  ])(
    "doesn't come from others who are in the room after %s without us",
    async (_, outage) => {
      world.enter("ann");
      await step();
      world.time += MINUTE;
      await step();
      const seen = new Date(world.time).toISOString();
      world.inside = [];
      world.time += outage;
      world.enter("bob");
      world.inside[0].joinedAt = world.time / 1000 - 10;
      await step(3);
      expect(await row()).toMatchObject({ state: "READY", ended_at: seen });
    },
  );

  it("doesn't come while those from before are back after an outage", async () => {
    world.enter("ann");
    await agree("ann");
    await step();
    world.time += 10 * MINUTE;
    // The voice server was away too, and they had to connect anew.
    world.inside[0].joinedAt = world.time / 1000 - 10;
    await step();
    expect((await row())?.state).toBe("RECORDING");
  });

  it("waits for people to be back after an outage of the voice server", async () => {
    world.enter("ann");
    await agree("ann");
    await step();
    const { people } = world.deps;
    const outage = async () => {
      world.deps.people = () => Promise.reject(new Error("down"));
      world.time += EMPTY_MS + 10_000;
      await step();
      world.deps.people = people;
      world.time += 3000;
    };
    await outage();
    const [ann] = world.inside;
    world.inside = [];
    await step();
    expect((await row())?.state).toBe("RECORDING");
    world.time += 20_000;
    world.inside = [{ ...ann, joinedAt: world.time / 1000 }];
    await step();
    expect((await row())?.state).toBe("RECORDING");
    // Nobody is back this time: it ends when they were last seen.
    const seen = new Date(world.time).toISOString();
    await outage();
    world.inside = [];
    await step();
    world.time += BACK_MS;
    await step();
    expect((await row())?.state).not.toBe("RECORDING");
    expect((await row())?.seen_at).toBe(seen);
  });

  it("comes in time though the voice server fails now and then", async () => {
    world.enter("ann");
    await step();
    const { people } = world.deps;
    world.inside = [];
    const left = world.time;
    for (let n = 1; world.time < left + EMPTY_MS + BACK_MS; n++) {
      world.time += 3000;
      world.deps.people =
        n % 10 === 0 ? () => Promise.reject(new Error("down")) : people;
      await step();
    }
    expect((await row())?.state).not.toBe("RECORDING");
    expect((await row())?.seen_at).toBe(new Date(left).toISOString());
  });

  it("comes no later when asking fails in a room that was empty already", async () => {
    world.enter("ann");
    await agree("ann");
    await step();
    const { people } = world.deps;
    world.inside = [];
    const left = world.time;
    while (world.time < left + EMPTY_MS) {
      world.time += 3000;
      world.deps.people =
        world.time === left + MINUTE
          ? () => Promise.reject(new Error("down"))
          : people;
      await step();
    }
    expect((await row())?.state).not.toBe("RECORDING");
  });

  it("waits too when someone who didn't answer is back first", async () => {
    world.enter("ann", "bob");
    await agree("ann");
    await step();
    const { people } = world.deps;
    world.deps.people = () => Promise.reject(new Error("down"));
    world.time += EMPTY_MS + 10_000;
    await step();
    world.deps.people = people;
    const [ann, bob] = world.inside;
    world.inside = [{ ...bob, joinedAt: world.time / 1000 }];
    await step();
    expect((await row())?.state).toBe("RECORDING");
    world.time += 5000;
    world.inside.push({ ...ann, joinedAt: world.time / 1000 });
    await step();
    expect((await row())?.state).toBe("RECORDING");
    expect((await files()).map((f) => f.user_id)).toEqual(["ann"]);
  });

  it("comes at once after an outage when others are there by then", async () => {
    world.enter("ann");
    await agree("ann");
    await step();
    const { people } = world.deps;
    world.deps.people = () => Promise.reject(new Error("down"));
    world.time += EMPTY_MS + 10_000;
    await step();
    world.deps.people = people;
    world.inside = [];
    world.enter("dan");
    world.inside[0].joinedAt = world.time / 1000;
    await step();
    expect((await row())?.state).not.toBe("RECORDING");
  });

  it("is the moment someone stopped it", async () => {
    world.enter("ann");
    await step();
    world.time += 2500;
    await stopRecording(world.db, id, world.time);
    const end = new Date(world.time).toISOString();
    world.time += MINUTE;
    await step(2);
    expect(await row()).toMatchObject({ state: "READY", ended_at: end });
  });

  it("is that moment though the recorder ends a little later", async () => {
    world.enter("ann");
    await agree("ann");
    await step(2);
    world.time += 2500;
    await stopRecording(world.db, id, world.time);
    const end = new Date(world.time).toISOString();
    world.end("ann", sound(2), 4000);
    world.time += MINUTE;
    await step(3);
    expect(await row()).toMatchObject({ state: "READY", ended_at: end });
  });

  it("comes after four hours though the voice server can't be asked", async () => {
    world.deps.people = () => Promise.reject(new Error("down"));
    world.time += MAX_RECORDING_MS;
    await step();
    expect((await row())?.state).not.toBe("RECORDING");
  });

  it("without a word said is a finished meeting too", async () => {
    await stopRecording(world.db, id, world.time);
    await step(2);
    expect((await row())?.state).toBe("READY");
    expect(await lines()).toEqual([]);
  });
});

describe("the text", () => {
  beforeEach(async () => {
    world.enter("ann", "bob");
    await agree("ann");
    world.time += 10_000;
    await step();
    world.time += 5000;
    await agree("bob");
    await step();
    world.time += MINUTE;
    world.end("ann", sound(2, 5, 3));
    world.end("bob", sound(4));
    await step();
    await stopRecording(world.db, id, world.time);
  });

  it("puts everyone's words at their time in the meeting", async () => {
    await step(2);
    expect(
      (await lines()).map((l) => [l.speakerId, l.startMs, l.endMs]),
    ).toEqual([
      ["ann", 10_000, 12_200],
      ["bob", 15_000, 19_000],
      ["ann", 16_800, 20_000],
    ]);
    expect(await row()).toMatchObject({ state: "READY", problem: null });
    expect(world.document).toBe("READY");
  });

  it("waits while the budget is used up, says so, and pays for nothing twice", async () => {
    world.failWith = new TranscriptionError("The budget is used up.", true);
    await step(3);
    expect(await row()).toMatchObject({
      state: "TRANSCRIBING",
      problem: "The budget is used up.",
    });
    // Two files, but one answer is enough for both.
    expect(world.asked).toBeLessThanOrEqual(2);
    const before = world.asked;
    await step(3);
    expect(world.asked).toBe(before);
    world.failWith = null;
    world.time += 2 * MINUTE;
    await step(3);
    expect((await row())?.state).toBe("READY");
    expect(world.heard).toBe(3);
  });

  it("is given up after a day, and can be tried again", async () => {
    world.failWith = new TranscriptionError("It answered 400.", false);
    for (let i = 0; i < 6; i++) {
      await step();
      world.time += 60 * MINUTE;
    }
    expect((await row())?.state).toBe("TRANSCRIBING");
    world.time += GIVE_UP_MS;
    await step(2);
    expect(await row()).toMatchObject({
      state: "INCOMPLETE",
      problem: "It answered 400.",
    });
    world.failWith = null;
    expect(await tryAgain(world.db, id, world.time)).toBe(true);
    await step(3);
    expect(await row()).toMatchObject({ state: "READY", problem: null });
    expect(world.heard).toBe(3);
  });

  it("is still written down after an outage of more than a day", async () => {
    world.time += GIVE_UP_MS + MINUTE;
    await step(3);
    expect(await row()).toMatchObject({ state: "READY", problem: null });
    expect(await lines()).toHaveLength(3);
  });

  it("has its whole day though nobody can write it down right after such an outage", async () => {
    world.failWith = new TranscriptionError("Unreachable.", true);
    world.time += GIVE_UP_MS + MINUTE;
    await step(3);
    expect(await row()).toMatchObject({
      state: "TRANSCRIBING",
      problem: "Unreachable.",
    });
    world.failWith = null;
    world.time += 2 * MINUTE;
    await step(3);
    expect(await row()).toMatchObject({ state: "READY", problem: null });
    expect(await lines()).toHaveLength(3);
  });

  it("is given up a day after such an outage if it never works", async () => {
    world.failWith = new TranscriptionError("It answered 400.", false);
    world.time += GIVE_UP_MS + MINUTE;
    await step(3);
    expect((await row())?.state).toBe("TRANSCRIBING");
    world.time += GIVE_UP_MS;
    await step(2);
    expect(await row()).toMatchObject({
      state: "INCOMPLETE",
      problem: "It answered 400.",
    });
  });

  it("comes after such an outage though the voice server forgot the file", async () => {
    await world.db
      .updateTable("recording_files")
      .set({ state: "RECORDING" })
      .where("user_id", "=", "bob")
      .execute();
    world.running.clear();
    world.time += GIVE_UP_MS + MINUTE;
    await step(3);
    expect(await row()).toMatchObject({ state: "READY", problem: null });
    expect(await lines()).toHaveLength(3);
  });

  it("plays a line's own sound, and nothing for a made-up one", async () => {
    await step(2);
    const { deps } = world;
    const line = (await lines()).find((l) => l.speakerId === "bob")!;
    const sound = await soundOf(deps, id, line.id);
    expect(sound?.toString("latin1", 0, 4)).toBe("OggS");
    expect(await soundOf(deps, id, `${line.id}9`)).toBeNull();
    expect(await soundOf(deps, id, "../../x-0")).toBeNull();
    expect(await soundOf(deps, "other", line.id)).toBeNull();
  });

  it("goes at once when someone takes back their word after the meeting", async () => {
    await step(2);
    const theirs = (await lines()).find((l) => l.speakerId === "bob")!;
    await agree("bob", false);
    expect((await lines()).map((l) => l.speakerId)).toEqual(["ann", "ann"]);
    expect(await soundOf(world.deps, id, theirs.id)).toBeNull();
    await step();
    expect(world.files.size).toBe(1);
  });

  it("isn't asked for any more once someone says no or it is deleted", async () => {
    world.meanwhile = async () => {
      world.meanwhile = null;
      await deleteRecording(world.db, id);
    };
    await step(4);
    // One was on its way; it isn't kept, and no other follows.
    expect(world.asked).toBeLessThanOrEqual(2);
    expect(await lines()).toEqual([]);
    expect(
      await world.db.selectFrom("recording_lines").selectAll().execute(),
    ).toEqual([]);
    expect(world.files.size).toBe(0);
  });

  it("isn't kept when they say no while a piece is on its way", async () => {
    world.meanwhile = async () => {
      world.meanwhile = null;
      await agree("ann", false);
      await agree("bob", false);
    };
    await transcribe(world.deps);
    expect(world.asked).toBeGreaterThan(0);
    // Not even out of sight.
    expect(
      await world.db.selectFrom("recording_lines").selectAll().execute(),
    ).toEqual([]);
  });

  it("of others doesn't wait for a file that always fails", async () => {
    const works = world.deps.transcribe!;
    const [anns] = await files();
    // It holds up everything, as an outage would, and each time again.
    world.deps.storage.part = (key, from, to) =>
      key === anns.storage_key
        ? Promise.reject(new TranscriptionError("Unreachable.", true))
        : Promise.resolve(world.files.get(key)!.subarray(from, to));
    world.deps.transcribe = works;
    await step();
    expect(await lines()).toEqual([]);
    world.time += 2 * MINUTE;
    await step();
    expect((await lines()).map((l) => l.speakerId)).toEqual(["bob"]);
  });

  it("comes back whole on a second try though a recording failed", async () => {
    world.enter("cleo");
    await world.db
      .updateTable("recording_files")
      .set({ state: "LOST", started_at: null })
      .where("user_id", "=", "ann")
      .execute();
    world.failWith = new TranscriptionError("It answered 400.", false);
    await step();
    world.time += GIVE_UP_MS;
    await step(2);
    expect((await row())?.state).toBe("INCOMPLETE");
    world.failWith = null;
    await tryAgain(world.db, id, world.time);
    await step(2);
    expect((await row())?.state).toBe("INCOMPLETE");
    expect((await lines()).map((l) => l.speakerId)).toEqual(["bob"]);
  });

  it("is of no more than the meeting's length", async () => {
    for (const key of world.files.keys()) {
      world.files.set(key, sound(2, 3600, 2));
    }
    await step(2);
    expect(await lines()).toHaveLength(2);
  });

  it("of a file that isn't sound is given up at once", async () => {
    for (const key of world.files.keys()) {
      world.files.set(key, Buffer.from("<html>"));
    }
    await step(2);
    expect((await row())?.state).toBe("INCOMPLETE");
    expect(world.asked).toBe(0);
  });
});

describe("a no at an awkward moment", () => {
  const notRecorded = async () => {
    await step(3);
    expect([...world.running.values()].map((f) => f.state)).not.toContain(
      "RUNNING",
    );
    world.time += LATE_FILE_MS;
    await step(2);
    expect(await files()).toEqual([]);
    expect(world.files.size).toBe(0);
  };

  it("counts while it is checked whether they may talk", async () => {
    world.enter("bob");
    await agree("bob");
    world.deps.mayTalk = async () => {
      await agree("bob", false);
      return true;
    };
    await record(world.deps);
    expect(world.running.size).toBe(0);
    await notRecorded();
  });

  it("counts while the recorder starts", async () => {
    world.enter("bob");
    await agree("bob");
    world.meanwhile = () => agree("bob", false);
    await record(world.deps);
    expect([...world.running.values()].map((f) => f.state)).toEqual(["DONE"]);
    await notRecorded();
  });

  it("counts though another's file is in trouble", async () => {
    world.enter("ann", "bob");
    await agree("ann");
    await agree("bob");
    await step();
    const find = world.deps.recorder.find;
    world.deps.recorder.find = (egress) =>
      egress === "eg-0" ? Promise.reject(new Error("down")) : find(egress);
    world.deps.mayTalk = () => Promise.reject(new Error("no server"));
    await agree("bob", false);
    await step();
    expect(world.running.get("eg-1")?.state).toBe("DONE");
  });

  it("counts though only the answer got written down", async () => {
    world.enter("bob");
    await agree("bob");
    await step();
    await world.db
      .updateTable("recording_answers")
      .set({ agreed: 0 })
      .execute();
    await notRecorded();
  });

  it("deletes the sound also when the recorder is gone for good", async () => {
    world.enter("bob");
    await agree("bob");
    await step();
    world.end("bob", sound(2));
    await step();
    const down = () => Promise.reject(new Error("switched off"));
    Object.assign(world.deps.recorder, {
      find: down,
      inRoom: down,
      stop: down,
    });
    await agree("bob", false);
    await step();
    expect(world.files.size).toBe(0);
    world.time += 25 * 60 * MINUTE;
    await step();
    expect(await files()).toEqual([]);
  });

  it("deletes a file that comes in hours later, too", async () => {
    world.enter("bob");
    await agree("bob");
    await step();
    const [{ storage_key }] = await files();
    world.running.clear();
    await agree("bob", false);
    world.time += 5 * MINUTE;
    await step();
    world.files.set(storage_key, sound(2));
    world.time += 60 * MINUTE;
    await step();
    expect(world.files.size).toBe(0);
  });
});

describe("a recorder or voice server in trouble", () => {
  it("loses only the file that failed, and says that a part is missing", async () => {
    world.enter("ann", "bob");
    await agree("ann");
    await agree("bob");
    await step();
    world.end("ann", null);
    world.end("bob", sound(2));
    await stopRecording(world.db, id, world.time);
    await step(3);
    expect(await row()).toMatchObject({
      state: "INCOMPLETE",
      problem: "A part couldn't be recorded.",
    });
    expect((await lines()).map((l) => l.speakerId)).toEqual(["bob"]);
  });

  it("doesn't wait for good for a recorder that is gone", async () => {
    world.enter("ann", "bob");
    await agree("ann");
    await agree("bob");
    await step(2);
    world.end("bob", sound(2));
    await step();
    await stopRecording(world.db, id, world.time);
    const { recorder } = world.deps;
    const down = () => Promise.reject(new Error("switched off"));
    world.deps.recorder = { ...recorder, find: down, inRoom: down };
    world.time += GIVE_UP_MS - MINUTE;
    await step(2);
    expect((await row())?.state).toBe("TRANSCRIBING");
    world.time += MINUTE;
    await step(2);
    expect((await row())?.state).toBe("INCOMPLETE");
    expect((await lines()).map((l) => l.speakerId)).toEqual(["bob"]);
    // Its file may be there all the same.
    world.deps.recorder = recorder;
    const anns = (await files()).find((f) => f.user_id === "ann")!;
    world.files.set(anns.storage_key, sound(2));
    expect(await tryAgain(world.db, id, world.time)).toBe(true);
    await step(2);
    expect((await row())?.state).toBe("READY");
    expect(await lines()).toHaveLength(2);
  });

  it.each([
    ["takes the stop and never ends", () => Promise.resolve()],
    ["refuses the stop", () => Promise.reject(new Error("no answer"))],
  ])("doesn't wait for good for one that %s", async (_, stop) => {
    world.enter("ann", "bob");
    await agree("ann");
    await agree("bob");
    await step(2);
    world.end("bob", sound(2));
    world.deps.recorder.stop = stop;
    await stopRecording(world.db, id, world.time);
    world.time += GIVE_UP_MS - MINUTE;
    await step(2);
    expect((await row())?.state).toBe("TRANSCRIBING");
    world.time += MINUTE;
    await step(2);
    expect((await row())?.state).toBe("INCOMPLETE");
    expect((await lines()).map((l) => l.speakerId)).toEqual(["bob"]);
    expect(await transcribe(world.deps)).toBe(false);
    // Its file may have come in all the same.
    const anns = (await files()).find((f) => f.user_id === "ann")!;
    world.files.set(anns.storage_key, sound(2));
    expect(await tryAgain(world.db, id, world.time)).toBe(true);
    await step(2);
    expect((await row())?.state).toBe("READY");
    expect(await lines()).toHaveLength(2);
  });

  it("keeps a file the voice server forgot", async () => {
    world.enter("ann");
    await agree("ann");
    await step(2);
    const [file] = await files();
    world.files.set(file.storage_key, sound(2));
    world.running.clear();
    world.inside = [];
    world.time += 2 * MINUTE;
    await step();
    world.time += 2 * MINUTE;
    await step(3);
    expect((await row())?.state).toBe("READY");
    expect(await lines()).toHaveLength(1);
  });
});

describe("a recorder that always fails", () => {
  it("nor is one that ends every file at once", async () => {
    world.enter("ann");
    await agree("ann");
    for (let i = 0; i < 100; i++) {
      await step();
      world.end("ann", sound(1));
      world.time += 3000;
    }
    expect(world.running.size).toBeLessThanOrEqual(5);
  });

  it("is asked a few times, not all meeting long", async () => {
    world.enter("ann");
    await agree("ann");
    for (let i = 0; i < 60; i++) {
      await step();
      world.end("ann", null);
      world.time += MINUTE;
    }
    expect(world.running.size).toBe(5);
    expect((await row())?.problem).toBe("A part couldn't be recorded.");
  });
});

describe("deleting", () => {
  it("happens by itself once the room is gone", async () => {
    world.gone = true;
    await dropOrphans(world.deps);
    world.time += 50 * MINUTE;
    await dropOrphans(world.deps);
    // It was there all the time, only not to be found.
    world.gone = false;
    await dropOrphans(world.deps);
    world.gone = true;
    world.time += 50 * MINUTE;
    await dropOrphans(world.deps);
    expect(await row()).toBeDefined();
    world.time += 61 * MINUTE;
    await dropOrphans(world.deps);
    expect(await row()).toBeUndefined();
  });

  it("removes files, text and document of a recording that still runs", async () => {
    world.enter("ann");
    await agree("ann");
    await step();
    await deleteRecording(world.db, id);
    expect(await row()).toBeUndefined();
    await step(4);
    expect(world.document).toBeNull();
    expect(world.files.size).toBe(0);
    expect(
      await world.db.selectFrom("recordings").selectAll().execute(),
    ).toEqual([]);
  });

  it("rests while a file may still come in, and then goes on", async () => {
    world.enter("ann");
    await agree("ann");
    await step();
    world.running.clear();
    world.time += 5 * MINUTE;
    await deleteRecording(world.db, id);
    expect(await tidy(world.deps)).toBe(true);
    expect(await tidy(world.deps)).toBe(false);
    expect(await files()).toHaveLength(1);
    world.time += LATE_FILE_MS;
    expect(await tidy(world.deps)).toBe(true);
    expect(
      await world.db.selectFrom("recordings").selectAll().execute(),
    ).toEqual([]);
  });

  it("removes the sound after its days, and keeps the text", async () => {
    world.enter("ann");
    await agree("ann");
    await step();
    await stopRecording(world.db, id, world.time);
    await step(4);
    expect(world.files.size).toBe(1);
    world.time += 31 * 24 * 60 * MINUTE;
    await step();
    expect(world.files.size).toBe(0);
    expect(await row()).toMatchObject({ state: "READY" });
    expect((await row())?.cleared_at).toBeTruthy();
    expect(await tryAgain(world.db, id, world.time)).toBe(false);
  });

  it("takes the days from the settings, within reason", () => {
    expect(keepDays({})).toBe(30);
    expect(keepDays({ RECORDING_KEEP_DAYS: "7" })).toBe(7);
    expect(keepDays({ RECORDING_KEEP_DAYS: "0" })).toBe(30);
    expect(keepDays({ RECORDING_KEEP_DAYS: "forever" })).toBe(30);
  });
});
