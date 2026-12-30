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
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

let comesBack = () => {};
beforeEach(() => {
  ownProfile.mockReset();
  vi.stubGlobal("document", {
    hidden: false,
    addEventListener: (_: string, listener: () => void) =>
      (comesBack = listener),
    removeEventListener: () => undefined,
  });
});
afterEach(() => void vi.unstubAllGlobals());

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
  const own = open();
  expect(own()).toBeUndefined();
  await settle();
  expect(own()).toEqual({ known: false, name: null });
  ownProfile.mockResolvedValueOnce(ann);
  comesBack();
  await settle();
  expect(own()).toBe(ann);
  ownProfile.mockRejectedValueOnce(unreachable);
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
