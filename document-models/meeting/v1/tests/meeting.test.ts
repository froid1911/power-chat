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

const ready = actions.setMeetingStatus({ status: "READY", endedAt: startedAt });

describe("a meeting", () => {
  it("starts once, and nothing goes before", () => {
    const { state, errors } = run(ready, start, start);
    expect(state).toMatchObject({
      status: "RECORDING",
      title: "Weekly",
      private: true,
      endedAt: null,
    });
    expect(errors.map(Boolean)).toEqual([true, false, true]);
  });

  it("ends, and keeps when", () => {
    const { state } = run(
      start,
      actions.setMeetingStatus({ status: "INCOMPLETE", endedAt: startedAt }),
      actions.setMeetingStatus({ status: "READY" }),
    );
    expect(state).toMatchObject({ status: "READY", endedAt: startedAt });
  });
});
