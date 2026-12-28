/**
 * Where an app shows one of its documents. Connect opens a document at
 * `/d/<drive>/<document>` in an editor for its type, and many apps have none:
 * they show their documents on screens of their own, which the rest of the
 * drive's address names. The apps don't tell others about those, so it is
 * written down here and has to follow them:
 * `grant-management/editors/grant-management/lib/routes.ts`,
 * `atelier/editors/atelier-office/kit/places.ts` and
 * `issueyard/editors/workspace-app/router.tsx`.
 *
 * What isn't here is opened in its editor, or without one its app is opened.
 */

/** A page of a drive; with nothing in it, how its app begins. */
export type Place = {
  /** A document that Connect opens, or that the app shows at its address. */
  nodeSlug?: string;
  search?: Record<string, string>;
  hash?: string;
};

/** What only the drive and the document say. */
export type Facts = {
  kind: string | null;
  /** The folder it lies in. */
  folder: string | null;
  state: Record<string, unknown>;
};

export type Asked = {
  documentId: string;
  /** What the drive is called in addresses. */
  driveSlug: string;
  /** Null while nobody has looked. */
  facts: Facts | null;
};

const START: Place = {};

/** One that says null has to know more. */
type Finder = (asked: Asked) => Place | null;

const text = (value: unknown): string | null =>
  typeof value === "string" && value !== "" ? value : null;

const hashed = (path: string, values: Record<string, string> = {}): Place => {
  const query = new URLSearchParams(values).toString();
  return { hash: query ? `#${path}?${query}` : `#${path}` };
};

const asNode: Finder = ({ documentId }) => ({ nodeSlug: documentId });

/** A page of Atelier for the project that a document belongs to. */
const ofProject =
  (page: (projectId: string, documentId: string) => Place): Finder =>
  ({ facts, documentId }) => {
    if (!facts) return null;
    const project = text(facts.state.projectId);
    return project ? page(project, documentId) : hashed("projects");
  };
const projectPage = (path: string) =>
  ofProject((project) => hashed(path, { project }));

/** A page of Issueyard, whose addresses begin with its drive. */
const inYard = (driveSlug: string, ...path: string[]): Place => ({
  hash: `#/${[driveSlug, ...path].map(encodeURIComponent).join("/")}`,
});

const PLACES: Record<string, Finder> = {
  "grant-management/call": ({ documentId }) => ({
    search: { gm: "call", gmCall: documentId },
  }),
  "grant-management/source": () => ({
    search: { gm: "settings", gmSection: "sources" },
  }),
  "grant-management/application": ({ documentId }) => ({
    search: { gm: "application", gmApp: documentId },
  }),
  "grant-management/company": ({ documentId }) => ({
    search: { gm: "company", gmCompany: documentId },
  }),

  // Atelier shows these two itself, where Connect opens a document.
  "atelier/project": asNode,
  "atelier/tender": asNode,
  "atelier/file": ({ documentId, facts }) =>
    facts &&
    hashed("files", {
      ...(facts.folder ? { folder: facts.folder } : {}),
      file: documentId,
    }),
  "atelier/ifc-model": ofProject((project) => ({ nodeSlug: project })),
  "atelier/fee": ofProject((project) => ({ nodeSlug: project })),
  "atelier/bcf-board": projectPage("topics"),
  "atelier/construction-schedule": projectPage("schedule"),
  "atelier/construction-register": projectPage("construction"),
  "atelier/cost-schedule": projectPage("costs"),
  "atelier/release-register": projectPage("release"),
  "atelier/site-note": ofProject((project, note) =>
    hashed("site-notes", { project, note }),
  ),
  "atelier/contact": () => hashed("contacts"),
  "atelier/timesheet": () => hashed("time"),
  "atelier/office-finances": () => hashed("finance"),
  "atelier/office": () => START,

  "issueyard/workspace": () => START,
  // Both pages take an id as well as a key.
  "issueyard/issue": ({ driveSlug, documentId }) =>
    inYard(driveSlug, "issue", documentId),
  "issueyard/initiative": ({ driveSlug, documentId }) =>
    inYard(driveSlug, "initiatives", documentId),
  "issueyard/project": ({ driveSlug, facts }) => {
    if (!facts) return null;
    const key = text(facts.state.key);
    return key ? inYard(driveSlug, key) : START;
  },
  "issueyard/plan": ({ driveSlug, facts }) => {
    if (!facts) return null;
    const issue = text(facts.state.issueId);
    if (!issue) return START;
    const { number } = facts.state;
    return typeof number === "number"
      ? inYard(driveSlug, "issue", issue, "plans", String(number))
      : inYard(driveSlug, "issue", issue);
  },
};

/** A page that the app itself names, `?…` or `#…`, behind a `/node` if any. */
export function placeAt(at: string): Place {
  const { pathname, searchParams, hash } = new URL(at, "http://here");
  const search = Object.fromEntries(searchParams);
  const nodeSlug = pathname.slice(1);
  return {
    ...(nodeSlug ? { nodeSlug } : {}),
    ...(Object.keys(search).length > 0 ? { search } : {}),
    ...(hash ? { hash } : {}),
  };
}

/** Where a document is shown; null if that takes a look at the document. */
export function placeOf(
  kind: string | null,
  asked: Asked,
  hasEditor: (kind: string) => boolean,
): Place | null {
  const type = kind ?? asked.facts?.kind ?? null;
  // One that can't be found: Connect says so.
  if (type === null) return asked.facts ? asNode(asked) : null;
  if (Object.hasOwn(PLACES, type)) return PLACES[type](asked);
  return hasEditor(type) ? asNode(asked) : START;
}

/**
 * The address of a place, from that of its drive or node. Connect adds a
 * drive that it doesn't have by its `driveUrl`.
 */
export function addressOf(
  href: string,
  { search, hash = "" }: Place,
  driveUrl?: string,
): string {
  const added = new URLSearchParams({
    ...search,
    ...(driveUrl ? { driveUrl } : {}),
  }).toString();
  if (!added) return `${href}${hash}`;
  return `${href}${href.includes("?") ? "&" : "?"}${added}${hash}`;
}
