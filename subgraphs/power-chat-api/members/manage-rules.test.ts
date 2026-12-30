import { expect, it } from "vitest";
import { ChatServer } from "../../../document-models/chat-server/index.js";
import { checkedAction, parseManageActions } from "./manage-rules.js";

const change = { type: "UPDATE_CHANNEL", input: { id: "general" } };
const times = (count: number, one: object = change) =>
  JSON.stringify(Array.from({ length: count }, () => one));

it("takes 500 changes at once, and no more", () => {
  expect(parseManageActions(times(500))).toHaveLength(500);
  expect(() => parseManageActions(times(501))).toThrow("too many changes");
});

it("refuses a text of more than a million characters unread", () => {
  const long = { type: "UPDATE_CHANNEL", input: { topic: "t".repeat(1e6) } };
  expect(() => parseManageActions(times(1, long))).toThrow("too many changes");
});

it("takes only the changes it lists, also from an administrator", () => {
  const { actions, reducer, utils } = ChatServer;
  const { state } = [
    actions.addRole({
      id: "admin",
      name: "Admin",
      color: "#fff",
      permissions: ["ADMINISTRATOR"],
      hoist: true,
    }),
    actions.addMember({
      id: "ann",
      name: "Ann",
      joinedAt: "2026-12-25T10:00:00.000Z",
    }),
    actions.assignRole({ memberId: "ann", roleId: "admin" }),
  ].reduce((doc, action) => reducer(doc, action), utils.createDocument());
  const by = (type: string) =>
    checkedAction(state.global, "ann", type, { id: "c", name: "news" });
  for (const type of ["constructor", "toString", "__proto__", "ADD_MEMBER"])
    expect(() => by(type), type).toThrow("can't be managed here");
  expect(by("UPDATE_CHANNEL").type).toBe("UPDATE_CHANNEL");
});
