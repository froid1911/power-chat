/**
 * Which other apps a bot reads, as administrators choose it. They see and
 * connect only what they can open themselves, and only what the bot's owner
 * can: nobody gets to know a drive by looking at a bot.
 */
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import {
  allOf,
  type AppDrive,
  type AppLine,
  type AppsDeps,
  type AskVault,
  lineOf,
  mapped,
} from "./apps.js";
import {
  type Assistant,
  assistantsIn,
  assistantsHere,
  isCleaned,
} from "./assistants.js";
import { CHANGE_MODES, type ChangeMode, modeOf } from "./change-modes.js";
import type { BotDeps } from "./deps.js";
import { readersOf } from "./engine.js";
import { refused } from "./input.js";
import { onceEach } from "../core/once.js";
import {
  appNameOf,
  isClosedType,
  isInVaults,
  isKnownType,
  isVault,
  knownTypesOf,
  oneOf,
  typeName,
  typeNote,
} from "./known-apps.js";
import type { By } from "./index.js";
import {
  appsOf,
  type BotAppRow,
  type BotRow,
  type BotsDB,
  putApp,
  setAppChanges,
} from "./store.js";
import { topicsOf } from "./vault.js";

const MAX_APPS = 20;
const MAX_TOPICS = 200;
/** So long all ticked topics are together, at most. */
const MAX_TOPICS_LENGTH = 200_000;
const MOST_NAMED = 20;
/** So long, what members are told of an app isn't read again. */
const SHOWN_FOR_MS = 30_000;
/** What an app is called whose drive isn't there, or didn't answer. */
const GONE = "A drive that is gone";
const AWAY = "An app that can't be reached now";
const NOTHING_IN: ReadonlyMap<string, number> = new Map();

const noApp = () =>
  refused(
    "There is no such app here that both you and the bot's owner can open.",
    "NO_APP",
  );

/** What of a drive's documents a bot can be let read, with how many. */
function typesFor(
  editor: string | null,
  counts: ReadonlyMap<string, number>,
  here: readonly Assistant[],
  isOn: (type: string) => boolean,
) {
  // An app without any documents yet can be connected all the same.
  // Later ones stay off, so all that it says it has is there to tick now.
  const own = ownOf(here, { editor })?.types ?? [];
  const all = new Set([...knownTypesOf(editor), ...own, ...counts.keys()]);
  return [...all]
    .filter((type) => !isClosedType(type, isCleaned(here, type)))
    .map((type) => ({
      type,
      name: typeName(type),
      count: counts.get(type) ?? 0,
      on: isOn(type),
      note: typeNote(type, isCleaned(here, type)),
    }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

const lower = (name: string) => name.charAt(0).toLowerCase() + name.slice(1);

/** "38 notes, 5 maps". */
function aboutOf(
  counts: ReadonlyMap<string, number>,
  vault: boolean,
  here: readonly Assistant[],
): string {
  const parts = [...counts]
    .filter(([type]) => !isClosedType(type, isCleaned(here, type)))
    // A vault has papers of its own, which nobody asks for.
    .filter(([type]) => !vault || isInVaults(type))
    .sort(([, a], [, b]) => b - a)
    .slice(0, 4)
    .map(
      ([type, count]) =>
        `${count} ${lower(count === 1 ? oneOf(type) : typeName(type))}`,
    );
  return parts.join(", ") || "Nothing in it yet";
}

/** What the app of a drive brings along, if that is more than its records. */
const ownOf = (
  here: readonly Assistant[],
  { editor }: Pick<AppDrive, "editor">,
): Assistant | null =>
  here.find(
    ({ editors, tools }) =>
      editor !== null && editors.includes(editor) && tools.length > 0,
  ) ?? null;

/** A channel where a bot answers, with the people who read it. */
type Room = { channelId: string; readers: ReturnType<typeof readersOf> };

/** The channels where not everybody may read a drive, with who may not. */
async function closedAmong(
  rooms: readonly Room[],
  mayRead: (id: string) => Promise<boolean>,
) {
  const all = rooms.flatMap(({ readers }) => readers.map(({ id }) => id));
  const people = [...new Set(all)];
  const may = await mapped(people, mayRead);
  const shut = new Set(people.filter((_, at) => !may[at]));
  return rooms.flatMap(({ channelId, readers }) => {
    const names = readers
      .filter(({ id }) => shut.has(id))
      .map(({ name }) => name);
    if (names.length === 0) return [];
    const more = Math.max(0, names.length - MOST_NAMED);
    return [{ channelId, people: names.slice(0, MOST_NAMED), more }];
  });
}

/**
 * What a bot does in other apps it does with the rights of whoever runs it.
 * So nobody else gives it more; taking something from it is for every
 * administrator.
 */
function assertRunsIt(row: BotRow, actor: string): void {
  if (row.owner === actor) return;
  throw refused(
    `${row.name} opens other apps with the rights of ${row.owner_name}, so only they can let it do more there. You can let it do less, pause it, or take it over: pause it and let it go on, and it has your rights.`,
    "NOT_YOURS",
  );
}

export class AppSettings {
  constructor(private readonly deps: BotDeps) {}

  private get apps(): AppsDeps {
    return this.deps.apps;
  }

  /** What apps on this Switchboard bring along for bots. */
  private get here(): Assistant[] {
    return assistantsHere((text) => this.deps.warn(text));
  }

  /** What is said of a drive that can't be asked right now. */
  private orNothing<T>(work: Promise<T>, nothing: T): Promise<T> {
    return work.catch(() => {
      this.deps.warn("an app of a bot couldn't be looked at");
      return nothing;
    });
  }

  private askAs(memberId: string): AskVault {
    return (...query) => this.apps.askVault(memberId, ...query);
  }

  /** The names of what bots read now, by bot. */
  namesOf(rows: readonly BotRow[]): Promise<Map<string, string[]>> {
    return this.named(rows, (driveId, owner) => this.nameOf(driveId, owner));
  }

  /** The same for everybody who looks: no app is read for each of them. */
  namesShown(rows: readonly BotRow[]): Promise<Map<string, string[]>> {
    const now = this.deps.now();
    for (const [key, { at }] of this.shownNames) {
      if (now - at >= SHOWN_FOR_MS) this.shownNames.delete(key);
    }
    return this.named(rows, (driveId, owner) => {
      const key = `${driveId}\n${owner}`;
      const known = this.shownNames.get(key);
      if (known) return known.name;
      const asked = { at: now, name: this.nameOf(driveId, owner) };
      this.shownNames.set(key, asked);
      asked.name.catch(() => {
        if (this.shownNames.get(key) === asked) this.shownNames.delete(key);
      });
      return asked.name;
    });
  }

  private readonly shownNames = new Map<
    string,
    { at: number; name: Promise<string | null> }
  >();

  /** What an app is called; null for one that a bot's owner can't open. */
  private async nameOf(driveId: string, owner: string): Promise<string | null> {
    const drive = await this.apps.drive(driveId);
    return drive && (await this.apps.mayRead(driveId, owner))
      ? drive.name
      : null;
  }

  private async named(
    rows: readonly BotRow[],
    nameOf: (driveId: string, owner: string) => Promise<string | null>,
  ): Promise<Map<string, string[]>> {
    const lines = await appsOf(
      await this.deps.db(),
      rows.map(({ id }) => id),
    );
    const owners = new Map(rows.map(({ id, owner }) => [id, owner]));
    const names = await mapped(lines, async ({ bot_id, drive_id }) => {
      const owner = owners.get(bot_id);
      if (owner === undefined) return null;
      return this.orNothing(nameOf(drive_id, owner), null);
    });
    const byBot = new Map<string, string[]>(rows.map(({ id }) => [id, []]));
    for (const [at, { bot_id }] of lines.entries()) {
      const name = names[at];
      if (name !== null) byBot.get(bot_id)?.push(name);
    }
    return byBot;
  }

  /** The apps of a bot, as an administrator sees them. */
  async list(row: BotRow, by: By, channelIds: readonly string[]) {
    const rows = await appsOf(await this.deps.db(), [row.id]);
    // Who reads which channel is the same for all of them.
    const rooms = channelIds.map((channelId) => ({
      channelId,
      readers: readersOf(by.state, channelId),
    }));
    return mapped(rows, (line) => this.shown(row, line, by.actor, rooms));
  }

  private async shown(
    bot: BotRow,
    row: BotAppRow,
    actor: string,
    rooms: readonly Room[],
  ) {
    const { drive_id: driveId, kind, added_at, added_by_name } = row;
    // Undefined when it could not be looked at: then it may still be there.
    const found = await this.orNothing<AppDrive | null | undefined>(
      this.apps.drive(driveId),
      undefined,
    );
    const drive = found ?? null;
    // Asked once each for this one look, and forgotten with it: whoever
    // loses access has lost it at the next.
    const mayRead = onceEach((id) => this.apps.mayRead(driveId, id));
    const typesIn = onceEach((id) => this.apps.typesIn(id));
    const [open, mine, isForAll] = drive
      ? await Promise.all([
          mayRead(bot.owner),
          mayRead(actor),
          this.apps.mayRead(driveId, null),
        ])
      : [false, false, false];
    const line = lineOf(row, drive?.name ?? (found === null ? GONE : AWAY));
    const [lying, changes, closedIn] = await Promise.all([
      // A vault has nothing to tick, and may hold thousands of documents.
      drive && mine && kind !== "VAULT"
        ? this.orNothing(typesIn(driveId), NOTHING_IN)
        : NOTHING_IN,
      drive && mine
        ? this.orNothing(this.changesOf(drive, line, typesIn), [])
        : [],
      open && !isForAll ? closedAmong(rooms, mayRead) : [],
    ]);
    const counts = new Map(lying);
    // One that is ticked and has nothing in the drive now stays ticked.
    for (const type of line.types) if (!counts.has(type)) counts.set(type, 0);
    const { here } = this;
    return {
      driveId,
      name: line.name,
      appName: appNameOf(
        drive?.editor ?? null,
        counts.keys(),
        kind,
        drive ? ownOf(here, drive)?.name : undefined,
      ),
      kind,
      open,
      gone: found === undefined ? null : found === null,
      // Even what a topic is called is for those who can open the vault.
      topics: mine ? line.topics : line.topics && [],
      types:
        kind === "VAULT"
          ? []
          : typesFor(
              mine ? (drive?.editor ?? null) : null,
              counts,
              here,
              (type) => line.types.includes(type),
            ),
      known:
        kind === "VAULT" ||
        line.types.every((type) => isKnownType(type) || isCleaned(here, type)),
      closedIn,
      changes,
      changesHidden: open && !mine,
      addedAt: added_at,
      addedByName: added_by_name,
    };
  }

  /** What the app lets bots change, as it is set for one. */
  private async changesOf(
    { id, editor }: AppDrive,
    line: AppLine,
    typesIn = (driveId: string) => this.apps.typesIn(driveId),
  ) {
    // A part of a vault is only for reading: see app-offers.ts.
    if (line.topics !== null) return [];
    const assistants = await assistantsIn(this.here, editor, async () =>
      line.kind === "VAULT" ? typesIn(id) : new Set<string>(line.types),
    );
    return assistants
      .flatMap(({ changes = [] }) => changes)
      .map((change) => {
        const { name, label, about } = change;
        const careful = change.careful || !!change.sign;
        const mode = modeOf(line.modes, change);
        return { name, label, about, careful, mode };
      });
  }

  /** Sets some; the others stay as they are. */
  async setChanges(
    db: IRelationalDb<BotsDB>,
    row: BotRow,
    { actor }: By,
    driveId: string,
    given: ReadonlyArray<{ name: string; mode: ChangeMode }>,
  ): Promise<void> {
    const drive = await this.apps.drive(driveId);
    if (!drive || !(await this.bothRead(drive, row, actor))) throw noApp();
    const lines = await appsOf(db, [row.id]);
    const before = lines.find((line) => line.drive_id === driveId);
    if (!before) throw noApp();
    const line = lineOf(before, drive.name);
    const offered = await this.changesOf(drive, line);
    const modes = new Map(Object.entries(line.modes));
    for (const { name, mode } of given) {
      const change = offered.find((one) => one.name === name);
      if (!change) {
        throw refused(
          `${drive.name} doesn't let bots change this any more.`,
          "INVALID",
        );
      }
      if (change.careful && mode === "DIRECT") {
        throw refused(
          `“${change.label}” always needs somebody's yes.`,
          "INVALID",
        );
      }
      const isMore =
        CHANGE_MODES.indexOf(mode) > CHANGE_MODES.indexOf(change.mode);
      if (isMore) assertRunsIt(row, actor);
      modes.set(name, mode);
    }
    // What the app doesn't offer any more is off, should it come back.
    const kept = [...modes].filter(([name, mode]) => {
      const isOffered = offered.some((one) => one.name === name);
      return isOffered && mode !== "OFF";
    });
    const changes = JSON.stringify(Object.fromEntries(kept));
    if (!(await setAppChanges(db, before, changes))) throw noApp();
  }

  /** What could be connected, or only one of them, with what is in it. */
  async choices(row: BotRow, { actor }: By, only?: string) {
    const drives =
      only === undefined
        ? await this.apps.drives()
        : [await this.apps.drive(only)].filter((drive) => drive !== null);
    const open = await mapped(drives, (drive) =>
      this.bothRead(drive, row, actor),
    );
    const lines = await appsOf(await this.deps.db(), [row.id]);
    const { here } = this;
    const choices = await mapped(
      drives.filter((_, at) => open[at]),
      async (drive) => {
        const { id: driveId, name, editor } = drive;
        const counts = await this.orNothing(
          this.apps.typesIn(driveId),
          new Map<string, number>(),
        );
        const vault = isVault(editor, counts);
        const before = lines.find((line) => line.drive_id === driveId);
        const line = before && lineOf(before, name);
        const types = vault
          ? []
          : typesFor(editor, counts, here, (type) =>
              line ? line.types.includes(type) : isKnownType(type),
            );
        const own = vault ? null : ownOf(here, drive);
        // Where there is nothing to tick, there is nothing to connect, unless
        // the app has tools of its own for what it keeps elsewhere.
        if (!vault && types.length === 0 && !own) return null;
        return {
          driveId,
          name,
          appName: appNameOf(
            editor,
            counts.keys(),
            vault ? "VAULT" : "RECORDS",
            own?.name,
          ),
          kind: vault ? ("VAULT" as const) : ("RECORDS" as const),
          known:
            vault ||
            types.every(
              ({ type }) => isKnownType(type) || isCleaned(here, type),
            ),
          about:
            own && types.length === 0
              ? own.about
              : aboutOf(counts, vault, here),
          topics: vault
            ? await this.orNothing(topicsOf(this.askAs(actor), driveId), [])
            : [],
          types,
        };
      },
    );
    return choices
      .filter((choice) => choice !== null)
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  private bothRead({ id }: AppDrive, row: BotRow, actor: string) {
    const both = [...new Set([actor, row.owner])];
    return allOf(both, (one) => this.apps.mayRead(id, one));
  }

  /** Connects a drive, or changes what is read of it. */
  async set(
    db: IRelationalDb<BotsDB>,
    row: BotRow,
    { actor, state }: By,
    given: {
      driveId: string;
      topics: readonly string[] | null;
      types: readonly string[] | null;
    },
    at: string,
  ): Promise<void> {
    const drive = await this.apps.drive(given.driveId);
    // One that isn't there is told like one that they can't open.
    if (!drive || !(await this.bothRead(drive, row, actor))) throw noApp();
    const lines = await appsOf(db, [row.id]);
    const before = lines.find((line) => line.drive_id === drive.id);
    if (!before && lines.length >= MAX_APPS) {
      throw refused(`A bot reads at most ${MAX_APPS} apps.`, "TOO_MANY");
    }
    const counts = await this.apps.typesIn(drive.id);
    const vault = isVault(drive.editor, counts);
    const kind = vault ? "VAULT" : "RECORDS";
    const { topics, types } = vault
      ? { topics: checkedTopics(given.topics), types: [] }
      : {
          topics: null,
          types: checkedTypes(given.types, drive, counts, before, this.here),
        };
    const was = before && lineOf(before, drive.name);
    const isLess =
      was?.kind === kind &&
      types.every((type) => was.types.includes(type)) &&
      (was.topics === null ||
        (topics?.every((topic) => was.topics?.includes(topic)) ?? false));
    if (!isLess) assertRunsIt(row, actor);
    await putApp(db, {
      bot_id: row.id,
      drive_id: drive.id,
      kind,
      topics: topics && JSON.stringify(topics),
      types: JSON.stringify(types),
      changes: "{}",
      added_at: at,
      added_by_name: state.members.find(({ id }) => id === actor)?.name ?? "",
    });
  }
}

function checkedTopics(given: readonly string[] | null): string[] | null {
  if (given === null) return null;
  // As they are: a topic is found by its exact name.
  const topics = [...new Set(given)].filter((topic) => topic.trim());
  if (topics.length === 0) {
    throw refused("Tick at least one topic, or all of the vault.", "INVALID");
  }
  if (topics.length > MAX_TOPICS) {
    throw refused(`Tick at most ${MAX_TOPICS} topics.`, "INVALID");
  }
  if (topics.join("").length > MAX_TOPICS_LENGTH) {
    throw refused("The names of these topics are too long.", "INVALID");
  }
  return topics;
}

function checkedTypes(
  given: readonly string[] | null,
  { editor }: AppDrive,
  counts: ReadonlyMap<string, number>,
  before: BotAppRow | undefined,
  here: readonly Assistant[],
): string[] {
  const offered = new Set(
    typesFor(editor, counts, here, () => false).map(({ type }) => type),
  );
  if (offered.size === 0 && ownOf(here, { editor })) return [];
  const known = before ? lineOf(before, "").types : [];
  // What isn't known has to be ticked by someone who was told so.
  const wanted = given ?? [...offered].filter(isKnownType);
  const types = [...new Set(wanted)];
  if (types.some((type) => !offered.has(type) && !known.includes(type))) {
    throw refused("A bot can't read all of these kinds.", "INVALID");
  }
  if (types.length === 0) {
    throw refused("Tick at least one kind that the bot may read.", "INVALID");
  }
  return types;
}
