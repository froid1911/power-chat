/**
 * What other apps on this Switchboard bring along for a bot: tools of their
 * own, and how to use them. An app leaves its offer in a registry that all of
 * them share, when the Switchboard sets it up. Nobody imports anybody: neither
 * the order of loading nor a missing app matters.
 *
 * An offer is code of somebody else. Here it is only looked at: one that isn't
 * whole isn't used, and the bot keeps to what Power Chat can do by itself.
 */

import type { Action } from "document-model";

/** Asks this Switchboard in the name of the bot's owner; queries only. */
export type AskHere = (
  /** A subgraph by its name; null for the one that reads all documents. */
  subgraph: string | null,
  query: string,
  variables?: Record<string, unknown>,
) => Promise<Record<string, unknown>>;

export type AssistantCtx = {
  driveId: string;
  /** The types of documents that are open; null for all of the drive. */
  types: readonly string[] | null;
  /**
   * Who will read the answer, and whose bot it is: addresses in small letters,
   * and for whoever has none an id that no app knows. All of them can open the
   * drive. An app with rules of its own, such as roles, holds each to them.
   */
  readers: readonly string[];
  /**
   * Who asked, written like `readers`. "My hours" are theirs, and an app with
   * roles gives a change no more rights than they have there.
   */
  asker: string;
  now: number;
  signal: AbortSignal;
  ask: AskHere;
  /** What the chat calls these people, by their address in small letters. */
  names(addresses: readonly string[]): Promise<ReadonlyMap<string, string>>;
  /** For the app to keep what it read; of one drive, and gone after the question. */
  memory: Map<string, unknown>;
};
export type AssistantAnswer = {
  text: string;
  /** All documents that the text names, by their real ids. */
  documents: ReadonlyArray<{ id: string; title: string }>;
};
export type AssistantTool = {
  name: string;
  description: string;
  /** A JSON schema. */
  parameters: object;
  reads: true;
  run(
    args: Record<string, unknown>,
    ctx: AssistantCtx,
  ): Promise<AssistantAnswer>;
};

/** Changes something here in the name of the owner or the signer. */
export type ChangeHere = (
  subgraph: string | null,
  mutation: string,
  variables?: Record<string, unknown>,
) => Promise<Record<string, unknown>>;

/** What a change would do, all worked out; it is what the card shows. */
export type ChangePlan = {
  title: string;
  lines: ReadonlyArray<{ label: string; before?: string; after: string }>;
  /** Every document that it changes, and the drive if it makes one. */
  touches: readonly string[];
  /** How those are now. While it is the same, so is the plan. */
  basis: string;
  /** All that `run` needs, as JSON. */
  todo: unknown;
};
/** Whole actions, without context until the browser signs them. */
export type ToSign = { documentId: string; actions: Action[] };
export type ChangeCtx = AssistantCtx & {
  change: ChangeHere;
  /** Only for a change that needs the signature of whoever said yes. */
  signed?: { by: string; documents: ToSign[]; send: ChangeHere };
  /** Names, for the app's own fields. */
  by: { bot: string; owner: string; asker: string; decided: string };
  /** The same whenever this change is run, to make ids from. */
  changeId: string;
};
/** What `run` of a change gives back. */
export type ChangeDone = AssistantAnswer & {
  /**
   * Where the card leads people then, such as into a call: `at` is what
   * follows the address of the app's drive in Connect, `?…` or `#…`.
   */
  links?: ReadonlyArray<{ label: string; at: string }>;
  /** Where the app goes on by itself after it: what `follow` needs, as JSON. */
  follow?: unknown;
};
/** How far the app got: WAITING until it is over, well or not. */
export type ChangeReached = {
  state: "WAITING" | "WELL" | "STUCK";
  /** A sentence for the card; of a STUCK one, with what helps. */
  text: string;
};
/** A kind of change that an app lets bots propose: see changes.ts. */
export type AssistantChange = {
  name: string;
  /** "Add a source": its switch in the bot's settings. */
  label: string;
  /** A sentence under the switch. */
  about: string;
  /** For the AI. */
  description: string;
  parameters: object;
  /** Can't be undone, or much depends on it: somebody always has to say yes. */
  careful: boolean;
  /** Reads only. What it throws is a sentence for people. */
  plan(args: Record<string, unknown>, ctx: AssistantCtx): Promise<ChangePlan>;
  /** Reads only. `by` is the address in lower case. Errors are for people. */
  sign?(todo: unknown, by: string, ctx: AssistantCtx): Promise<ToSign[]>;
  run(todo: unknown, ctx: ChangeCtx): Promise<ChangeDone>;
  /**
   * Whether somebody may do just this, by rules of the app's own, such as
   * roles. Asked for the bot's owner and for whoever decides, instead of
   * whether they may write to what it touches; reads only.
   */
  may?(who: string, todo: unknown, ctx: AssistantCtx): Promise<boolean>;
  /** Asked again and again for a few minutes after `run`; reads only. */
  follow?(what: unknown, ctx: AssistantCtx): Promise<ChangeReached>;
};
/** A document as it is stored: its public state and what it is called. */
export type StoredRecord = {
  id: string;
  type: string;
  name: string;
  state: unknown;
};
export type Assistant = {
  version: 1;
  /** Its drives: by the app that opens them, or by a type that is in them. */
  editors: readonly string[];
  types: readonly string[];
  name: string;
  /** What its tools are good for, in a sentence. */
  about: string;
  /** What is in it, what things mean there, and how to look. */
  instructions: string;
  tools: readonly AssistantTool[];
  /** What it lets bots propose to change: see changes.ts. */
  changes?: readonly AssistantChange[];
  /**
   * What of its documents an AI may read. One that doesn't come back stays
   * out. This comes on top of what Power Chat keeps out by itself.
   */
  clean?: (
    records: readonly StoredRecord[],
    ctx: AssistantCtx,
  ) => Promise<ReadonlyArray<Pick<StoredRecord, "id" | "name" | "state">>>;
};

/** The registry: offers by the name of the package that makes them. */
export const ASSISTANTS = Symbol.for("powerhouse.assistants");

const MOST_TOOLS = 40;
const MOST_CHANGES = 20;
const MOST_LABEL = 60;
const MOST_CHANGE_ABOUT = 200;
const MOST_NAME = 60;
const MOST_ABOUT = 300;
const MOST_INSTRUCTIONS = 12_000;
const MOST_DESCRIPTION = 4_000;
const DEEPEST = 4;
const KINDS = new Set([
  "string",
  "integer",
  "number",
  "boolean",
  "array",
  "object",
]);

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const isTexts = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((one) => typeof one === "string");
const line = (text: string, most: number) =>
  text
    .replace(/[\p{C}\s]+/gu, " ")
    .trim()
    .slice(0, most);

/**
 * The part of a JSON schema that every AI company takes. Anything else in one
 * could have a whole question refused.
 */
function plainSchema(given: unknown, depth = 0): Record<string, unknown> {
  if (!isObject(given) || depth > DEEPEST) return {};
  const { type, description, items, properties, required } = given;
  const plain: Record<string, unknown> = {};
  if (typeof type === "string" && KINDS.has(type)) plain.type = type;
  if (typeof description === "string") {
    plain.description = description.slice(0, MOST_DESCRIPTION);
  }
  if (isTexts(given.enum) && given.enum.length > 0) plain.enum = given.enum;
  for (const end of ["minimum", "maximum"]) {
    if (typeof given[end] === "number") plain[end] = given[end];
  }
  if (type === "array") plain.items = plainSchema(items, depth + 1);
  if (type === "object") {
    const own = Object.entries(isObject(properties) ? properties : {});
    plain.properties = Object.fromEntries(
      own.map(([name, inner]) => [name, plainSchema(inner, depth + 1)]),
    );
    plain.required = isTexts(required)
      ? required.filter((name) => own.some(([one]) => one === name))
      : [];
    plain.additionalProperties = false;
  }
  return plain;
}

/** What the AI is told of a tool or of a change; null if it isn't whole. */
function calledFrom({
  name,
  description,
  parameters,
}: Record<string, unknown>) {
  const isWhole =
    typeof name === "string" &&
    /^[a-z][a-z0-9_]{0,47}$/i.test(name) &&
    typeof description === "string" &&
    isObject(parameters) &&
    parameters.type === "object";
  return isWhole
    ? {
        name,
        description: description.slice(0, MOST_DESCRIPTION),
        parameters: plainSchema(parameters),
      }
    : null;
}

function toolFrom(given: unknown): AssistantTool | null {
  if (!isObject(given)) return null;
  const { reads, run } = given;
  const called = calledFrom(given);
  if (!called || reads !== true || typeof run !== "function") return null;
  return {
    ...called,
    reads,
    run: (args, ctx) => (given as AssistantTool).run(args, ctx),
  };
}

function changeFrom(given: unknown): AssistantChange | null {
  if (!isObject(given)) return null;
  const { label, about, careful, plan, sign, run, may, follow } = given;
  const called = calledFrom(given);
  const isWhole =
    called !== null &&
    typeof label === "string" &&
    line(label, MOST_LABEL) !== "" &&
    typeof about === "string" &&
    // Not said is not "no": much may depend on it.
    typeof careful === "boolean" &&
    typeof plan === "function" &&
    (sign === undefined || typeof sign === "function") &&
    typeof run === "function" &&
    (may === undefined || typeof may === "function") &&
    (follow === undefined || typeof follow === "function");
  if (!isWhole) return null;
  const change = given as AssistantChange;
  return {
    ...called,
    label: line(label, MOST_LABEL),
    about: line(about, MOST_CHANGE_ABOUT),
    careful,
    plan: (args, ctx) => change.plan(args, ctx),
    ...(sign ? { sign: (todo, by, ctx) => change.sign!(todo, by, ctx) } : {}),
    run: (todo, ctx) => change.run(todo, ctx),
    ...(may ? { may: (who, todo, ctx) => change.may!(who, todo, ctx) } : {}),
    ...(follow
      ? { follow: (what: unknown, ctx) => change.follow!(what, ctx) }
      : {}),
  };
}

/**
 * All that an app lets bots change, or nothing of it when there is anything
 * wrong with one. What it lets them read is another matter.
 */
function changesFrom(
  given: unknown,
  taken: readonly string[],
): AssistantChange[] {
  if (!Array.isArray(given) || given.length > MOST_CHANGES) return [];
  const whole = given.map(changeFrom).filter((change) => change !== null);
  const names = [...taken, ...whole.map((change) => change.name)];
  const isWhole =
    whole.length === given.length && new Set(names).size === names.length;
  return isWhole ? whole : [];
}

/** An offer as it may be used; null if there is anything wrong with it. */
function assistantFrom(given: unknown): Assistant | null {
  if (!isObject(given) || given.version !== 1) return null;
  const { editors, types, name, about, instructions, tools, clean } = given;
  const isWhole =
    isTexts(editors) &&
    isTexts(types) &&
    typeof name === "string" &&
    line(name, MOST_NAME) !== "" &&
    typeof about === "string" &&
    typeof instructions === "string" &&
    Array.isArray(tools) &&
    tools.length <= MOST_TOOLS &&
    (clean === undefined || typeof clean === "function");
  if (!isWhole) return null;
  // One that writes, or can't be called, speaks against all of them.
  const whole = tools.map(toolFrom).filter((tool) => tool !== null);
  if (whole.length < tools.length) return null;
  const names = whole.map((tool) => tool.name);
  if (new Set(names).size < names.length) return null;
  return {
    version: 1,
    editors,
    types,
    name: line(name, MOST_NAME),
    about: line(about, MOST_ABOUT),
    instructions: instructions.trim().slice(0, MOST_INSTRUCTIONS),
    tools: whole,
    changes: changesFrom(given.changes, names),
    ...(clean
      ? { clean: (records, ctx) => (given as Assistant).clean!(records, ctx) }
      : {}),
  };
}

const isLeftOut = (given: unknown, { changes = [] }: Assistant) =>
  given !== undefined &&
  changes.length === 0 &&
  !(Array.isArray(given) && given.length === 0);

/** What was looked at already, so that a broken one is told of once. */
const known = new WeakMap<object, Assistant | null>();

/** The offers that there are right now, as they may be used. */
export function assistantsHere(warn: (text: string) => void): Assistant[] {
  const registry = (globalThis as Record<symbol, unknown>)[ASSISTANTS];
  if (!(registry instanceof Map)) return [];
  return [...(registry as Map<unknown, unknown>).entries()].flatMap(
    ([from, given]) => {
      if (!isObject(given)) return [];
      let made = known.get(given);
      if (made === undefined) {
        try {
          made = assistantFrom(given);
        } catch {
          made = null;
        }
        known.set(given, made);
        const name = line(String(from), MOST_NAME);
        if (!made) warn(`what ${name} offers bots can't be used`);
        else if (isLeftOut(given.changes, made)) {
          warn(`what ${name} lets bots change can't be used`);
        }
      }
      return made ? [made] : [];
    },
  );
}

/** Whether it brings along what one app does with its drives. */
const isAppOf = ({ editors }: Assistant, editor: string | null) =>
  editor !== null && editors.includes(editor);

/**
 * Those for a drive: that of its own app alone, or else each that knows what
 * lies in it. One that belongs to an app of its own doesn't look into the
 * drives of others.
 */
export function assistantsFor(
  assistants: readonly Assistant[],
  editor: string | null,
  types: Pick<ReadonlySet<string>, "has">,
): Assistant[] {
  const own = assistants.find((one) => isAppOf(one, editor));
  if (own) return [own];
  /** A change is known by its name, so one drive has each name once. */
  const taken = new Set<string>();
  return assistants.filter((one) => {
    const names = (one.changes ?? []).map(({ name }) => name);
    const isFor =
      (editor === null || one.editors.length === 0) &&
      one.types.some((type) => types.has(type)) &&
      !names.some((name) => taken.has(name));
    if (isFor) for (const name of names) taken.add(name);
    return isFor;
  });
}

/**
 * As {@link assistantsFor}, for a drive that isn't listed unless it has to be:
 * a vault may have thousands of documents, and its app is known without them.
 */
export async function assistantsIn(
  assistants: readonly Assistant[],
  editor: string | null,
  typesIn: () => Promise<Pick<ReadonlySet<string>, "has">>,
): Promise<Assistant[]> {
  const isKnown = assistants.some((one) => isAppOf(one, editor));
  const goByTypes = assistants.some(
    ({ editors }) => editor === null || editors.length === 0,
  );
  const types = goByTypes && !isKnown ? await typesIn() : new Set<string>();
  return assistantsFor(assistants, editor, types);
}

/** Those that say what of a type isn't for AI, wherever such a document lies. */
export const cleanersOf = (
  assistants: readonly Assistant[],
  editor: string | null,
  type: string,
): Assistant[] =>
  assistants.filter(
    (one) => one.clean && (isAppOf(one, editor) || one.types.includes(type)),
  );

/** Whether an app is here that knows what of this type is private. */
export const isCleaned = (assistants: readonly Assistant[], type: string) =>
  assistants.some((one) => one.clean && one.types.includes(type));
