import { beforeEach, expect, it, vi } from "vitest";

const connect = vi.hoisted(() => ({
  drives: undefined as
    | Array<{ header: { id: string; slug?: string }; state?: object }>
    | undefined,
  packages: [] as Array<{ editors: Array<{ documentTypes: string[] }> }>,
  /** What is in a document, and the folder that it lies in. */
  record: null as { kind: string; state: object; folder?: string } | null,
  add: null as (() => Promise<void>) | null,
  added: [] as unknown[],
  opened: [] as unknown[],
  /** The documents that arrive. */
  documents: [] as string[],
  waited: [] as unknown[],
  listed: [] as string[],
}));
class Refused extends Error {}
vi.mock("@powerhousedao/reactor-browser", async (real) => ({
  ...(await real<object>()),
  getPHStore: () => ({
    drives: connect.drives,
    vetraPackageManager: { packages: connect.packages },
    reactorClient: {
      get: () =>
        connect.record
          ? Promise.resolve({
              header: { documentType: connect.record.kind },
              state: { global: connect.record.state },
            })
          : Promise.reject(new Error("Not found")),
    },
  }),
  getDriveNode: () =>
    Promise.resolve(
      connect.record && { parentFolder: connect.record.folder ?? null },
    ),
  resolveUrlPathname: (path: string) => path,
  getTargetHref: ({ driveSlug }: { driveSlug: string }) => `/d/${driveSlug}`,
  addRemoteDrive: (...args: unknown[]) => {
    connect.added.push(args);
    return connect.add?.() ?? Promise.resolve();
  },
  untilDriveListed: (_store: unknown, driveId: string) => {
    connect.listed.push(driveId);
    return Promise.resolve();
  },
  isDriveAuthError: (error: unknown) => error instanceof Refused,
  openTarget: (...to: unknown[]) => connect.opened.push(to),
  getFullReactorClient: () => ({ read: "read" }),
  waitForDocumentReady: (...args: [unknown, string, unknown]) => {
    connect.waited.push(args);
    return connect.documents.includes(args[1])
      ? Promise.resolve()
      : Promise.reject(new Error("Timed out"));
  },
}));
const { bringSource, driveUrlOf, openPlace, placeFound, sourceAt } =
  await import("./open-source.js");

const URL_OF_IT = "https://sb.example/d/d1";
const NOTE = { driveId: "d1", documentId: "n1", kind: null };
beforeEach(() => {
  connect.drives = [];
  connect.add = null;
  connect.added = [];
  connect.documents = ["n1"];
  connect.waited = [];
  connect.listed = [];
  connect.opened = [];
  connect.packages = [];
  connect.record = null;
});

it("knows where the Switchboard has a drive", () => {
  expect(driveUrlOf("https://sb.example/graphql", "d1")).toBe(URL_OF_IT);
});

/** Clicks on a document of a drive, and says where that leads. */
async function opened(kind: string | null, documentId = "n1") {
  connect.opened = [];
  const push = (to: string) => connect.opened.push(to);
  const source = { driveId: "d1", documentId, kind };
  openPlace("d1", await placeFound(source), { push });
  return connect.opened[0];
}
const AS_NODE = [{ driveSlug: "d1", nodeSlug: "n1" }, undefined];
const APP = [{ driveSlug: "d1", nodeSlug: undefined }, undefined];

it("opens a document in its editor", async () => {
  connect.packages = [{ editors: [{ documentTypes: ["bai/moc"] }] }];
  expect(await opened("bai/moc")).toEqual(AS_NODE);
});

it("opens the app of a document that has no editor and no known place", async () => {
  connect.packages = [{ editors: [{ documentTypes: ["bai/moc"] }] }];
  expect(await opened("somebody/thing")).toEqual(APP);
  // While no package is there, nobody can say that there is none.
  connect.packages = [];
  expect(await opened("somebody/thing")).toEqual(AS_NODE);
});

it("opens calls and sources of Grants on their screens", async () => {
  connect.packages = [{ editors: [] }];
  expect(await opened("grant-management/call")).toEqual([
    { driveSlug: "d1", nodeSlug: undefined },
    { search: { gm: "call", gmCall: "n1" } },
  ]);
  expect(await opened("grant-management/source")).toEqual([
    { driveSlug: "d1", nodeSlug: undefined },
    { search: { gm: "settings", gmSection: "sources" } },
  ]);
  for (const [kind, search] of [
    ["application", { gm: "application", gmApp: "n1" }],
    ["company", { gm: "company", gmCompany: "n1" }],
  ])
    expect(await opened(`grant-management/${kind as string}`)).toMatchObject([
      {},
      { search },
    ]);
});

it("looks up what kind a document is where the link doesn't say it", async () => {
  connect.record = { kind: "grant-management/call", state: {} };
  expect(await opened(null)).toMatchObject([
    {},
    { search: { gm: "call", gmCall: "n1" } },
  ]);
  // Connect says that there is no such document.
  connect.record = null;
  expect(await opened(null)).toEqual(AS_NODE);
});

it("opens Atelier's documents where it shows them", async () => {
  connect.packages = [{ editors: [] }];
  const project = { state: { projectId: "p1" } };
  const at = (kind: string, record: object = project) => {
    connect.record = { kind, state: {}, ...record };
    return opened(kind);
  };
  expect(await at("atelier/project")).toEqual(AS_NODE);
  expect(await at("atelier/tender")).toEqual(AS_NODE);
  const onProject = [{ driveSlug: "d1", nodeSlug: "p1" }, undefined];
  expect(await at("atelier/ifc-model")).toEqual(onProject);
  expect(await at("atelier/fee")).toEqual(onProject);
  expect(await at("atelier/file", { folder: "f1" })).toBe(
    "/d/d1#files?folder=f1&file=n1",
  );
  expect(await at("atelier/file")).toBe("/d/d1#files?file=n1");
  for (const [kind, page] of [
    ["bcf-board", "topics"],
    ["construction-schedule", "schedule"],
    ["construction-register", "construction"],
    ["cost-schedule", "costs"],
    ["release-register", "release"],
  ])
    expect(await at(`atelier/${kind}`)).toBe(`/d/d1#${page}?project=p1`);
  expect(await at("atelier/site-note")).toBe(
    "/d/d1#site-notes?project=p1&note=n1",
  );
  expect(await at("atelier/bcf-board", {})).toBe("/d/d1#projects");
  expect(await at("atelier/contact")).toBe("/d/d1#contacts");
  expect(await at("atelier/timesheet")).toBe("/d/d1#time");
  expect(await at("atelier/office-finances")).toBe("/d/d1#finance");
  expect(await at("atelier/office")).toEqual(APP);
});

it("opens Issueyard's documents on their pages", async () => {
  connect.packages = [{ editors: [] }];
  connect.drives = [{ header: { id: "d1", slug: "web team" } }];
  const at = (kind: string, state: object = {}) => {
    connect.record = { kind, state };
    return opened(kind);
  };
  expect(await at("issueyard/issue")).toBe("/d/d1#/web%20team/issue/n1");
  expect(await at("issueyard/initiative")).toBe(
    "/d/d1#/web%20team/initiatives/n1",
  );
  expect(await at("issueyard/project", { key: "WEB" })).toBe(
    "/d/d1#/web%20team/WEB",
  );
  expect(await at("issueyard/plan", { issueId: "i1", number: 2 })).toBe(
    "/d/d1#/web%20team/issue/i1/plans/2",
  );
  expect(await at("issueyard/plan", { issueId: "i1", number: null })).toBe(
    "/d/d1#/web%20team/issue/i1",
  );
  expect(await at("issueyard/workspace")).toEqual(APP);
  // It can't be read here.
  connect.record = null;
  expect(await opened("issueyard/project")).toEqual(APP);
});

it("knows an address of a document or a page in a drive that is here", async () => {
  const id = "9zw9VlmawCHoe0teJh5dZjeDjBdMEH0MZ-Uk_X2bA0k";
  const at = (url: string) => sourceAt(url, "https://connect.example");
  const url = `https://connect.example/d/grants/${id}`;
  expect(at(url)).toBeNull();
  connect.drives = [{ header: { id: "d1", slug: "grants" } }];
  expect(at(url)).toEqual({ driveId: "d1", documentId: id, kind: null });
  for (const other of [
    `https://elsewhere.example/d/grants/${id}`,
    "https://connect.example/d/unknown#/unknown/issue/A-1",
    "https://connect.example/d/grants?driveUrl=https%3A%2F%2Fsb.example%2Fd%2Fgrants",
    "https://connect.example/settings",
    "grants",
  ])
    expect(at(other)).toBeNull();
  // A page that the app names itself, with a document in front of it or not.
  const page = { driveId: "d1", documentId: "d1", kind: null };
  for (const [more, where] of [
    ["#/grants/issue/IY-8", { hash: "#/grants/issue/IY-8" }],
    ["?gm=call&gmCall=c1", { search: { gm: "call", gmCall: "c1" } }],
    ["", {}],
  ] as const) {
    const source = at(`https://connect.example/d/grants${more}`);
    expect(source).toEqual({ ...page, at: `/${more}` });
    expect(await placeFound(source!)).toEqual(where);
  }
  const inNote = at(`${url}#leads`);
  expect(inNote).toMatchObject({ driveId: "d1", documentId: id });
  expect(await placeFound(inNote!)).toEqual({ nodeSlug: id, hash: "#leads" });
});

it("knows a drive by a name that an address has to encode", () => {
  const at = (url: string) => sourceAt(url, "https://connect.example");
  connect.drives = [
    { header: { id: "d1", slug: "web team" } },
    { header: { id: "d2", slug: "büro" } },
    { header: { id: "d3", slug: "100%" } },
  ];
  for (const [slug, driveId] of [
    ["web%20team", "d1"],
    ["web team", "d1"],
    ["b%C3%BCro", "d2"],
    ["büro", "d2"],
    ["100%25", "d3"],
    // No code of a letter, but what somebody wrote.
    ["100%", "d3"],
  ])
    expect(at(`https://connect.example/d/${slug}#x`), slug).toMatchObject({
      driveId,
    });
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

it("opens a page that the app names, and waits for no document", async () => {
  const page = (at: string) => ({
    ...{ driveId: "d1", documentId: "", kind: null },
    at,
  });
  expect(await placeFound(page("?meet=room-1&on=2"))).toEqual({
    search: { meet: "room-1", on: "2" },
  });
  expect(await placeFound(page("#/meeting/1"))).toEqual({
    hash: "#/meeting/1",
  });
  const bring = () =>
    bringSource(page("?meet=room-1"), URL_OF_IT, "Calendar", () => {});
  expect(await bring()).toBeNull();
  connect.drives = [{ header: { id: "d1" } }];
  expect(await bring()).toBeNull();
  expect(connect.added).toHaveLength(1);
  expect(connect.waited).toEqual([]);
});

it("waits for the document that a page is in, and for no folder", async () => {
  const bring = (documentId: string) =>
    bringSource(
      { driveId: "d1", documentId, kind: null, at: `/${documentId}#leads` },
      ...([URL_OF_IT, "Team vault", () => {}] as const),
    );
  const nodes = [
    { id: "n1", documentType: "bai/moc" },
    { id: "f1", kind: "folder" },
  ];
  connect.drives = [{ header: { id: "d1" }, state: { global: { nodes } } }];
  await bring("n1");
  expect(connect.waited).toEqual([["read", "n1", { timeoutMs: 5_000 }]]);
  connect.waited = [];
  await bring("f1");
  await bring("d1");
  expect(connect.waited).toEqual([]);
});

it("waits for the document, which comes after its drive", async () => {
  await bringSource(NOTE, URL_OF_IT, "Team vault", () => {});
  expect(connect.waited).toEqual([["read", "n1", { timeoutMs: 30_000 }]]);
  // Before that, Connect would drop what is after a "#".
  expect(connect.listed).toEqual(["d1"]);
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
