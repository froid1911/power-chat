import { describe, expect, it } from "vitest";
import { ChatServerV2 } from "../../index.js";

const { actions, reducer, utils } = ChatServerV2;

type Doc = ReturnType<typeof utils.createDocument>;
type Action = Parameters<typeof reducer>[1];

const JOINED = "2026-12-21T10:00:00.000Z";

function apply(document: Doc, ...list: Action[]): Doc {
  return list.reduce((doc, action) => reducer(doc, action), document);
}

function lastError(document: Doc): string | undefined {
  return document.operations.global.at(-1)?.error;
}

function withChannelAndMembers(): Doc {
  return apply(
    utils.createDocument(),
    actions.addChannel({ id: "ops", name: "ops", kind: "TEXT" }),
    actions.addMember({ id: "alice", name: "Alice", joinedAt: JOINED }),
    actions.addMember({ id: "bob", name: "Bob", joinedAt: JOINED }),
  );
}

const channelOf = (document: Doc) =>
  document.state.global.channels.find((c) => c.id === "ops");

describe("Chat Server v1 private channels", () => {
  it("makes a channel private and public again", () => {
    let document = apply(
      withChannelAndMembers(),
      actions.setChannelPrivacy({ channelId: "ops", private: true }),
    );
    expect(channelOf(document)).toMatchObject({ private: true, access: [] });
    document = apply(
      document,
      actions.setChannelPrivacy({ channelId: "ops", private: false }),
    );
    expect(channelOf(document)?.private).toBe(false);
  });

  it("gives, changes and removes a member's access", () => {
    let document = apply(
      withChannelAndMembers(),
      actions.setChannelAccess({
        channelId: "ops",
        memberId: "alice",
        level: "ADMIN",
      }),
      actions.setChannelAccess({
        channelId: "ops",
        memberId: "bob",
        level: "READ",
      }),
      actions.setChannelAccess({
        channelId: "ops",
        memberId: "bob",
        level: "WRITE",
      }),
    );
    expect(channelOf(document)?.access).toStrictEqual([
      { memberId: "alice", level: "ADMIN" },
      { memberId: "bob", level: "WRITE" },
    ]);
    document = apply(
      document,
      actions.removeChannelAccess({ channelId: "ops", memberId: "bob" }),
    );
    expect(channelOf(document)?.access).toStrictEqual([
      { memberId: "alice", level: "ADMIN" },
    ]);
  });

  it("works on a channel made before access lists existed", () => {
    const old = withChannelAndMembers();
    const channel = channelOf(old);
    if (channel) {
      channel.private = null;
      channel.access = null;
    }
    let document = apply(
      old,
      actions.setChannelAccess({
        channelId: "ops",
        memberId: "alice",
        level: "READ",
      }),
    );
    expect(channelOf(document)?.access).toStrictEqual([
      { memberId: "alice", level: "READ" },
    ]);
    const again = withChannelAndMembers();
    const bare = channelOf(again);
    if (bare) bare.access = null;
    document = apply(
      again,
      actions.removeChannelAccess({ channelId: "ops", memberId: "alice" }),
      actions.setChannelPrivacy({ channelId: "ops", private: true }),
    );
    expect(channelOf(document)).toMatchObject({ private: true, access: [] });
  });

  it("refuses a missing channel or member", () => {
    let document = apply(
      withChannelAndMembers(),
      actions.setChannelPrivacy({ channelId: "nope", private: true }),
    );
    expect(lastError(document)).toBe("No channel has id nope.");
    document = apply(
      document,
      actions.setChannelAccess({
        channelId: "nope",
        memberId: "alice",
        level: "READ",
      }),
    );
    expect(lastError(document)).toBe("No channel has id nope.");
    document = apply(
      document,
      actions.setChannelAccess({
        channelId: "ops",
        memberId: "ghost",
        level: "READ",
      }),
    );
    expect(lastError(document)).toBe("No member has id ghost.");
    document = apply(
      document,
      actions.removeChannelAccess({ channelId: "nope", memberId: "alice" }),
    );
    expect(lastError(document)).toBe("No channel has id nope.");
  });

  it("takes a removed member off every access list", () => {
    const document = apply(
      withChannelAndMembers(),
      actions.addChannel({ id: "plain", name: "plain", kind: "TEXT" }),
      actions.setChannelAccess({
        channelId: "ops",
        memberId: "bob",
        level: "WRITE",
      }),
      actions.setChannelAccess({
        channelId: "ops",
        memberId: "alice",
        level: "ADMIN",
      }),
      actions.removeMember({ id: "bob" }),
    );
    expect(channelOf(document)?.access).toStrictEqual([
      { memberId: "alice", level: "ADMIN" },
    ]);
  });
});
