import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { freshDetails, knownDetails, readDetails } from "./details.js";

const ANN = `0x${"a".repeat(40)}`;
const RENOWN = "https://renown.example";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Answers for one person as Renown does; `null` is a 404, no answer is away. */
function renown(answer: (path: string) => unknown) {
  const asked = vi.fn((url: string, _init?: RequestInit) => {
    const said = answer(new URL(url).pathname);
    if (said === undefined) return Promise.reject(new TypeError("offline"));
    return Promise.resolve(
      said === null ? new Response("", { status: 404 }) : Response.json(said),
    );
  });
  vi.stubGlobal("fetch", asked);
  return asked;
}
const withProfile = (profile: unknown) =>
  renown((path) =>
    path === "/api/switchboard"
      ? { endpoint: "https://sb.example/graphql" }
      : { data: { renownUsers: profile ? [profile] : [] } },
  );

it("reads what someone says about themselves", async () => {
  withProfile({
    displayName: "Ann Lee",
    handle: "ann",
    username: "ann.eth",
    bio: "  Builds things.\nLives by the sea. ",
    links: [
      { label: "Site", url: "https://www.ann.example/" },
      { label: "", url: "https://code.example/ann?tab=all" },
    ],
    memberOf: [{ name: "Powerhouse", role: "OWNER" }],
    createdAt: "2026-05-05T11:28:01.534Z",
  });
  expect(await readDetails(ANN, RENOWN)).toEqual({
    displayName: "Ann Lee",
    handle: "ann",
    username: "ann.eth",
    bio: "Builds things.\nLives by the sea.",
    links: [
      { label: "Site", url: "https://www.ann.example/", shown: "ann.example" },
      {
        label: "code.example",
        url: "https://code.example/ann?tab=all",
        shown: "code.example/ann",
      },
    ],
    organizations: [{ name: "Powerhouse", role: "OWNER" }],
    since: "2026-05-05T11:28:01.534Z",
  });
});

it("takes nothing from a profile that isn't what it should be", async () => {
  withProfile({
    displayName: 7,
    username: "0x83e0...2f33",
    bio: " ",
    links: [
      { label: "Click me", url: "javascript:alert(1)" },
      { label: "Also", url: "data:text/html,hi" },
      { label: "No address", url: "not an address" },
      // What it is called says nothing about where it leads.
      { label: "bank.example", url: "https://xn--bnk-elsewhere.example/a" },
      null,
    ],
    memberOf: [{ role: "OWNER" }, "Powerhouse", null],
    createdAt: "soon",
  });
  expect(await readDetails(ANN, RENOWN)).toEqual({
    displayName: null,
    handle: null,
    username: null,
    bio: null,
    links: [
      {
        label: "bank.example",
        url: "https://xn--bnk-elsewhere.example/a",
        shown: "xn--bnk-elsewhere.example/a",
      },
    ],
    organizations: [],
    since: null,
  });
});

it("knows less by the call that Connect makes, for a Renown without the other", async () => {
  renown((path) =>
    path === "/api/profile"
      ? { profile: { username: "ann.eth", createdAt: "2026-05-05T11:28:01Z" } }
      : null,
  );
  expect(await readDetails(ANN, RENOWN)).toMatchObject({
    username: "ann.eth",
    bio: null,
    links: [],
    since: "2026-05-05T11:28:01Z",
  });
});

it("tells someone without a profile from a Renown that is away", async () => {
  withProfile(null);
  expect(await readDetails(ANN, RENOWN)).toBeNull();
  renown(() => undefined);
  await expect(readDetails(ANN, RENOWN)).rejects.toThrow();
});

it("shows what it knows at once, and asks again after a minute", async () => {
  const asked = withProfile({ handle: "ann" });
  expect(knownDetails(ANN, RENOWN)).toBeUndefined();
  await freshDetails(ANN, RENOWN);
  expect(knownDetails(ANN, RENOWN)?.handle).toBe("ann");
  asked.mockClear();
  await freshDetails(ANN, RENOWN);
  expect(asked).not.toHaveBeenCalled();

  vi.advanceTimersByTime(61_000);
  withProfile({ handle: "ann-lee" });
  expect((await freshDetails(ANN, RENOWN))?.handle).toBe("ann-lee");
  // Away later: what was known still shows.
  vi.advanceTimersByTime(61_000);
  renown(() => undefined);
  await expect(freshDetails(ANN, RENOWN)).rejects.toThrow();
  expect(knownDetails(ANN, RENOWN)?.handle).toBe("ann-lee");
});
