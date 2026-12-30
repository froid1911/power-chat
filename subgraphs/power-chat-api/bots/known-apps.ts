/**
 * What Power Chat knows of other apps: how they call their documents, and
 * what of them they keep from AI. Newer apps say it themselves (`clean` in
 * assistants.ts), on top of this. Older ones say so only in their own chats, in
 * the browser (`power-bd/…/kit/chat/redact.ts`; `grant-management/…/kit/chat/
 * redact.ts` and `private-data.ts`), so it is written down here once more and
 * has to follow them. What isn't known starts closed.
 */

import type { AppKind } from "./kinds.js";

type KnownType = {
  /** What a list of them is called, and one of them. */
  name: string;
  one: string;
  /** A plain sentence for whoever ticks it. */
  note?: string;
  /** Fields that nobody gets through a bot, nor a word that is in them. */
  keptOut?: readonly string[];
};

const CONFIDENTIAL = "Confidential items always stay out.";

const KNOWN: Record<string, KnownType> = {
  "powerbd/lead": { name: "Leads", one: "Lead", note: CONFIDENTIAL },
  "powerbd/opportunity": {
    name: "Opportunities",
    one: "Opportunity",
    note: CONFIDENTIAL,
  },
  "powerbd/contact": { name: "Contacts", one: "Contact" },
  "powerbd/proposal": { name: "Proposals", one: "Proposal" },
  "powerbd/decision": { name: "Decisions", one: "Decision" },
  "powerbd/playbook": { name: "Playbooks", one: "Playbook" },
  "powerbd/investor-list": { name: "Investor lists", one: "Investor list" },
  "powerbd/market": { name: "Markets", one: "Market" },
  "grant-management/call": {
    name: "Calls",
    one: "Call",
    note: "How well a company fits always stays out.",
    // Rests on facts about companies, some of them from private files.
    keptOut: ["fits"],
  },
  "grant-management/source": { name: "Sources", one: "Source" },
  "issueyard/workspace": {
    name: "Workspace and members",
    one: "Workspace",
  },
  "issueyard/project": { name: "Projects", one: "Project" },
  "issueyard/issue": { name: "Issues", one: "Issue" },
  "issueyard/plan": { name: "Plans", one: "Plan" },
  "issueyard/initiative": { name: "Initiatives", one: "Initiative" },
};

/** What a bot can read of a vault, as people call it. */
const IN_VAULTS: Record<string, { name: string; one: string }> = {
  "bai/knowledge-note": { name: "Notes", one: "Note" },
  "bai/moc": { name: "Maps", one: "Map" },
  "bai/source": { name: "Sources", one: "Source" },
  "bai/research-claim": { name: "Claims", one: "Claim" },
  "bai/tension": { name: "Contradictions", one: "Contradiction" },
  "bai/observation": { name: "Observations", one: "Observation" },
  "bai/wbs": { name: "Work plans", one: "Work plan" },
  "powerhouse/scopeofwork": { name: "Scopes of work", one: "Scope of work" },
};

/** Only their names: what of them is private, their apps say themselves. */
const ONLY_NAMED: Record<string, { name: string; one: string }> = {
  "powerhouse/timesheet": { name: "Timesheets", one: "Timesheet" },
  "powerhouse/timetracking-workspace": {
    name: "Team, projects and clients",
    one: "Team, projects and clients",
  },
  "powerhouse/invoice": { name: "Invoices", one: "Invoice" },
  "atelier/project": { name: "Projects", one: "Project" },
  "atelier/file": { name: "Files", one: "File" },
  "atelier/ifc-model": { name: "Building models", one: "Building model" },
  "atelier/bcf-board": { name: "Topics", one: "Topics" },
  "atelier/site-note": { name: "Voice notes", one: "Voice note" },
  "atelier/contact": { name: "Contacts", one: "Contact" },
  "atelier/timesheet": { name: "Time sheets", one: "Time sheet" },
  "atelier/fee": { name: "Fees", one: "Fee" },
  "atelier/office-finances": {
    name: "The office's finances",
    one: "The office's finances",
  },
};

/** Never open to a bot, ticked or not. */
const CLOSED = [
  // The chat itself: bots read it by their list of channels.
  /^powerchat\//,
  // Shares and their secrets, addresses, how it is set up.
  /^powerbd\/settings$/,
  // What is private there depends on other records, which only the app sees through.
  /^grant-management\/(?!(?:call|source)$)/,
  /^powerhouse\/(?:document-drive|reactor-drive)$/,
  // Everybody's invoices in one, and somebody's own space.
  /^billing\//,
  // Everybody's mail address, and what was said in a room: its app tells what
  // a bot may know of a meeting, and there is nothing to tick.
  /^calendar\//,
  // Accounts, tokens, folders of somebody's computer, and who is in a group.
  /^atelier\/(?:bank-account|invoice|folder-sync)$/,
  /^speckle\//,
  // Somebody's own, of which Issueyard tells a bot nothing.
  /^issueyard\/(?:view|dashboard|account)$/,
  /^powerhouse\/reactor-group$/,
];

/**
 * Bank details, tax numbers, salaries, private addresses, keys of agents: only
 * open while an app is here that takes them out.
 */
const FULL_OF_SECRETS = [
  /^powerhouse\/invoice$/,
  /^atelier\//,
  /^issueyard\//,
  // Everybody's hours, and what an hour of theirs costs.
  /^powerhouse\/(?:timesheet|timetracking-workspace)$/,
];

const APPS: Record<string, string> = {
  "knowledge-vault": "Knowledge vault",
  "power-bd": "Power BD",
  "grant-management": "Grants",
};
/** For a drive that doesn't say which app opens it. */
const BY_TYPE: ReadonlyArray<[RegExp, string]> = [
  [/^powerbd\//, "Power BD"],
  [/^grant-management\//, "Grants"],
];

/** Whether a drive is a knowledge vault, as the vault's app tells it. */
export const isVault = (
  editor: string | null,
  types: ReadonlyMap<string, number>,
): boolean =>
  editor ? editor === "knowledge-vault" : types.has("bai/vault-config");

/** Settings of Power BD, of which a bot only learns what people are called. */
export const BD_SETTINGS = "powerbd/settings";
/** Settings of Grants that say what a person kept from AI. */
export const GRANT_SETTINGS = "grant-management/settings";

/** "todo-list", "todoList" and "TODO_LIST" as words. */
export function wordsIn(name: string): string {
  return name
    .replace(/([\p{Ll}\d])(\p{Lu})/gu, "$1 $2")
    .replace(/[-_\s]+/g, " ")
    .trim()
    .toLowerCase();
}
const asName = (name: string) => {
  const words = wordsIn(name);
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** What an app is called for people; `own` is what it calls itself. */
export function appNameOf(
  editor: string | null,
  types: Iterable<string>,
  kind: AppKind,
  own?: string,
): string {
  if (kind === "VAULT") return APPS["knowledge-vault"];
  if (editor) {
    return Object.hasOwn(APPS, editor) ? APPS[editor] : own || asName(editor);
  }
  const all = [...types];
  const known = BY_TYPE.find(([is]) => all.some((type) => is.test(type)));
  return known?.[1] ?? "Drive";
}

export const isClosedType = (type: string, isCleaned: boolean) =>
  CLOSED.some((closed) => closed.test(type)) ||
  (!isCleaned && FULL_OF_SECRETS.some((closed) => closed.test(type)));

/** The types of an app that is known, whether there are any or not. */
export function knownTypesOf(editor: string | null): string[] {
  const app = editor && Object.hasOwn(APPS, editor) ? APPS[editor] : null;
  const [is] = BY_TYPE.find(([, name]) => name === app) ?? [];
  return is ? Object.keys(KNOWN).filter((type) => is.test(type)) : [];
}

/** Whether a bot can read documents of a type in a vault. */
export const isInVaults = (type: string) => Object.hasOwn(IN_VAULTS, type);

export const isKnownType = (type: string) => Object.hasOwn(KNOWN, type);

const typeAs = (type: string, how: "name" | "one"): string =>
  (Object.hasOwn(KNOWN, type) ? KNOWN[type] : undefined)?.[how] ??
  (Object.hasOwn(IN_VAULTS, type) ? IN_VAULTS[type] : undefined)?.[how] ??
  (Object.hasOwn(ONLY_NAMED, type) ? ONLY_NAMED[type] : undefined)?.[how] ??
  asName(type.slice(type.lastIndexOf("/") + 1));

/** What documents of a type are called: "Leads". */
export const typeName = (type: string) => typeAs(type, "name");
/** What one of them is called: "Lead". */
export const oneOf = (type: string) => typeAs(type, "one");

/** What an administrator should know before ticking it. */
export const typeNote = (type: string, isCleaned: boolean): string | null =>
  isKnownType(type)
    ? (KNOWN[type].note ?? null)
    : isCleaned
      ? "Its app takes out what is private."
      : "Power Chat doesn't know which of its fields are private, so the bot would read all of them.";

/**
 * Fields that a bot never gets, in whatever document they turn up. Both apps
 * withhold these wherever they stand; a score reads as a chance of winning.
 */
const COUNTED = "confidentialItems";
const CHANCE = /^(?:score|fitScore|chance|probability|likelihood|odds)$/i;

/** Moments that aren't called "at", as they are elsewhere. */
const MOMENTS: Record<string, readonly string[]> = {
  "powerhouse/timesheet": ["start", "end"],
};

/** Whether a field always holds a moment, also at midnight in UTC. */
export const isMoment = (type: string, field: string): boolean =>
  Object.hasOwn(MOMENTS, type) && MOMENTS[type].includes(field);

/** How a field is given out: whole, only how many there are, or not at all. */
export function fieldRule(
  type: string,
  field: string,
): "READ" | "COUNT" | "OUT" {
  if (field === COUNTED) return "COUNT";
  if (type.startsWith("grant-management/") && CHANCE.test(field)) return "OUT";
  const known = isKnownType(type) ? KNOWN[type] : undefined;
  return known?.keptOut?.includes(field) ? "OUT" : "READ";
}
