import { beforeEach, expect, it, vi } from "vitest";

const connect = vi.hoisted(() => ({
  drives: undefined as Array<{ header: { id: string } }> | undefined,
  add: null as (() => Promise<void>) | null,
  added: [] as unknown[],
  opened: [] as unknown[],
  /** The documents that arrive. */
  documents: [] as string[],
  waited: [] as unknown[],
}));
class Refused extends Error {}
vi.mock("@powerhousedao/reactor-browser", () => ({
  getPHStore: () => ({ drives: connect.drives }),
  addRemoteDrive: (...args: unknown[]) => {
    connect.added.push(args);
    return connect.add?.() ?? Promise.resolve();
  },
  isDriveAuthError: (error: unknown) => error instanceof Refused,
  openTarget: (target: unknown) => connect.opened.push(target),
  getFullReactorClient: () => ({ read: "read" }),
  waitForDocumentReady: (...args: [unknown, string, unknown]) => {
    connect.waited.push(args);
    return connect.documents.includes(args[1])
      ? Promise.resolve()
      : Promise.reject(new Error("Timed out"));
  },
}));
const { bringSource, driveUrlOf, openSource } =
  await import("./open-source.js");

const URL_OF_IT = "https://sb.example/d/d1";
const NOTE = { driveId: "d1", documentId: "n1", kind: null };
beforeEach(() => {
  connect.drives = [];
  connect.add = null;
  connect.added = [];
  connect.documents = ["n1"];
  connect.waited = [];
});

it("knows where the Switchboard has a drive", () => {
  expect(driveUrlOf("https://sb.example/graphql", "d1")).toBe(URL_OF_IT);
});

it("opens a document of a drive", () => {
  openSource(NOTE);
  expect(connect.opened).toEqual([{ driveSlug: "d1", nodeSlug: "n1" }]);
});

it("adds nothing that is there, or may still be loading", async () => {
  const wait = vi.fn();
  connect.drives = [{ header: { id: "d1" } }];
  expect(await bringSource(NOTE, URL_OF_IT, "Team vault", wait)).toBeNull();
  connect.drives = undefined;
  expect(await bringSource(NOTE, URL_OF_IT, "Team vault", wait)).toBeNull();
  expect(connect.added).toEqual([]);
  expect(wait).not.toHaveBeenCalled();
});

it("adds a drive that is missing, and says so", async () => {
  const wait = vi.fn();
  expect(await bringSource(NOTE, URL_OF_IT, "Team vault", wait)).toBeNull();
  expect(wait).toHaveBeenCalledOnce();
  expect(connect.added).toEqual([
    [URL_OF_IT, "d1", { awaitInitialSync: true }],
  ]);
});

it("waits for the document, which comes after its drive", async () => {
  await bringSource(NOTE, URL_OF_IT, "Team vault", () => {});
  expect(connect.waited).toEqual([["read", "n1", { timeoutMs: 30_000 }]]);
  connect.documents = [];
  const late = await bringSource(NOTE, URL_OF_IT, "Team vault", () => {});
  expect(late?.problem).toContain("still on its way");
});

it("leaves one that never comes to Connect, in a drive that was there", async () => {
  connect.drives = [{ header: { id: "d1" } }];
  connect.documents = [];
  expect(await bringSource(NOTE, URL_OF_IT, "Team vault", () => {})).toBeNull();
  expect(connect.waited).toEqual([["read", "n1", { timeoutMs: 5_000 }]]);
});

it("leaves a refusal to Connect, and tells of anything else", async () => {
  const bring = () => bringSource(NOTE, URL_OF_IT, "Team vault", () => {});
  connect.add = () => Promise.reject(new Refused());
  expect(await bring()).toEqual({ problem: null });
  connect.add = () => Promise.reject(new Error("Socket hang up"));
  const problem = (await bring())?.problem;
  expect(problem).toContain("Team vault");
  expect(problem).not.toContain("Socket");
});
