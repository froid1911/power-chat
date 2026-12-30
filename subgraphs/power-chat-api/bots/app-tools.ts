/**
 * What a bot can do with other apps, as the AI is told of it: look for notes
 * in vaults, and for records in all others. What is allowed isn't decided
 * here but by the door.
 */
import type { BotTool } from "../bot-ai/types.js";
import {
  type AppDoc,
  type AppDoor,
  type AppLine,
  type AppsDeps,
  type AskVault,
  told,
} from "./apps.js";
import { AppOffers, FROM_AN_APP } from "./app-offers.js";
import { placesIn } from "./cites.js";
import { oneOf, typeName } from "./known-apps.js";
import { shortTime } from "./prompt.js";
import {
  fitted,
  kindNamed,
  matching,
  openRecords,
  recordsIn,
  type RecordsOfApps,
} from "./records.js";
import {
  hasSources,
  SOURCE,
  type Source,
  sourcesIn,
  sourcesWith,
} from "./sources.js";
import { asked, schema, textIn } from "./tool-input.js";
import {
  changed,
  contestedBy,
  type Found,
  type Linked,
  notesOf,
  noteWithLinks,
  searched,
} from "./vault.js";

const HITS = 6;
const HITS_WITH_TEXT = 3;
const TEXT_OF_A_HIT = 2_000;
const TEXT_OF_ONE = 12_000;
const RECORDS = 30;
/** Of all records in a list together; each gets its share. */
const TEXT_OF_A_LIST = 16_000;
const CHANGES = 20;
const SOURCES = 20;
const DAY_MS = 24 * 60 * 60_000;

const cutAt = (text: string, most: number) =>
  text.length > most ? `${text.slice(0, most)}… (longer than this)` : text;
const answer = (lines: readonly object[]) =>
  [FROM_AN_APP, ...lines.map((line) => JSON.stringify(line))].join("\n");
const listOf = (names: readonly string[]) =>
  names.map((name) => JSON.stringify(name)).join(", ");

export class AppTools {
  /** What the apps bring along themselves. */
  readonly offers: AppOffers;
  /** Their documents, without what they keep from AI. */
  private readonly apps: RecordsOfApps;

  constructor(
    private readonly door: AppDoor,
    apps: ConstructorParameters<typeof AppOffers>[1],
    private readonly now: () => number,
    people: ConstructorParameters<typeof AppOffers>[3],
    proposing: ConstructorParameters<typeof AppOffers>[4] = null,
  ) {
    this.offers = new AppOffers(door, apps, now, people, proposing);
    this.apps = this.offers;
  }

  /** Some have nothing to list, only tools of their own. */
  private get withRecords(): AppLine[] {
    return this.door.linesOf("RECORDS").filter(({ types }) => types.length > 0);
  }

  /** Those that have an app, and no others. */
  tools(): BotTool[] {
    const vaults = this.door.linesOf("VAULT");
    const records = this.withRecords;
    const which = (lines: readonly AppLine[], what: string) => ({
      type: "string",
      description: `Which ${what}: ${listOf(lines.map(({ name }) => name))}${lines.length === 1 ? ". It can be left out" : ""}`,
    });
    const id = {
      type: "string",
      description: "The id that it has here, such as d3",
    };
    const tools: BotTool[] = [];
    if (vaults.length > 0) {
      const vault = which(vaults, "knowledge vault");
      const needed = vaults.length > 1 ? ["vault"] : [];
      tools.push(
        {
          name: "search_vault",
          description:
            "Finds notes in a knowledge vault by what they mean. Search in the vault's own language, which is English unless its titles say otherwise, even if you are asked in another. Before you say that there is nothing, search a second time with broader words. If a note has contestedBy, look at that first: say that they disagree, and cite both.",
          parameters: schema({ query: { type: "string" }, vault }, [
            "query",
            ...needed,
          ]),
          run: (args) => this.searchVault(args),
        },
        {
          name: "read_note",
          description:
            "Reads one note of a vault, with its topics and its links to others, or one source. A long source comes in pieces.",
          parameters: schema(
            {
              id,
              from: {
                type: "integer",
                description: "The letter of a long source to go on from",
              },
            },
            ["id"],
          ),
          run: (args) => this.readNote(args),
        },
        {
          name: "vault_changes",
          description:
            'Which notes were added to a vault or changed there, the newest first. For "latest", "new" and "last", which a search can\'t tell. Sources aren\'t in it.',
          parameters: schema(
            {
              vault,
              days: {
                type: "integer",
                minimum: 1,
                description: "Only of so many last days",
              },
            },
            needed,
          ),
          run: (args) => this.vaultChanges(args),
        },
      );
      if (vaults.some(hasSources)) {
        tools.push({
          name: "vault_sources",
          description:
            "The sources of a vault: the articles, meetings, papers and files that its notes were taken from. The one that was added last comes first, and it says how many there are. search_vault doesn't find them. Read one with read_note.",
          parameters: schema(
            {
              vault,
              words: {
                type: "string",
                description: "Only those with these words",
              },
            },
            needed,
          ),
          run: (args) => this.vaultSources(args),
        });
      }
    }
    if (records.length > 0) {
      const kinds = records.map(
        ({ name, types }) =>
          `in ${JSON.stringify(name)} ${types.map(typeName).join(", ")}`,
      );
      tools.push(
        {
          name: "find_records",
          description: `Finds records of other apps, with the short facts that each holds, such as its state, owner, next steps and dates, and says how many there are: ${kinds.join("; ")}. Without words, those that changed last come first. To count, compare or look for what is due, name the kind and leave out the words.`,
          parameters: schema(
            {
              app: which(records, "app"),
              kind: { type: "string", description: "Only this kind" },
              words: {
                type: "string",
                description: "Names or words that are in it",
              },
            },
            records.length > 1 ? ["app"] : [],
          ),
          run: (args) => this.findRecords(args),
        },
        {
          name: "read_record",
          description: "Reads all of one record that find_records found.",
          parameters: schema({ id }, ["id"]),
          run: (args) => this.readRecord(args),
        },
      );
    }
    return tools;
  }

  private show(
    line: AppLine,
    { documentId, type, title }: Pick<AppDoc, "documentId" | "type" | "title">,
    how: "READ" | "TITLE" = "READ",
  ): string {
    const { driveId, name: appName } = line;
    return this.door.show({ documentId, type, title, driveId, appName }, how);
  }

  // ── vaults ──────────────────────────────────────────────────────────────

  /** Links to notes that everybody here may read. */
  private linked(
    line: AppLine,
    links: readonly Linked[],
    open: ReadonlySet<string>,
  ) {
    return links
      .filter(({ doc }) => open.has(doc.documentId))
      .map(({ doc, how, reason }) => ({
        id: this.show(line, doc, "TITLE"),
        title: doc.title,
        how,
        ...(reason ? { why: cutAt(reason, 300) } : {}),
      }));
  }

  private async searchVault(args: unknown) {
    const query = textIn(args, "query");
    if (!query) throw told("Say what you look for");
    const named = this.door.lineNamed("VAULT", textIn(args, "vault"));
    const doing = `searches ${named.name}`;
    return this.door.enter(named, doing, async ({ line, ask, openOf }) => {
      const { by, hits: all } = await searched(ask, line, query);
      const may = await openOf(all.map(({ documentId }) => documentId));
      const hits = all.filter((h) => may.has(h.documentId)).slice(0, HITS);
      if (hits.length === 0) {
        return "Nothing was found. Try once more with broader or other words, in the vault's language.";
      }
      // What was looked for comes first, then what speaks against it.
      for (const hit of hits) this.show(line, hit);
      const contested = await contestedBy(
        ask,
        line,
        hits.map(({ documentId }) => documentId),
      );
      const others = await openOf(
        [...contested.values()].flat().map(({ doc }) => doc.documentId),
      );
      const lines = hits.map((hit, at) => {
        const against = this.linked(
          line,
          contested.get(hit.documentId) ?? [],
          others,
        );
        return {
          ...this.about(line, hit),
          ...(hit.description ? { description: hit.description } : {}),
          ...(at < HITS_WITH_TEXT && hit.text
            ? { text: cutAt(hit.text, TEXT_OF_A_HIT) }
            : {}),
          ...(against.length > 0 ? { contestedBy: against } : {}),
        };
      });
      const how =
        by === "WORDS"
          ? "\nThis time only words were compared, not what they mean."
          : "";
      return `${answer(lines)}${how}`;
    });
  }

  private about(line: AppLine, note: Found) {
    return {
      id: this.show(line, note),
      title: note.title,
      kind: oneOf(note.type),
      ...(note.status ? { status: note.status.toLowerCase() } : {}),
    };
  }

  private async readNote(args: unknown) {
    const { doc, line: named } = this.door.docNamed(
      "VAULT",
      textIn(args, "id") ?? "",
    );
    if (doc.type === SOURCE) return this.readSource(named, doc, args);
    const doing = `reads a note in ${named.name}`;
    return this.door.enter(named, doing, async ({ line, ask, openOf }) => {
      const { documentId } = doc;
      const got = (await openOf([documentId])).has(documentId)
        ? await noteWithLinks(ask, line, documentId)
        : null;
      if (!got) throw told("That note isn't there any more");
      const { note, links } = got;
      const open = await openOf(links.map((link) => link.doc.documentId));
      return answer([
        {
          ...this.about(line, note),
          ...(note.topics.length > 0 ? { topics: note.topics } : {}),
          changed: shortTime(note.changedAt),
          ...(note.description ? { description: note.description } : {}),
          text: cutAt(note.text, TEXT_OF_ONE),
          links: this.linked(line, links, open),
        },
      ]);
    });
  }

  private async vaultChanges(args: unknown) {
    const named = this.door.lineNamed("VAULT", textIn(args, "vault"));
    const days = Number(asked(args).days);
    const since =
      Number.isFinite(days) && days >= 1
        ? new Date(this.now() - Math.min(days, 3_650) * DAY_MS).toISOString()
        : null;
    const doing = `looks for what is new in ${named.name}`;
    return this.door.enter(named, doing, async ({ line, ask, openOf }) => {
      const all = await changed(ask, line, since);
      const may = await openOf(all.map(({ documentId }) => documentId));
      const notes = all
        .filter(({ documentId }) => may.has(documentId))
        .slice(0, CHANGES);
      if (notes.length === 0) return "Nothing changed there in that time.";
      return answer(
        notes.map((note) => ({
          ...this.about(line, note),
          ...(note.addedAt ? { added: shortTime(note.addedAt) } : {}),
          changed: shortTime(note.changedAt),
          ...(note.description
            ? { description: cutAt(note.description, 300) }
            : {}),
        })),
      );
    });
  }

  private aboutSource(line: AppLine, source: Source) {
    const { form, status, addedAt, addedBy, author, url, publishedAt } = source;
    return {
      id: this.show(line, source),
      title: source.title,
      kind: oneOf(source.type),
      ...(form ? { form } : {}),
      ...(status ? { status } : {}),
      added: shortTime(addedAt),
      ...(addedBy ? { "added by": addedBy } : {}),
      ...(author ? { author } : {}),
      ...(publishedAt ? { published: shortTime(publishedAt) } : {}),
      ...(url ? { address: url } : {}),
      "notes taken from it": source.notes,
    };
  }

  private async vaultSources(args: unknown) {
    const named = this.door.lineNamed("VAULT", textIn(args, "vault"));
    const words = textIn(args, "words");
    const doing = `looks at the sources of ${named.name}`;
    return this.door.enter(named, doing, async ({ line, openOf }) => {
      if (!hasSources(line)) {
        throw told(
          "Only some topics of this vault are open to you, and sources have none",
        );
      }
      const all = await sourcesIn(this.apps, line);
      const may = await openOf(all.map(({ documentId }) => documentId));
      const open = all.filter(({ documentId }) => may.has(documentId));
      const sources = words ? sourcesWith(open, words) : open;
      if (sources.length === 0) {
        return words
          ? "No source has these words. Try others, or none to see the newest."
          : "There are no sources in it.";
      }
      const shown = sources.slice(0, SOURCES).map((source) => ({
        ...this.aboutSource(line, source),
        ...(source.description
          ? { description: cutAt(source.description, 300) }
          : {}),
      }));
      return `${answer(shown)}\nThere ${sources.length === 1 ? "is 1" : `are ${sources.length}`} in all${sources.length > SOURCES ? `, and these are the first ${SOURCES}` : ""}.`;
    });
  }

  private readSource(
    named: AppLine,
    { documentId }: AppDoc,
    args: unknown,
  ): Promise<{ text: string }> {
    const doing = `reads a source in ${named.name}`;
    return this.door.enter(named, doing, async ({ line, openOf }) => {
      const source = (await openOf([documentId])).has(documentId)
        ? (await sourcesIn(this.apps, line)).find(
            (one) => one.documentId === documentId,
          )
        : null;
      if (!source) throw told("That source isn't there any more");
      const { description, text } = source;
      const from = Number(asked(args).from);
      const start = from > 0 && from < text.length ? Math.floor(from) : 0;
      const end = start + TEXT_OF_ONE;
      return answer([
        {
          ...this.aboutSource(line, source),
          ...(description ? { description } : {}),
          text: text.slice(start, end),
          ...(end < text.length
            ? { more: `It has ${text.length} letters. Go on from ${end}.` }
            : {}),
        },
      ]);
    });
  }

  // ── all other apps ──────────────────────────────────────────────────────

  private async findRecords(args: unknown) {
    const app = textIn(args, "app");
    const [only, ...others] = this.withRecords;
    const named =
      app === null && only && others.length === 0
        ? only
        : this.door.lineNamed("RECORDS", app);
    const kind = textIn(args, "kind");
    const words = textIn(args, "words");
    const doing = `looks through ${named.name}`;
    return this.door.enter(named, doing, async ({ line, openOf }) => {
      const type = kind === null ? null : kindNamed(line, kind);
      if (type === undefined) {
        throw told(
          `It has these kinds: ${line.types.map(typeName).join(", ")}`,
        );
      }
      const open = await openRecords(this.apps, line, openOf);
      const records = matching(
        open.filter((record) => type === null || record.type === type),
        words,
      );
      if (records.length === 0) {
        if (words) {
          return "Nothing was found. Try other words, or none to see what there is.";
        }
        return open.length > 0
          ? "There is nothing of this kind in it that you can read, but there is of other kinds."
          : "There is nothing in it that you can read.";
      }
      const first = records.slice(0, RECORDS);
      const each = Math.min(TEXT_OF_ONE, TEXT_OF_A_LIST / first.length);
      const shown = first.map((record) => ({
        id: this.show(line, record),
        name: record.title,
        kind: oneOf(record.type),
        changed: shortTime(record.changedAt),
        holds: fitted(record.view, each),
      }));
      return `${answer(shown)}\nThere ${records.length === 1 ? "is 1" : `are ${records.length}`} in all${records.length > RECORDS ? `, and these are the first ${RECORDS}` : ""}.`;
    });
  }

  private async readRecord(args: unknown) {
    const { doc, line: named } = this.door.docNamed(
      "RECORDS",
      textIn(args, "id") ?? "",
    );
    const doing = `reads in ${named.name}`;
    return this.door.enter(named, doing, async ({ line, openOf }) => {
      const { documentId, type } = doc;
      const record = (await openRecords(this.apps, line, openOf)).find(
        (one) => one.documentId === documentId,
      );
      if (!record) throw told("That record isn't there any more");
      const { title, view, changedAt } = record;
      return `${answer([
        {
          id: this.show(line, record),
          name: title,
          kind: oneOf(type),
          changed: shortTime(changedAt),
        },
      ])}\n${cutAt(JSON.stringify(view), TEXT_OF_ONE)}`;
    });
  }

  // ── earlier answers ─────────────────────────────────────────────────────

  /** Learns the documents that these texts lead to, if they are open here. */
  recall(texts: readonly string[]): Promise<void> {
    return this.door.recall(texts.flatMap(placesIn), (line, ids, ask) =>
      this.titlesOf(line, ids, ask),
    );
  }

  private async titlesOf(
    line: AppLine,
    ids: readonly string[],
    ask: AskVault,
  ): Promise<Array<Pick<AppDoc, "documentId" | "type" | "title">>> {
    if (line.kind === "VAULT") {
      const notes = await notesOf(ask, line, ids);
      if (notes.length === ids.length) return notes;
      const sources = await sourcesIn(this.apps, line);
      return [
        ...notes,
        ...sources.filter(({ documentId }) => ids.includes(documentId)),
      ];
    }
    const records = await recordsIn(this.apps, line);
    return records.filter(({ documentId }) => ids.includes(documentId));
  }
}
