/** What people read when the chat says no. */
import { afterEach, expect, it, vi } from "vitest";
import { ChatApi } from "./api.js";
import { plainError } from "./plain-error.js";

vi.mock("@powerhousedao/reactor-browser", () => ({
  ambientRenownTokenProvider: () => Promise.resolve("token"),
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const read = async (answer: Response) => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("fetch", () => Promise.resolve(answer));
  const error: unknown = await new ChatApi("https://sb.example/graphql")
    .call("{ any }")
    .catch((e: unknown) => e);
  return plainError(error, "save your change");
};
const refused = (message: string, code: string) =>
  read(Response.json({ errors: [{ message, extensions: { code } }] }));

it("says who may do it", async () => {
  const no = "Forbidden: insufficient permissions";
  expect(await refused(`${no} to post in this channel`, "FORBIDDEN")).toBe(
    "You don't have permission to post in this channel.",
  );
  expect(
    await refused(`${no} without the MANAGE_ROLES permission`, "FORBIDDEN"),
  ).toBe("You need the Manage roles permission to do this.");
});

it("asks to sign in where the chat doesn't know who it is", async () => {
  expect(await refused("Authentication required", "UNAUTHENTICATED")).toBe(
    "We couldn't save your change. Please sign in again.",
  );
});

it("says what was deleted meanwhile, and not its id", async () => {
  expect(await refused("No channel has id 3f.", "MISSING_CHANNEL")).toBe(
    "This channel isn't there any more.",
  );
});

it("keeps the chat's own words, and no number of an answer", async () => {
  const words = "“Anna” is already taken in this server by Ben.";
  expect(await refused(words, "NAME_TAKEN")).toBe(words);
  expect(await read(new Response("Bad gateway", { status: 502 }))).toBe(
    "We couldn't save your change. Please try again in a moment.",
  );
});
