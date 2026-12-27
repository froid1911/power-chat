import { expect, it } from "vitest";
import type { OutgoingHere, OutgoingWebhook } from "./services-api.js";
import {
  addressProblem,
  changedIn,
  hostIn,
  listensText,
  deliveryPlace,
  outgoingTestText,
  suggestOutgoing,
  t3Prompt,
  whoText,
  wordOf,
  wordProblem,
} from "./outgoing.js";

const state = {
  members: [{ id: "0x1", name: "Tom Reed", roleIds: [], joinedAt: "" }],
  roles: [{ id: "r1", name: "Admins" }],
} as unknown as Parameters<typeof wordProblem>[1];

const here = (more: Partial<OutgoingHere> = {}): OutgoingHere => ({
  id: "o1",
  name: "Fleet",
  color: null,
  picture: null,
  word: "fleet",
  host: "hooks.example",
  who: "EVERYONE",
  mayUse: true,
  ownerName: "Tom",
  ...more,
});

it("makes a word out of whatever is typed", () => {
  expect(wordOf("@My Fleet-2!")).toBe("myfleet-2");
  expect(wordOf("x".repeat(40))).toHaveLength(24);
});

it("takes no word that means somebody or something else here", () => {
  const others = [{ word: "fleet", name: "The fleet" }];
  expect(wordProblem("ops", state, others)).toBeNull();
  expect(wordProblem("o", state, others)).toContain("at least 2");
  expect(wordProblem("everyone", state, others)).toContain("calling people");
  expect(wordProblem("here", state, others)).toContain("calling people");
  expect(wordProblem("tomreed", state, others)).toContain("means Tom Reed");
  expect(wordProblem("admins", state, others)).toContain("means Admins");
  expect(wordProblem("fleet", state, others)).toContain("means The fleet");
});

it("knows a web address, and shows only its host", () => {
  expect(hostIn(" https://hooks.example:8443/t/secret ")).toBe(
    "hooks.example:8443",
  );
  // Whoever runs the Switchboard may allow such a one.
  expect(addressProblem("http://localhost:3773/hook")).toBeNull();
  expect(addressProblem("")).toContain("Paste");
  expect(addressProblem("hooks.example")).toContain("https://");
  expect(addressProblem("ftp://hooks.example")).toContain("https://");
});

it("says whom it listens to", () => {
  const of = (more: Partial<OutgoingWebhook>) =>
    whoText({
      who: "OWNER",
      people: [],
      isMine: false,
      madeByName: "Tom",
      ...more,
    });
  expect(of({ isMine: true })).toBe("Only you");
  expect(of({})).toBe("Only Tom");
  expect(of({ who: "CHOSEN", people: ["0x2"] })).toBe(
    "Tom and 1 person they chose",
  );
  expect(of({ who: "CHOSEN", people: ["0x2", "0x3"], isMine: true })).toBe(
    "You and 2 people you chose",
  );
  expect(of({ who: "EVERYONE" })).toBe("Everyone who may write there");
});

it("tells members where their messages go, and who may use it", () => {
  expect(listensText(here())).toBe(
    "Messages that start with @fleet go to hooks.example, set up by Tom.",
  );
  expect(listensText(here({ who: "OWNER" }))).toContain("Only Tom may use it.");
});

it("offers only what the person may use, by its word or name", () => {
  const all = [
    here(),
    here({ id: "o2", word: "ops", name: "Night shift" }),
    here({ id: "o3", word: "flags", name: "Flags", mayUse: false }),
  ];
  const ids = (query: string) => suggestOutgoing(all, query).map((w) => w.id);
  expect(ids("")).toEqual(["o1", "o2"]);
  expect(ids("FL")).toEqual(["o1"]);
  expect(ids("night")).toEqual(["o2"]);
});

it("sends only what was changed", () => {
  const before = {
    ...here(),
    channelIds: ["general"],
    people: [],
    picture: "data:image/png;base64,AAAA",
    answers: true,
  } as unknown as OutgoingWebhook;
  const input = {
    name: "Fleet",
    word: "fleet",
    picture: null,
    channelIds: ["general", "plans"],
    answers: true,
    people: [],
  };
  expect(changedIn(before, input)).toEqual({
    picture: null,
    channelIds: ["general", "plans"],
  });
  // An address and a secret are never known here, so they are always new.
  expect(
    changedIn(before, { address: "https://a.example", secret: "" }),
  ).toEqual({ address: "https://a.example", secret: "" });
});

it("says how a test went, with the reason or at least the answer", () => {
  const delivery = {
    id: "d1",
    at: "2026-12-26T10:00:00.000Z",
    result: "FAILED",
    status: 503,
    reason: null,
    tries: 1,
    channelId: null,
    messageId: null,
    authorName: null,
  } as const;
  expect(outgoingTestText(delivery, "hooks.example")).toContain("answered 503");
  expect(
    outgoingTestText({ ...delivery, reason: "It is paused." }, "hooks.example"),
  ).toBe("The test didn't arrive. It is paused.");
  expect(
    outgoingTestText({ ...delivery, result: "SENT" }, "hooks.example"),
  ).toBe("The test arrived at hooks.example.");
});

it("tells a test from a message, though both name a channel", () => {
  const channels = [{ id: "c1", name: "general" }];
  const place = (channelId: string, messageId: string | null) =>
    deliveryPlace({ channelId, messageId }, channels);
  expect(place("c1", null)).toBe("a test");
  expect(place("c1", "m1")).toBe("in #general");
  expect(place("c2", "m1")).toBe("in a channel that is gone");
});

it("asks t3code for an answer only where one can come back", () => {
  expect(t3Prompt(true)).toContain(
    "{{body.author.name}} asks from Power Chat: {{body.text}}",
  );
  expect(t3Prompt(true)).toContain("{{body.answerUrl}}");
  expect(t3Prompt(false)).not.toContain("answerUrl");
});
