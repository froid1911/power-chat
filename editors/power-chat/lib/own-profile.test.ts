/** What the app knows of oneself at Renown, also where asking fails. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { type ChatApi, ChatApiError, type OwnProfile } from "./api.js";
import { draw } from "./test-draw.js";

vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("./test-draw.js")).hooks,
}));
const { useOwnProfile } = await import("./profiles.js");

const ann: OwnProfile = { known: true, name: "Ann" };
const unreachable = new ChatApiError("Can't be reached", "UNREACHABLE");
const ownProfile = vi.fn<() => Promise<OwnProfile | null>>();
const api = { ownProfile } as unknown as ChatApi;
const settle = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

let turns = () => {};
const page = { hidden: false };
const comesBack = () => {
  page.hidden = false;
  turns();
};
beforeEach(() => {
  vi.useFakeTimers();
  ownProfile.mockReset();
  page.hidden = false;
  vi.stubGlobal("document", {
    get hidden() {
      return page.hidden;
    },
    addEventListener: (_: string, listener: () => void) => (turns = listener),
    removeEventListener: () => undefined,
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** What the hook says now, each time it is asked. */
const open = () => {
  let own: OwnProfile | null | undefined;
  const { now } = draw(() => {
    own = useOwnProfile(api, "0xann");
    return null;
  }, {});
  return () => {
    now();
    return own;
  };
};

it("doesn't take a lost connection for an answer", async () => {
  ownProfile.mockRejectedValueOnce(unreachable);
  ownProfile.mockResolvedValueOnce(ann);
  const own = open();
  await settle();
  expect(own()).toBeUndefined();
  await settle(1_000);
  expect(own()).toBe(ann);
  ownProfile.mockRejectedValueOnce(unreachable);
  ownProfile.mockResolvedValueOnce({ known: false, name: null });
  comesBack();
  await settle(1_000);
  expect(ownProfile).toHaveBeenCalledTimes(4);
  expect(own()).toBe(ann);
});

it("lets someone new choose a name where no answer comes, until one does", async () => {
  ownProfile.mockRejectedValue(unreachable);
  const own = open();
  await settle(5_000);
  expect(own()).toBeNull();
  // Whoever is choosing isn't taken in under their address.
  ownProfile.mockResolvedValue({ known: false, name: null });
  await settle(15_000);
  expect(own()).toBeNull();
  ownProfile.mockRejectedValue(unreachable);
  comesBack();
  await settle();
  ownProfile.mockResolvedValue(ann);
  await settle(1_000);
  expect(own()).toBe(ann);
});

it("doesn't ask on in a hidden tab", async () => {
  ownProfile.mockRejectedValue(unreachable);
  const own = open();
  await settle();
  page.hidden = true;
  turns();
  await settle(60_000);
  expect(ownProfile).toHaveBeenCalledTimes(1);
  ownProfile.mockResolvedValue(ann);
  comesBack();
  await settle();
  expect(own()).toBe(ann);
});

it("knows that a server without Renown has no say", async () => {
  ownProfile.mockRejectedValueOnce(
    new ChatApiError(
      'Cannot query field "powerChatOwnProfile" on type "Query".',
      "GRAPHQL_VALIDATION_FAILED",
    ),
  );
  const older = open();
  await settle();
  expect(older()).toBeNull();
  ownProfile.mockResolvedValueOnce(null);
  const unchecked = open();
  await settle();
  expect(unchecked()).toBeNull();
});
