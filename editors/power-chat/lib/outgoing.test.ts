import { expect, it } from "vitest";
import type { OutgoingWebhook } from "./services-api.js";
import {
  addressProblem,
  changedIn,
  hostIn,
  deliveryPlace,
  outgoingTestText,
  t3Prompt,
  whoText,
} from "./outgoing.js";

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

it("sends only what was changed", () => {
  const before = {
    id: "o1",
    name: "Fleet",
    word: "fleet",
    who: "EVERYONE",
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
  // One that answers was reached: "didn't arrive" would send people looking
  // for a wrong address.
  const refused = outgoingTestText(
    { ...delivery, status: 400, reason: "The service answered 400." },
    "hooks.example",
  );
  expect(refused).toContain("reached hooks.example");
  expect(refused).toContain("400");
  expect(refused).not.toContain("didn't arrive");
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
