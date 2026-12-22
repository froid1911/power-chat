import { describe, expect, it } from "vitest";
import { Meeting } from "../../index.js";

const { actions, reducer, utils } = Meeting;
type Action = Parameters<typeof reducer>[1];
const startedAt = "2026-12-22T10:00:00.000Z";
const start = actions.startMeeting({
  title: " Weekly ",
  serverId: "s",
  channelId: "c",
  channelName: "Standup",
  private: true,
  startedBy: "ann",
  startedAt,
});
const ann = actions.addSpeaker({ id: "ann", name: "Ann" });
const bob = actions.addSpeaker({ id: "bob", name: "Bob" });
const line = (
  id: string,
  speakerId: string,
  startMs: number,
  endMs = startMs,
) => ({
  id,
  speakerId,
  startMs,
  endMs,
  text: id,
});

function run(...list: Action[]) {
  const document = list.reduce(
    (doc, action) => reducer(doc, action),
    utils.createDocument(),
  );
  return {
    state: document.state.global,
    errors: document.operations.global.map((op) => op.error ?? null),
  };
}

describe("a meeting", () => {
  it("starts once, and nothing goes before", () => {
    const { state, errors } = run(ann, start, start);
    expect(state).toMatchObject({
      status: "RECORDING",
      title: "Weekly",
      private: true,
      speakers: [],
    });
    expect(errors.map(Boolean)).toEqual([true, false, true]);
  });

  it("keeps lines in the order they were said, each once", () => {
    const { state } = run(
      start,
      ann,
      bob,
      actions.addLines({
        lines: [line("a2", "ann", 5000), line("a1", "ann", 0)],
      }),
      actions.addLines({
        lines: [line("b1", "bob", 2000), line("a1", "ann", 0)],
      }),
    );
    expect(state.lines.map((l) => l.id)).toEqual(["a1", "b1", "a2"]);
  });

  it("refuses a line of someone who isn't in it, and all that came with it", () => {
    const { state, errors } = run(
      start,
      ann,
      actions.addLines({ lines: [line("a1", "ann", 0), line("x", "eve", 1)] }),
      actions.addLines({ lines: [line("a1", "ann", 5, 1)] }),
      actions.addLines({
        lines: Array.from({ length: 201 }, (_, i) => line(`${i}`, "ann", i)),
      }),
    );
    expect(state.lines).toEqual([]);
    expect(errors.filter(Boolean)).toHaveLength(3);
  });

  it("forgets someone with their words", () => {
    const { state } = run(
      start,
      ann,
      bob,
      actions.addLines({ lines: [line("a1", "ann", 0), line("b1", "bob", 1)] }),
      actions.removeSpeaker({ id: "bob" }),
    );
    expect(state.speakers.map((s) => s.id)).toEqual(["ann"]);
    expect(state.lines.map((l) => l.id)).toEqual(["a1"]);
  });

  it("ends, and keeps when it ended", () => {
    const { state } = run(
      start,
      actions.setMeetingStatus({ status: "TRANSCRIBING", endedAt: startedAt }),
      actions.setMeetingStatus({ status: "READY" }),
    );
    expect(state).toMatchObject({ status: "READY", endedAt: startedAt });
  });
});
