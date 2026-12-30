/** What a profile card calls someone, without a browser. */
import { expect, it, vi } from "vitest";
import { draw, nameOf } from "../lib/test-draw.js";

vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("../lib/test-draw.js")).hooks,
}));
vi.mock("../lib/back.js", () => ({
  useBack: () => undefined,
  useBackInHand: () => undefined,
}));
vi.mock("../lib/narrow.js", () => ({ useNarrow: () => true }));
const renown = vi.hoisted(() => ({ details: {} }));
vi.mock("../lib/profiles.js", async (real) => ({
  ...(await real<object>()),
  useBot: () => undefined,
  useNames: () => (_id: string, name: string) => name,
  useDetails: () => ({ details: renown.details, away: false }),
  useRenownPage: () => null,
}));
vi.stubGlobal("document", new EventTarget());

const { ProfileCard } = await import("./ProfileCard.js");

const namesUnder = (name: string, displayName: string, username: string) => {
  renown.details = {
    ...{ displayName, username, handle: null, bio: null, since: null },
    ...{ links: [], organizations: [] },
  };
  const person = { id: `0x${"1".repeat(40)}`, name };
  const card = draw(
    ProfileCard,
    {
      ...{ profile: { person, anchor: {}, side: "right" }, presence: [] },
      ...{ state: { members: [], roles: [], channels: [] }, me: { id: "me" } },
      ...{ checksIdentity: true, canWrite: true, onMessage: null },
      ...{ onCall: null, onAsk: null, onCallService: null, quiet: null },
      ...{ onEdit: () => undefined, onClose: () => undefined },
    },
    () => ({ focus: () => undefined }),
  );
  const names = card.find((each) => nameOf(each) === "Names")!;
  return draw(names.type, names.props)
    .now()
    .filter(({ type }) => type === "span")
    .map(({ props }) => props.children);
};

it("gives each other name of someone once", () => {
  expect(namesUnder("Ann (2)", "Ann", "Ann")).toEqual(["Ann"]);
  expect(namesUnder("Ann (2)", "Ann", "ann.eth")).toEqual(["Ann", "ann.eth"]);
  expect(namesUnder("Ann", "Ann", "ann.eth")).toEqual(["ann.eth"]);
});
