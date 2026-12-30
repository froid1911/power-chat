/** Pressing Send once more after a forward that seemed to fail. */
import { expect, it, vi } from "vitest";
import { draw, nameOf } from "../lib/test-draw.js";

vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("../lib/test-draw.js")).hooks,
}));
vi.mock("../lib/profiles.js", async (real) => ({
  ...(await real<object>()),
  useBotFaces: () => new Map(),
  useNames: () => (_id: string, name: string) => name,
}));

const { ForwardDialog } = await import("./ForwardDialog.js");

const open = (onSend: unknown) => {
  const general = {
    ...{ id: "general", name: "general", kind: "TEXT", private: false },
    ...{ categoryId: null, topic: null, access: [] },
  };
  const everyone = {
    ...{ id: "everyone", name: "@everyone", color: "#a1a8b8", hoist: false },
    permissions: ["SEND_MESSAGES"],
  };
  const view = draw(ForwardDialog, {
    ...{ onSend, onClose: () => undefined, talks: [], meId: "0x1" },
    ...{ canTalk: false, checksIdentity: true, features: null },
    message: {
      authorId: "0x1",
      authorName: "Ann",
      content: "Hi",
      attachments: [],
    },
    source: { kind: "channel", id: "general", channel: general },
    server: {
      ...{ name: "Team", channels: [general], roles: [everyone] },
      ...{ categories: [], members: [{ id: "0x1", name: "Ann", roleIds: [] }] },
    },
  });
  const option = view.find(({ props }) => props.role === "option")!;
  (option.props.onClick as () => void)();
  return async () => {
    const form = view.find((each) => nameOf(each) === "form")!;
    (form.props.onSubmit as (e: object) => void)({ preventDefault() {} });
    await new Promise((done) => setTimeout(done, 0));
  };
};

it("sends the same words to the same place under the same id", async () => {
  const ids: string[] = [];
  let text = "Hi";
  const onSend = (
    _to: unknown,
    _note: string,
    idFor: (channelId: string, content: string) => string,
  ) => {
    ids.push(idFor("general", text));
    return Promise.reject(new Error("No answer"));
  };
  const send = open(onSend);
  await send();
  await send();
  text = "Hi, with a note";
  await send();
  expect(ids).toHaveLength(3);
  expect(ids[1]).toBe(ids[0]);
  // The server keeps the first message of an id: other words need their own.
  expect(ids[2]).not.toBe(ids[0]);
  // Forwarded again on purpose, it is a new message.
  text = "Hi";
  await open(onSend)();
  expect(ids[3]).not.toBe(ids[0]);
});
