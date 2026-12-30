/**
 * What a bot proposes to change in other apps while it answers. It only puts
 * cards under its answer: nothing happens before that is posted, and then
 * only as changes.ts allows.
 */
import type { AssistantChange, ChangePlan } from "./assistants.js";
import { changeLink } from "./cites.js";

const MOST_PROPOSED = 5;
const MOST_TITLE = 120;
const MOST_LABEL = 120;
const MOST_LINES = 30;
const MOST_LINE = 2_000;
const MOST_SIGNED_LINE = 20_000;
const MOST_TOUCHED = 200;
const MOST_BASIS = 20_000;
const MOST_TODO = 200_000;

export type Draft = {
  id: string;
  driveId: string;
  appName: string;
  change: Pick<AssistantChange, "name" | "label" | "careful">;
  needsSignature: boolean;
  args: Record<string, unknown>;
  plan: ChangePlan;
  /** Goes ahead by itself once the answer is there. */
  atOnce: boolean;
};

export type ProposingDeps = {
  /** Only tried out: nothing may come of it. */
  isTrial: boolean;
  askerId: string;
  /**
   * What the asker wrote in the question itself. Null where nobody did, as
   * for a standing job: nothing goes ahead by itself there.
   */
  asked: string | null;
  /** An id made of the question and this, so that it stays the same. */
  idOf: (of: string) => string;
};

export class Drafts {
  readonly all: Draft[] = [];

  constructor(readonly deps: ProposingDeps) {}

  /** The cards, for under the answer: only this writes such links. */
  get links(): string {
    return this.all
      .map(({ id, plan }) => changeLink(id, plan.title))
      .join("\n");
  }

  /** Whether there is room for one more; the same again takes no room. */
  add(draft: Omit<Draft, "id">): boolean {
    const { driveId, change, args, plan } = draft;
    const id = this.deps.idOf(JSON.stringify([driveId, change.name, args]));
    const at = this.all.findIndex(
      (one) =>
        one.id === id ||
        (one.driveId === driveId &&
          one.change.name === change.name &&
          one.plan.title === plan.title),
    );
    if (at < 0 && this.all.length >= MOST_PROPOSED) return false;
    this.all.splice(at < 0 ? this.all.length : at, 1, { ...draft, id });
    return true;
  }
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
/** Without signs that have a text read otherwise than it is. */
const plain = (text: string) =>
  text.replace(/[\u202A-\u202E\u2066-\u2069]/g, "");
const isNothing = (value: unknown): value is null | undefined =>
  value === null || value === undefined;
const isText = (value: unknown, most: number): value is string =>
  typeof value === "string" && value.length <= most;

/** A plan as an app gave it, whole or not at all: nothing of it is cut. */
export function planFrom(given: unknown, needsSignature = false): ChangePlan {
  const most = needsSignature ? MOST_SIGNED_LINE : MOST_LINE;
  const { title, lines, touches, basis, todo } = isObject(given) ? given : {};
  const json = JSON.stringify(todo) as string | undefined;
  const isWhole =
    isText(title, MOST_TITLE) &&
    /[^\p{C}\s]/u.test(title) &&
    Array.isArray(lines) &&
    lines.length <= MOST_LINES &&
    lines.every(
      (one) =>
        isObject(one) &&
        isText(one.label, MOST_LABEL) &&
        isText(one.after, most) &&
        (isNothing(one.before) || isText(one.before, most)),
    ) &&
    Array.isArray(touches) &&
    touches.length > 0 &&
    touches.length <= MOST_TOUCHED &&
    touches.every((id) => isText(id, 255) && id !== "") &&
    isText(basis, MOST_BASIS) &&
    basis !== "" &&
    json !== undefined &&
    json.length <= MOST_TODO;
  if (!isWhole) throw new Error("its plan has another shape");
  return {
    title: plain(title)
      .replace(/[\p{C}\s]+/gu, " ")
      .trim(),
    lines: (lines as ChangePlan["lines"]).map(({ label, before, after }) => ({
      label: plain(label),
      ...(isNothing(before) ? {} : { before: plain(before) }),
      after: plain(after),
    })),
    touches: [...new Set(touches as string[])],
    basis,
    todo: JSON.parse(json) as unknown,
  };
}

/** Whether two plans show and do the same to the same documents. */
export const isSamePlan = (a: ChangePlan, b: ChangePlan): boolean =>
  shownOf(a) === shownOf(b);
const shownOf = ({ title, lines, touches, basis }: ChangePlan) =>
  JSON.stringify([
    title,
    lines.map(({ label, before, after }) => [label, before ?? null, after]),
    [...touches].sort(),
    basis,
  ]);

const MINUS_WORD =
  /(?<!\p{L})(?:minus|negative|moins|menos|meno|min)\p{Zs}+(?=(?:\p{Sc}\s?)?\.?\p{N})/gu;
/** Also "-$5", but neither "2-5" nor "- 5", which can be a list. */
const MINUS = /(?<![\p{L}\p{N}])[-−–](?:\p{Sc}\s?)?(?=\.?\p{N})/gu;
/** What stands within a number: "1.5", ".5", "1,500", "1 500", "12:30", "1/2". */
const WITHIN =
  /(?<=\p{N})[.,:'’](?=\p{N})|(?<![\p{L}\p{N}.])\.(?=\p{N})|(?<=(?<![\p{L}\p{N}])\p{N}{1,3})\p{Zs}(?=\p{N}{3}(?!\p{N}))/gu;
/** "1 / 2", "3 1/2", "3 ½". */
const FRACTION =
  /(?<=\p{N})(?:\p{Zs}?[/⁄]\p{Zs}?(?=\p{N})|\p{Zs}(?=\p{N}+\p{Zs}?[/⁄]\p{Zs}?\p{N}|\p{No}))/gu;
/** "5 million" isn't 5. */
const TIMES =
  /(?<=\p{N})\p{Zs}(?=(?:hundred|hundert|honderd|thousand|tausend|tsd|duizend|mille|mila|mil|mio|mrd|mil(?:li|i|l|j|h)(?:[oó]e?n|ard|[ãõ])\p{L}*|(?:b|tr)illi(?:on|ard)\p{L}*)(?!\p{L}))/gu;
/** "1,500" and "1.500" can be a thousand or a fraction, so they differ. */
const EITHER = /(?<=(?<!\p{N})[1-9]\p{N}{0,2})[.,](?=\p{N}{3}(?!\p{N}))/gu;
/** The end of "5.00", which is 5. */
const NO_CENTS = /(?<=\p{N})[.,:]0{1,2}(?![.,:'’]?\p{N})/gu;

/** Marks what belongs to one number, so that no piece of it is another. */
const wordsOf = (text: string) =>
  (
    text
      .toLowerCase()
      .replace(/[~_]/g, " ")
      .replace(MINUS_WORD, "-")
      .replace(MINUS, " ~")
      .replace(EITHER, (sign) => (sign === "." ? "_ ~ _" : "_ ~~ _"))
      .replace(WITHIN, "_ _")
      .replace(FRACTION, "_ _")
      .replace(TIMES, "_ _")
      .match(/[\p{L}\p{N}~_]+/gu) ?? []
  ).join(" ");

/**
 * Whether a change holds nothing but what the asker wrote in the question.
 *
 * An AI can't tell for sure who wants something: a document or another
 * member's message can talk it into a change, in words that sound like the
 * asker's. So this doesn't ask the AI. Every value has to stand in the
 * question, word by word, and every document has to be called there by its
 * whole title. A yes or no can't be found in a text, and what someone quotes
 * isn't their own. Nor does a question count: "Is Miller won?" is no wish.
 *
 * Where the app had to be `named`, that has to stand there as well, but it
 * doesn't say what is to be done.
 */
export function isAllTheirs(
  args: Record<string, unknown>,
  asked: string,
  titleOf: (value: string) => string | undefined,
  named: string | null = null,
): boolean {
  const own = asked
    .split("\n")
    .filter((line) => !/^\s*>/.test(line))
    .join("\n");
  if (/[?？؟]/.test(own)) return false;
  const written = [own, own.replace(NO_CENTS, "")].map(
    (text) => ` ${wordsOf(text)} `,
  );
  const isThere = (text: string) => {
    const said = wordsOf(text);
    return said !== "" && written.some((words) => words.includes(` ${said} `));
  };
  let hasValue = false;
  const isTheirs = (value: unknown): boolean => {
    if (value !== null && typeof value === "object") {
      const all = Object.values(value);
      // Nothing in it can mean that something is to be emptied.
      return all.length > 0 && all.every(isTheirs);
    }
    if (typeof value !== "string" && typeof value !== "number") return false;
    const title = typeof value === "string" ? titleOf(value) : undefined;
    if (title !== undefined) return isThere(title);
    hasValue = true;
    // "1,234" can be a thousand or a fraction.
    const isUnclear =
      typeof value === "number" && /^-?[1-9]\d{0,2}\.\d{3}$/.test(`${value}`);
    return !isUnclear && isThere(String(value));
  };
  return isTheirs(args) && hasValue && (named === null || isThere(named));
}
