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

function withRoleAndMember(): Doc {
  return apply(
    utils.createDocument(),
    actions.addRole({
      id: "mod",
      name: " Moderator ",
      color: "#22d3ee",
      permissions: ["MANAGE_MESSAGES", "MANAGE_MESSAGES", "SEND_MESSAGES"],
      hoist: true,
    }),
    actions.addMember({ id: "alice", name: " Alice ", joinedAt: JOINED }),
  );
}

describe("Chat Server v1 roles", () => {
  it("adds a role above @everyone, without duplicate permissions", () => {
    const document = withRoleAndMember();
    expect(document.state.global.roles.map((role) => role.id)).toStrictEqual([
      "mod",
      "everyone",
    ]);
    expect(document.state.global.roles[0]).toStrictEqual({
      id: "mod",
      name: "Moderator",
      color: "#22d3ee",
      permissions: ["MANAGE_MESSAGES", "SEND_MESSAGES"],
      hoist: true,
    });
  });

  it("keeps a new role last when @everyone is gone from the list", () => {
    const empty = utils.createDocument();
    empty.state.global.roles = [];
    const document = apply(
      empty,
      actions.addRole({
        id: "r",
        name: "R",
        color: "#fff",
        permissions: [],
        hoist: false,
      }),
    );
    expect(document.state.global.roles.map((role) => role.id)).toStrictEqual([
      "r",
    ]);
  });

  it("refuses a duplicate role and a blank name", () => {
    let document = apply(
      withRoleAndMember(),
      actions.addRole({
        id: "mod",
        name: "x",
        color: "#fff",
        permissions: [],
        hoist: false,
      }),
    );
    expect(lastError(document)).toBe("Role mod exists.");
    document = apply(
      document,
      actions.addRole({
        id: "r2",
        name: " ",
        color: "#fff",
        permissions: [],
        hoist: false,
      }),
    );
    expect(lastError(document)).toBe(
      "A role needs a name of at most 100 characters.",
    );
  });

  it("updates a role and refuses a missing role or a blank name", () => {
    let document = apply(
      withRoleAndMember(),
      actions.updateRole({
        id: "mod",
        name: "Mods",
        color: "#f43f5e",
        permissions: ["ADMINISTRATOR", "ADMINISTRATOR"],
        hoist: false,
      }),
    );
    expect(document.state.global.roles[0]).toStrictEqual({
      id: "mod",
      name: "Mods",
      color: "#f43f5e",
      permissions: ["ADMINISTRATOR"],
      hoist: false,
    });
    document = apply(document, actions.updateRole({ id: "mod" }));
    expect(document.state.global.roles[0].name).toBe("Mods");
    document = apply(document, actions.updateRole({ id: "nope", name: "x" }));
    expect(lastError(document)).toBe("No role has id nope.");
    document = apply(document, actions.updateRole({ id: "mod", name: "" }));
    expect(lastError(document)).toBe(
      "A role needs a name of at most 100 characters.",
    );
  });

  it("removes a role from the list and from every member", () => {
    let document = apply(
      withRoleAndMember(),
      actions.assignRole({ memberId: "alice", roleId: "mod" }),
      actions.removeRole({ id: "mod" }),
    );
    expect(document.state.global.roles.map((role) => role.id)).toStrictEqual([
      "everyone",
    ]);
    expect(document.state.global.members[0].roleIds).toStrictEqual([]);
    document = apply(document, actions.removeRole({ id: "mod" }));
    expect(lastError(document)).toBe("No role has id mod.");
    document = apply(document, actions.removeRole({ id: "everyone" }));
    expect(lastError(document)).toBe("The @everyone role stays.");
  });
});

describe("Chat Server v1 members", () => {
  it("adds a member with roles, dropping @everyone and duplicates", () => {
    const document = apply(
      withRoleAndMember(),
      actions.addMember({
        id: "bob",
        name: "Bob",
        avatarColor: "#f59e0b",
        roleIds: ["mod", "mod", "everyone"],
        joinedAt: JOINED,
      }),
    );
    expect(document.state.global.members).toStrictEqual([
      {
        id: "alice",
        name: "Alice",
        avatarColor: null,
        roleIds: [],
        joinedAt: JOINED,
      },
      {
        id: "bob",
        name: "Bob",
        avatarColor: "#f59e0b",
        roleIds: ["mod"],
        joinedAt: JOINED,
      },
    ]);
  });

  it("refuses a duplicate member, a blank name and a missing role", () => {
    let document = apply(
      withRoleAndMember(),
      actions.addMember({ id: "alice", name: "Again", joinedAt: JOINED }),
    );
    expect(lastError(document)).toBe("Member alice exists.");
    document = apply(
      document,
      actions.addMember({ id: "c", name: " ", joinedAt: JOINED }),
    );
    expect(lastError(document)).toBe(
      "A member needs a name of at most 64 characters.",
    );
    document = apply(
      document,
      actions.addMember({
        id: "d",
        name: "D",
        roleIds: ["ghost"],
        joinedAt: JOINED,
      }),
    );
    expect(lastError(document)).toBe("No role has id ghost.");
  });

  it("updates a member and refuses a missing member or a blank name", () => {
    let document = apply(
      withRoleAndMember(),
      actions.updateMember({
        id: "alice",
        name: "Alicia",
        avatarColor: "#10b981",
      }),
    );
    expect(document.state.global.members[0]).toMatchObject({
      name: "Alicia",
      avatarColor: "#10b981",
    });
    document = apply(document, actions.updateMember({ id: "alice" }));
    expect(document.state.global.members[0].name).toBe("Alicia");
    document = apply(document, actions.updateMember({ id: "nope", name: "x" }));
    expect(lastError(document)).toBe("No member has id nope.");
    document = apply(
      document,
      actions.updateMember({ id: "alice", name: "  " }),
    );
    expect(lastError(document)).toBe(
      "A member needs a name of at most 64 characters.",
    );
  });

  it("removes a member and refuses a missing one", () => {
    let document = apply(
      withRoleAndMember(),
      actions.removeMember({ id: "alice" }),
    );
    expect(document.state.global.members).toStrictEqual([]);
    document = apply(document, actions.removeMember({ id: "alice" }));
    expect(lastError(document)).toBe("No member has id alice.");
  });

  it("assigns and unassigns roles", () => {
    let document = apply(
      withRoleAndMember(),
      actions.assignRole({ memberId: "alice", roleId: "mod" }),
      actions.assignRole({ memberId: "alice", roleId: "mod" }),
      actions.assignRole({ memberId: "alice", roleId: "everyone" }),
    );
    expect(document.state.global.members[0].roleIds).toStrictEqual(["mod"]);
    document = apply(
      document,
      actions.unassignRole({ memberId: "alice", roleId: "mod" }),
    );
    expect(document.state.global.members[0].roleIds).toStrictEqual([]);
  });

  it("refuses role changes for a missing member or role and for @everyone", () => {
    let document = apply(
      withRoleAndMember(),
      actions.assignRole({ memberId: "nope", roleId: "mod" }),
    );
    expect(lastError(document)).toBe("No member has id nope.");
    document = apply(
      document,
      actions.assignRole({ memberId: "alice", roleId: "ghost" }),
    );
    expect(lastError(document)).toBe("No role has id ghost.");
    document = apply(
      document,
      actions.unassignRole({ memberId: "alice", roleId: "everyone" }),
    );
    expect(lastError(document)).toBe("Every member holds @everyone.");
    document = apply(
      document,
      actions.unassignRole({ memberId: "nope", roleId: "mod" }),
    );
    expect(lastError(document)).toBe("No member has id nope.");
  });
});
