import { beforeEach, expect, it, vi } from "vitest";

const connect = vi.hoisted(() => ({
  drives: undefined as Array<{ header: { id: string } }> | undefined,
  add: null as (() => Promise<void>) | null,
  added: [] as unknown[],
  opened: [] as unknown[],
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
}));
const { bringDrive, driveUrlOf, openSource } = await import("./open-source.js");

const URL_OF_IT = "https://sb.example/d/d1";
beforeEach(() => {
  connect.drives = [];
  connect.add = null;
  connect.added = [];
});

it("knows where the Switchboard has a drive", () => {
  expect(driveUrlOf("https://sb.example/graphql", "d1")).toBe(URL_OF_IT);
});

it("opens a document of a drive", () => {
  openSource({ driveId: "d1", documentId: "n1", kind: null });
  expect(connect.opened).toEqual([{ driveSlug: "d1", nodeSlug: "n1" }]);
});

it("adds nothing that is there, or may still be loading", async () => {
  const wait = vi.fn();
  connect.drives = [{ header: { id: "d1" } }];
  expect(await bringDrive("d1", URL_OF_IT, "Team vault", wait)).toBeNull();
  connect.drives = undefined;
  expect(await bringDrive("d1", URL_OF_IT, "Team vault", wait)).toBeNull();
  expect(connect.added).toEqual([]);
  expect(wait).not.toHaveBeenCalled();
});

it("adds a drive that is missing, and says so", async () => {
  const wait = vi.fn();
  expect(await bringDrive("d1", URL_OF_IT, "Team vault", wait)).toBeNull();
  expect(wait).toHaveBeenCalledOnce();
  expect(connect.added).toEqual([
    [URL_OF_IT, "d1", { awaitInitialSync: true }],
  ]);
});

it("leaves a refusal to Connect, and tells of anything else", async () => {
  const bring = () => bringDrive("d1", URL_OF_IT, "Team vault", () => {});
  connect.add = () => Promise.reject(new Refused());
  expect(await bring()).toEqual({ problem: null });
  connect.add = () => Promise.reject(new Error("Socket hang up"));
  const problem = (await bring())?.problem;
  expect(problem).toContain("Team vault");
  expect(problem).not.toContain("Socket");
});
