import { describe, expect, it } from "vitest";
import { Conversation } from "../../index.js";

const { actions, reducer, utils } = Conversation;
type Action = Parameters<typeof reducer>[1];
const joinedAt = "2026-12-22T10:00:00.000Z";
const person = (id: string) => ({ id, name: id, avatarColor: null, joinedAt });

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
const direct = actions.startConversation({
  kind: "DIRECT",
  name: "ignored",
  createdBy: "ann",
  participants: [person("ann"), person("bob")],
});
const group = (...ids: string[]) =>
  actions.startConversation({
    kind: "GROUP",
    name: " Launch ",
    createdBy: ids[0],
    participants: ids.map(person),
  });

describe("a direct conversation", () => {
  it("is between two people, for good", () => {
    const { state, errors } = run(
      direct,
      actions.addParticipant(person("cleo")),
      actions.removeParticipant({ id: "bob" }),
      actions.renameConversation({ name: "Us" }),
      group("dan", "eve", "fay"),
    );
    expect(errors[0]).toBeNull();
    expect(errors.slice(1).every(Boolean)).toBe(true);
    expect(state).toMatchObject({ kind: "DIRECT", name: null });
    expect(state.participants.map((p) => p.id)).toEqual(["ann", "bob"]);
  });
  it.each([[["ann"]], [["ann", "ann"]], [["ann", "bob", "cleo"]]])(
    "isn't one of %j",
    (ids) => {
      const { state, errors } = run(
        actions.startConversation({
          kind: "DIRECT",
          createdBy: "ann",
          participants: ids.map(person),
        }),
      );
      expect(errors[0]).toBeTruthy();
      expect(state.kind).toBeNull();
    },
  );
});

describe("a group", () => {
  const ten = Array.from({ length: 10 }, (_, i) => `p${i}`);
  it("takes people until it is full, and lets them go", () => {
    const { state, errors } = run(
      group("ann", "bob", "cleo"),
      actions.addParticipant(person("dan")),
      actions.addParticipant(person("dan")),
      actions.removeParticipant({ id: "bob" }),
      actions.removeParticipant({ id: "nobody" }),
    );
    expect(errors.map(Boolean)).toEqual([false, false, true, false, true]);
    expect(state.name).toBe("Launch");
    expect(state.participants.map((p) => p.id)).toEqual(["ann", "cleo", "dan"]);
    expect(
      run(group(...ten), actions.addParticipant(person("late"))).errors[1],
    ).toMatch(/at most 10/);
    expect(run(group(...ten, "late")).errors[0]).toMatch(/at most 10/);
  });
  it("can be renamed, also back to no name", () => {
    const { state } = run(
      group("ann", "bob", "cleo"),
      actions.renameConversation({ name: "  " }),
      actions.updateParticipant({ id: "bob", name: "Bobby" }),
    );
    expect(state.name).toBeNull();
    expect(state.participants[1].name).toBe("Bobby");
  });
});

it("does nothing before it starts", () => {
  expect(run(actions.addParticipant(person("ann"))).errors[0]).toBeTruthy();
  expect(run(actions.renameConversation({ name: "x" })).errors[0]).toBeTruthy();
});
