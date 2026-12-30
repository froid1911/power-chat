/**
 * The door to other apps for one question. Every call goes through `enter`,
 * and once more through `stillOpen` before anything is posted. Whatever the
 * AI does, it gets only
 *
 * 1. what is connected, while the bot's owner may read it,
 * 2. what everybody may read who will read the answer,
 *
 * asked anew each time. Every app that was asked counts, also when nothing
 * was found there: "nothing about X" is news too.
 */
import {
  markOf,
  type Moment,
  rememberMoment,
  withSplitTimes,
  withTimes,
} from "../../../editors/power-chat/lib/moments.js";
import type { AskHere, ChangeHere } from "./assistants.js";
import { type ChangeModes, modesIn } from "./change-modes.js";
import { listIn } from "./input.js";
import type { AppKind } from "./kinds.js";
import type { BotAppRow } from "./store.js";

/** Another app's drive on this Switchboard. */
export type AppDrive = {
  id: string;
  name: string;
  /** The app that opens it, if it says so. */
  editor: string | null;
};
export type AppRecord = {
  id: string;
  type: string;
  name: string;
  changedAt: string;
  state: unknown;
};
/** What a vault answers to a query, in the name of someone. */
export type AskVault = (
  query: string,
  variables: Record<string, unknown>,
) => Promise<Record<string, unknown>>;

/** What it takes to read other apps; it checks nobody by itself. */
export type AppsDeps = {
  /** All of them here, but the chat's own drives. */
  drives(): Promise<AppDrive[]>;
  /** One of them; null for the chat's own, and when there is none. */
  drive(id: string): Promise<AppDrive | null>;
  /** How many documents of each type it holds. */
  typesIn(driveId: string): Promise<ReadonlyMap<string, number>>;
  /** The documents in it with their types, by their ids. */
  documentsIn(driveId: string): Promise<ReadonlyMap<string, string>>;
  /** Whether a member may read a document or a drive right now; null: anybody. */
  mayRead(documentId: string, memberId: string | null): Promise<boolean>;
  /** Whether they surely may read all that lies in a drive they may read. */
  readsAllIn(driveId: string, memberId: string): Promise<boolean>;
  /** The documents of a type that lie in a drive, whoever may read them. */
  records(driveId: string, type: string): Promise<AppRecord[]>;
  /** Throws when the vault can't be asked. */
  askVault(owner: string, ...query: Parameters<AskVault>): ReturnType<AskVault>;
  /** The same for any subgraph here. */
  ask(owner: string, ...query: Parameters<AskHere>): ReturnType<AskHere>;
  /** Whether a member may write to a document or a drive now. Never a guest. */
  mayWrite(documentId: string, memberId: string): Promise<boolean>;
  /** A mutation in the name of someone, who may do no more than themselves. */
  change(
    owner: string,
    ...mutation: Parameters<ChangeHere>
  ): ReturnType<ChangeHere>;
};

export type AppLine = {
  driveId: string;
  /** What the AI knows it by. */
  name: string;
  kind: AppKind;
  /** Only what has one of these; null for all of the vault. */
  topics: readonly string[] | null;
  types: readonly string[];
  /** What the bot may change there, by the name of each kind of change. */
  modes: ChangeModes;
};
/** A document that was found, and may be named and cited. */
export type AppDoc = {
  documentId: string;
  type: string;
  title: string;
  driveId: string;
  appName: string;
};

export type DoorDeps = {
  apps: AppsDeps;
  now(): number;
  owner: string;
  /** Who asked the question, or for the change; "" for a trial of nobody's. */
  asker: string;
  /** What is connected right now; nothing once the bot has to stop. */
  lines(): Promise<BotAppRow[]>;
  /** The members who will read the answer, as of now. */
  audience(): Promise<string[]>;
  /** A channel, or only whoever asks. */
  place: "CHANNEL" | "DIRECT";
  /** Whether it can be asked directly, too. */
  alsoDirectly: boolean;
  /** Tells what the bot is doing. */
  doing(text: string): void;
  warn(text: string): void;
};

const MOST_CALLS = 12;
const MOST_LETTERS = 40_000;
/** The same for a task, which has many steps. */
const MOST_IN_A_TASK = { calls: 40, letters: 200_000 };
const AT_ONCE = 20;
/** Within one question, somebody's yes holds this long. A no is never kept. */
const REMEMBER_MS = 3_000;

const NO_APP = "There is no such app here.";
const ENOUGH = "Enough was read. Answer from it, or say what is missing.";
const DOWN = "The app can't be reached right now.";
const NOT_WHOLE =
  "Not everybody who reads this may read all of that app any more. Use your other tools for it.";

/** Whether it is so for each of them: side by side, and no further than a no. */
export async function allOf<T>(
  items: readonly T[],
  is: (item: T) => Promise<boolean>,
): Promise<boolean> {
  let next = 0;
  let all = true;
  const work = async () => {
    while (all && next < items.length) {
      if (!(await is(items[next++]))) all = false;
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(AT_ONCE, items.length) }, work),
  );
  return all;
}

export async function mapped<T, R>(
  items: readonly T[],
  made: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = [];
  await allOf([...items.entries()], async ([at, item]) => {
    results[at] = await made(item);
    return true;
  });
  return results;
}

/** What was asked of each app, by its drive, to be looked at once more later. */
export type DoorMemory = Record<
  string,
  {
    lines: AppLine[];
    documents: string[];
    /** Read as a whole, by the app's own tools. */
    whole?: boolean;
  }
>;

/** An answer for the AI that isn't an app's own trouble. */
class Told extends Error {}
/** Says something to the AI, whatever else goes wrong around it. */
export const told = (message: string) => new Told(message);

export class AppDoor {
  /** The apps that there were when the question came, by the AI's names. */
  private lines: AppLine[] = [];
  /** What was asked, with what was open of it each time. */
  private readonly askedOf = new Map<string, AppLine[]>();
  /** The drives that were asked as a whole, by tools of their own app. */
  private readonly asWhole = new Set<string>();
  private readonly docs = new Map<string, AppDoc>();
  /** All that the AI saw something of, if only its title. */
  private readonly shown = new Set<string>();
  /** Of these, those that it found or read. */
  private readonly read = new Set<string>();
  private readonly yes = new Map<string, number>();
  /** Where each moment in this turn was planned. */
  readonly moments = new Map<string, string | null>();
  private calls = 0;
  private letters = 0;
  private most = { calls: MOST_CALLS, letters: MOST_LETTERS };
  /** Documents that a stretch of work before a restart saw, by their drive. */
  private readonly before = new Map<string, readonly string[]>();
  /** An app was kept back because not everybody here can open it. */
  keptBack = false;

  constructor(private readonly deps: DoorDeps) {}

  /** What the AI hears of. One that the owner can't read isn't mentioned. */
  async begin(): Promise<void> {
    const rows = await this.deps.lines();
    const open = await mapped(rows, async (row) => {
      try {
        const drive = await this.deps.apps.drive(row.drive_id);
        const may =
          drive && (await this.mayRead(drive.id, this.deps.owner, false));
        return may ? lineOf(row, drive.name) : null;
      } catch (error) {
        // What it is asked may have nothing to do with that app.
        this.warnOf(error);
        return null;
      }
    });
    const names = new Set<string>();
    this.lines = open.flatMap((line) => {
      if (!line) return [];
      let { name } = line;
      for (let n = 2; names.has(keyOf(name)); n++) name = `${line.name} (${n})`;
      names.add(keyOf(name));
      return [{ ...line, name }];
    });
  }

  /** It is a task now: more may be read for it. */
  forTask(): void {
    this.most = MOST_IN_A_TASK;
  }

  /** What to look at again before anything is shown, for after a restart. */
  memory(): DoorMemory {
    const drives = new Set([...this.askedOf.keys(), ...this.before.keys()]);
    return Object.fromEntries(
      [...drives].map((driveId) => [
        driveId,
        {
          lines: distinct(this.askedOf.get(driveId) ?? []),
          documents: this.shownOf(driveId),
          ...(this.asWhole.has(driveId) ? { whole: true } : {}),
        },
      ]),
    );
  }
  remember(memory: DoorMemory): void {
    for (const [driveId, known] of Object.entries(memory)) {
      const { lines, documents, whole } = known;
      if (whole) this.asWhole.add(driveId);
      if (lines.length > 0) this.askedOf.set(driveId, [...lines]);
      this.before.set(driveId, documents);
    }
  }
  private shownOf(driveId: string): string[] {
    const now = [...this.shown].flatMap((id) => {
      const doc = this.docs.get(id);
      return doc?.driveId === driveId ? [doc.documentId] : [];
    });
    return [...new Set([...(this.before.get(driveId) ?? []), ...now])];
  }

  linesOf(kind: AppKind): readonly AppLine[] {
    return this.lines.filter((line) => line.kind === kind);
  }

  /** The names of the apps that were asked. */
  get asked(): string[] {
    return [...this.askedOf.values()].map(([{ name }]) => name);
  }
  /** How many documents it found or read. */
  get documents(): number {
    return this.read.size;
  }
  get hasApps(): boolean {
    return this.lines.length > 0;
  }

  // ── what may be read ────────────────────────────────────────────────────

  private async remembered(
    key: string,
    ask: () => Promise<boolean>,
    anew: boolean,
  ): Promise<boolean> {
    const until = this.yes.get(key);
    if (!anew && until !== undefined && this.deps.now() < until) return true;
    const may = await ask();
    if (may) this.yes.set(key, this.deps.now() + REMEMBER_MS);
    else this.yes.delete(key);
    return may;
  }
  private mayRead(id: string, memberId: string | null, anew: boolean) {
    return this.remembered(
      `${id}\n${memberId ?? ""}`,
      () => this.deps.apps.mayRead(id, memberId),
      anew,
    );
  }

  private readsAll(driveId: string, memberId: string, anew: boolean) {
    return this.remembered(
      `all\n${driveId}\n${memberId}`,
      () => this.deps.apps.readsAllIn(driveId, memberId),
      anew,
    );
  }

  warn(text: string): void {
    this.deps.warn(text);
  }
  /** Only that it happened: its words may hold what it is about. */
  warnOf(error: unknown): void {
    this.deps.warn(`an app of a bot couldn't be read (${trouble(error)})`);
  }

  /** The two rules, for one app: rule 1 fails without saying why. */
  private async isOpen(
    line: AppLine,
    anew: boolean,
  ): Promise<{ line: AppLine; people: string[] } | "NONE" | "NOT_FOR_ALL"> {
    const { driveId, name } = line;
    const row = (await this.deps.lines()).find((r) => r.drive_id === driveId);
    if (!row || !(await this.deps.apps.drive(driveId))) return "NONE";
    if (!(await this.mayRead(driveId, this.deps.owner, anew))) return "NONE";
    const people = await this.deps.audience();
    // Nobody there is no reason to let everything through.
    if (people.length === 0) return "NONE";
    const all = await allOf(people, (id) => this.mayRead(driveId, id, anew));
    return all ? { line: lineOf(row, name), people } : "NOT_FOR_ALL";
  }

  /**
   * Those of an app's documents that everybody may read. Whoever may read a
   * drive may read what lies in it, unless a document in an open drive was
   * closed by itself.
   */
  private async openTo(
    driveId: string,
    ids: readonly string[],
    audience: readonly string[],
    anew: boolean,
  ): Promise<Set<string>> {
    const people = [...new Set([this.deps.owner, ...audience])];
    const readsAll = await mapped(people, (id) =>
      this.readsAll(driveId, id, anew),
    );
    const others = people.filter((_, at) => !readsAll[at]);
    const unique = [...new Set(ids)];
    if (others.length === 0) return new Set(unique);
    const open = await mapped(
      unique,
      async (id) =>
        // Whatever anybody may read, all of them may.
        (await this.mayRead(id, null, anew)) ||
        allOf(others, (person) => this.mayRead(id, person, anew)),
    );
    return new Set(unique.filter((_, at) => open[at]));
  }

  /** Whoever asked, as apps know them. */
  get asker(): string {
    return this.deps.asker.toLowerCase();
  }

  /** Whoever will read the answer, and the bot's owner. */
  async readers(): Promise<string[]> {
    const people = [this.deps.owner, ...(await this.deps.audience())];
    return [...new Set(people.map((id) => id.toLowerCase()))];
  }

  /** Whether nothing in a drive is closed to anybody of them. */
  private async allIsOpen(
    { driveId, topics }: AppLine,
    audience: readonly string[],
    anew: boolean,
  ): Promise<boolean> {
    if (topics !== null) return false;
    return allOf([...new Set([this.deps.owner, ...audience])], (id) =>
      this.readsAll(driveId, id, anew),
    );
  }

  /**
   * Whether tools of the app itself may look into it for this question. What
   * those read can't be checked document by document, so all of it has to be
   * open to everybody.
   */
  async isWhole(named: AppLine): Promise<boolean> {
    try {
      const open = await this.isOpen(named, false);
      if (typeof open === "string") return false;
      return await this.allIsOpen(open.line, open.people, false);
    } catch (error) {
      this.warnOf(error);
      return false;
    }
  }

  /** Whether it isn't open because somebody who will read this can't open it. */
  async isShutToSome(line: AppLine): Promise<boolean> {
    return (await this.isOpen(line, false)) === "NOT_FOR_ALL";
  }

  /** {@link isWhole} for a drive by its id; not when the bot has nothing to do with it. */
  async isWholeAt(driveId: string): Promise<boolean> {
    const line = this.lines.find((one) => one.driveId === driveId);
    return line !== undefined && this.isWhole(line);
  }

  // ── a call to an app ────────────────────────────────────────────────────

  /** The app that the AI means by its name, of one kind or of any. */
  lineNamed(kind: AppKind | null, name: string | null): AppLine {
    const lines = kind === null ? this.lines : this.linesOf(kind);
    if (name === null) {
      if (lines.length === 1) return lines[0];
      const names = lines.map((line) => JSON.stringify(line.name)).join(", ");
      throw told(`Say which one: ${names}`);
    }
    const line = lines.find((one) => keyOf(one.name) === keyOf(name));
    if (!line) throw told(NO_APP);
    return line;
  }

  /** A document by its short id, with the app that it is in. */
  docNamed(kind: AppKind, id: string): { doc: AppDoc; line: AppLine } {
    const doc = this.docs.get(id);
    const line = this.linesOf(kind).find((l) => l.driveId === doc?.driveId);
    if (!doc || !line) {
      throw told(`There is no document ${id.slice(0, 20)} here`);
    }
    return { doc, line };
  }

  /**
   * One call to an app, if it is open for this question. `task` gets it as
   * it is right now. With `asWhole`, only if all of it is open to everybody.
   */
  async enter(
    named: AppLine,
    doing: string,
    task: (open: {
      line: AppLine;
      ask: AskVault;
      openOf: (ids: readonly string[]) => Promise<Set<string>>;
    }) => Promise<string>,
    asWhole = false,
  ): Promise<{ text: string }> {
    const room = this.most.letters - this.letters;
    if (this.calls >= this.most.calls || room <= 0) throw told(ENOUGH);
    this.calls += 1;
    const { deps } = this;
    let text: string;
    try {
      const open = await this.isOpen(named, false);
      if (open === "NONE") throw told(NO_APP);
      if (open === "NOT_FOR_ALL") throw this.notForAll(named.name);
      const { line, people } = open;
      const { driveId } = line;
      if (asWhole && !(await this.allIsOpen(line, people, false))) {
        throw told(NOT_WHOLE);
      }
      // From here on it counts, whatever comes of it.
      this.noteAsked(line);
      if (asWhole) this.asWhole.add(driveId);
      deps.doing(doing);
      text = await task({
        line,
        ask: (...query) => deps.apps.askVault(deps.owner, ...query),
        openOf: (ids) => this.openTo(driveId, ids, people, false),
      });
    } catch (error) {
      if (error instanceof Told) throw told(this.marked(error.message));
      this.warnOf(error);
      throw told(DOWN);
    }
    if (text.length > room) text = `${text.slice(0, room)}… (cut off here)`;
    // Only the words of the app count towards its allowance.
    this.letters += text.length;
    return { text: this.marked(text) };
  }

  /** With a mark behind each time that stands for one moment. */
  marked(text: string): string {
    const remember = (moment: Moment) => rememberMoment(this.moments, moment);
    const placed = withSplitTimes(text, remember);
    return withTimes(placed, this.moments, ({ moments, isMark }, words) => {
      moments.forEach(remember);
      return isMark ? null : `${words} ${moments.map(markOf).join("–")}`;
    });
  }

  /** Asks as the bot's owner, for what an app brings along; within `enter`. */
  readonly askHere: AskHere = (...query) =>
    this.deps.apps.ask(this.deps.owner, ...query);

  private noteAsked(line: AppLine): void {
    const before = this.askedOf.get(line.driveId);
    if (before) before.push(line);
    else this.askedOf.set(line.driveId, [line]);
  }

  /** Whether they may ask the bot where nobody else reads it. */
  get alsoDirectly(): boolean {
    return this.deps.alsoDirectly;
  }

  private notForAll(name: string): Error {
    if (this.deps.place === "DIRECT") {
      return told(
        `Whoever asks can't open ${name}. Tell them: "You can't open ${name}. Whoever runs it can let you in."`,
      );
    }
    this.keptBack = true;
    return told(
      `Not everybody here can open ${name}, so nothing of it can be told here. Say that in a sentence.${this.deps.alsoDirectly ? " A link to ask you privately is put under your answer by itself." : ""}`,
    );
  }

  // ── what was found ──────────────────────────────────────────────────────

  private idOf({
    driveId,
    documentId,
  }: Pick<AppDoc, "driveId" | "documentId">): string | undefined {
    for (const [id, doc] of this.docs) {
      if (doc.documentId === documentId && doc.driveId === driveId) return id;
    }
    return undefined;
  }

  /** The short id of a document that the AI gets to see, if only by title. */
  show(doc: AppDoc, how: "READ" | "TITLE"): string {
    const id = this.learn(doc);
    this.shown.add(id);
    if (how === "READ") this.read.add(id);
    return id;
  }
  private learn(doc: AppDoc): string {
    const id = this.idOf(doc) ?? `d${this.docs.size + 1}`;
    this.docs.set(id, doc);
    return id;
  }

  /**
   * A text of an app with the short ids of its documents, wherever it names
   * one that is known here. What is in it was shown to the AI.
   */
  withIds(driveId: string, text: string): string {
    let said = text;
    for (const [id, doc] of this.docs) {
      if (doc.driveId !== driveId || !said.includes(doc.documentId)) continue;
      said = said.replaceAll(doc.documentId, id);
      this.shown.add(id);
    }
    return said;
  }

  /** What an id stands for, of those that the AI was given. */
  named(id: string): AppDoc | undefined {
    return this.docs.get(id);
  }

  /**
   * Gives documents that an earlier answer cites their ids, if their app is
   * open for this question. `titlesOf` looks them up: anybody can write such
   * a link, about whatever they like.
   */
  async recall(
    cited: ReadonlyArray<{ driveId: string; documentId: string }>,
    titlesOf: (
      line: AppLine,
      ids: string[],
      ask: AskVault,
    ) => Promise<Array<Pick<AppDoc, "documentId" | "type" | "title">>>,
  ): Promise<void> {
    for (const named of this.lines) {
      const { driveId } = named;
      const ids = cited
        .filter((one) => one.driveId === driveId)
        .map(({ documentId }) => documentId)
        .filter((documentId) => !this.idAt(driveId, documentId));
      if (ids.length === 0) continue;
      try {
        const open = await this.isOpen(named, false);
        if (typeof open === "string") continue;
        const { line, people } = open;
        const { apps, owner } = this.deps;
        const found = await titlesOf(line, [...new Set(ids)], (...query) =>
          apps.askVault(owner, ...query),
        );
        const all = found.map(({ documentId }) => documentId);
        const may = await this.openTo(driveId, all, people, false);
        for (const doc of found) {
          if (!may.has(doc.documentId)) continue;
          const { documentId, type, title } = doc;
          const { name: appName } = line;
          this.learn({ documentId, type, title, driveId, appName });
        }
      } catch (error) {
        this.warnOf(error);
      }
    }
  }

  /** The short id of a document, by where it lies. */
  idAt(driveId: string, documentId: string): string | undefined {
    return this.idOf({ driveId, documentId });
  }

  /** An answer rests on these: their apps count as asked. */
  cites(docs: Iterable<AppDoc>): void {
    for (const doc of docs) {
      const line = this.lines.find((one) => one.driveId === doc.driveId);
      if (line) this.noteAsked(line);
      const id = this.idOf(doc);
      if (id) this.shown.add(id);
    }
  }

  // ── before it is posted ─────────────────────────────────────────────────

  /**
   * Whether everything that was asked is still open to everybody, with
   * nothing remembered. True where no app was asked.
   */
  async stillOpen(): Promise<boolean> {
    try {
      return await this.allStillOpen();
    } catch (error) {
      // Who can't be asked hasn't said yes.
      this.warnOf(error);
      return false;
    }
  }
  private async allStillOpen(): Promise<boolean> {
    for (const [driveId, before] of this.askedOf) {
      const open = await this.isOpen(before[0], true);
      if (typeof open === "string") return false;
      if (before.some((line) => isLess(open.line, line))) return false;
      if (
        this.asWhole.has(driveId) &&
        !(await this.allIsOpen(open.line, open.people, true))
      ) {
        return false;
      }
      const ids = this.shownOf(driveId);
      const may = await this.openTo(driveId, ids, open.people, true);
      if (!ids.every((id) => may.has(id))) return false;
    }
    return true;
  }
}

/** Each only once, however often it was asked. */
const distinct = (lines: readonly AppLine[]): AppLine[] => [
  ...new Map(lines.map((line) => [JSON.stringify(line), line])).values(),
];

const keyOf = (name: string) =>
  name.normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();

export const lineOf = (row: BotAppRow, name: string): AppLine => ({
  driveId: row.drive_id,
  name: name.replace(/[\p{C}\s]+/gu, " ").trim() || "App",
  kind: row.kind,
  topics: row.topics === null ? null : listIn(row.topics),
  types: listIn(row.types),
  modes: modesIn(row.changes),
});

/** Whether less of an app is open than was. */
const isLess = (now: AppLine, before: AppLine): boolean =>
  before.types.some((type) => !now.types.includes(type)) ||
  (now.topics !== null &&
    (before.topics === null ||
      before.topics.some((topic) => !now.topics?.includes(topic))));

/** What went wrong with an app, without a word of what it said. */
function trouble(error: unknown): string {
  const text = error instanceof Error ? error.message : "";
  if (/unknown subgraph|no handler|isn't here/i.test(text)) return "not there";
  if (/forbidden|permission|sign in|authenticat/i.test(text)) return "refused";
  if (/cannot query field|unknown argument|unknown type/i.test(text)) {
    return "another version";
  }
  return "failed";
}
