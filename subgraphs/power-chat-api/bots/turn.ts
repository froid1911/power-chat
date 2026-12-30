/**
 * One question in the hands of a bot: what it reads for it, and what it has
 * made so far. All that the AI gets to see goes through `note`, and nothing
 * gets there that isn't within reach at that moment.
 */
import { withCardDetails } from "../../../editors/power-chat/lib/webhook-card.js";
import { kindOf } from "../../../editors/power-chat/lib/file-kinds.js";
import {
  type AttachmentDto,
  blockedFileTypes,
  extensionOf,
  maxFileBytes,
  plainName,
} from "../attachments.js";
import { isEmoji } from "../voice.js";
import { pictureIn } from "../page.js";
import { hasArrived, isWebhookAuthor } from "../webhook-author.js";
import type { ServerState } from "../permissions.js";
import type { BotTool, Part, PictureResult } from "../bot-ai/types.js";
import type { AppDoor, AppsDeps, DoorMemory } from "./apps.js";
import { catchUp } from "./catching.js";
import { AppTools } from "./app-tools.js";
import { isBotMember, isHeldId } from "./author.js";
import {
  type Chart,
  chartsAsWords,
  inMessage,
  MOST_CHARTS,
} from "./chart-place.js";
import { CHART_INPUT, chartFrom } from "./chart.js";
import type { Draft, ProposingDeps } from "./changes-tool.js";
import { asMarks, changesIn, withStands } from "./cites.js";
import { JobTool, type JobToolDeps } from "./jobs-tool.js";
import type { LastTime } from "./kinds.js";
import type { ReadFile, ReadMessage } from "./message.js";
import { guideFor } from "./page-guide.js";
import { questionFor, rulesFor, SAID_BY_PEOPLE, shortTime } from "./prompt.js";
import { isWithin, type Reach } from "./reach.js";
import type { BotRow } from "./store.js";
import { asReferences, isMereThanks, linkedIn } from "./text.js";
import { asked, schema, textIn } from "./tool-input.js";

export const MOST_FILES = 10;
const MOST_REACTIONS = 3;
const MOST_PICTURES = 2;
const LAST_MESSAGES = 30;
const MOST_A_PAGE = 50;
const MOST_FOUND = 20;
export const MOST_IN_CHAIN = 8;
const MOST_LINKED = 40;
const MOST_LOOKED_AT = 4;
const MOST_TEXT = 60_000;
const MOST_PICTURE_BYTES = 5 * 1024 * 1024;
const MOST_PDF_BYTES = 20 * 1024 * 1024;
const MOST_MADE_BYTES = 1024 * 1024;

export type MadeFile = {
  fileName: string;
  mimeType: string;
  bytes: Uint8Array;
  width?: number;
  height?: number;
};

export type PageOf = {
  /** The chat of the channel, or the conversation itself. */
  serverId: string;
  channelId: string;
  /** Nothing older than this; null for all. */
  since: string | null;
  limit: number;
  before?: Pick<ReadMessage, "createdAt" | "id">;
  after?: ReadMessage;
};

/**
 * What the work rests on, for after a restart: of each channel how far back
 * it read there, and what it asked other apps.
 */
export type Memory = {
  channels: Array<{ serverId: string; channelId: string; since: string }>;
  apps: DoorMemory;
};

/** What a turn needs from the rest of the world. */
export type TurnDeps = {
  /** The way to other apps, and what has to be asked behind it. */
  door: AppDoor;
  apps: Pick<
    AppsDeps,
    "drive" | "typesIn" | "documentsIn" | "records" | "mayWrite"
  >;
  /** What the bot may read for this question, right now. */
  reach(): Promise<{ state: ServerState; reach: Reach }>;
  find(ids: string[]): Promise<ReadMessage[]>;
  /** A part of a channel or a conversation, the oldest first. */
  page(of: PageOf): Promise<ReadMessage[]>;
  /** When the asker wrote, newest first. */
  times(what: {
    serverId: string;
    channels: Reach;
    authorId: string;
    since: string;
    before: string;
  }): Promise<string[]>;
  /** The best first. */
  search(what: {
    serverId: string;
    channels: Reach;
    words: string[];
    from: string | null;
    limit: number;
  }): Promise<ReadMessage[]>;
  bytesOf(
    message: ReadMessage,
    file: ReadFile,
    most?: number,
  ): Promise<Uint8Array>;
  /** Puts it on a message, or null where nothing is posted. */
  react: ((message: ReadMessage, emoji: string) => Promise<void>) | null;
  /** For proposing standing jobs; null where it is only tried out. */
  jobs: Pick<JobToolDeps, "known" | "mayRepeat" | "idOf"> | null;
  /** For proposing changes in other apps. */
  changes: Pick<ProposingDeps, "isTrial" | "askerId" | "idOf"> & {
    /** How the changes with these ids stand, in a few words. */
    stands(
      ids: string[],
      isOpen: (driveId: string) => Promise<boolean>,
    ): Promise<ReadonlyMap<string, string>>;
  };
  /** Keeps a file at once, for a task; null while it is none. */
  keep(): ((file: MadeFile) => Promise<void>) | null;
  /** The names of the files that a task has already. */
  kept(): Promise<string[]>;
  /** The bytes of a file that a task made. */
  bytesOfOwn(file: AttachmentDto): Promise<Uint8Array>;
  /** Null when it makes no pictures. */
  picture:
    | ((prompt: string, signal: AbortSignal) => Promise<PictureResult>)
    | null;
};

export type TurnOf = {
  bot: BotRow;
  chatName: string;
  now: number;
  asker: string;
  /** The channel or conversation it is asked in; null to try it out. */
  place: { id: string; kind: "CHANNEL" | "DIRECT" | "GROUP" } | null;
  question: ReadMessage | null;
  /** What was asked, where there is no message. */
  text: string;
  /** Set for a standing job. */
  job: { title: string; last: LastTime | null } | null;
  /** Its tools for longer work, where it may do that. */
  longer: readonly BotTool[];
};

const TEXT_TYPES: Record<string, string> = {
  md: "text/markdown",
  txt: "text/plain",
  csv: "text/csv",
  tsv: "text/tab-separated-values",
  json: "application/json",
  xml: "application/xml",
  yaml: "application/yaml",
  yml: "application/yaml",
  html: "text/html",
  svg: "image/svg+xml",
  ics: "text/calendar",
};
const PICTURE_ENDS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
};

/** The name of a picture without its ending; null for other files. */
const paintedAs = (fileName: string) =>
  /^(.*)\.(?:png|jpg|webp|gif)$/.exec(fileName.toLowerCase())?.[1] ?? null;

/**
 * Where a file goes among those with these names: in place of its namesake,
 * or at the end. Once all places are taken, a picture may also replace the
 * one that it was painted anew for, whose kind can differ. Null: no room.
 */
export function placeFor(
  fileName: string,
  names: readonly string[],
): number | null {
  const same = names.findIndex(
    (name) => name.toLowerCase() === fileName.toLowerCase(),
  );
  if (same >= 0) return same;
  if (names.length < MOST_FILES) return names.length;
  const painted = paintedAs(fileName);
  const before =
    painted === null
      ? -1
      : names.findIndex((name) => paintedAs(name) === painted);
  return before >= 0 ? before : null;
}

/** A name without folders and other surprises. */
export const fileNamed = (name: string) => {
  const plain = plainName(name)
    .replace(/[\p{C}/\\:*?"<>|]+/gu, "-")
    .replace(/^[.\s-]+|[.\s]+$/g, "");
  // A long one keeps its ending, which says what kind of file it is.
  const end = /\.\w{1,10}$/.exec(plain)?.[0] ?? "";
  return (
    plain
      .slice(0, plain.length - end.length)
      .slice(0, 120 - end.length)
      // Not half of an emoji.
      .replace(/[\uD800-\uDBFF]$/, "") + end
  );
};

export class Turn {
  readonly files: MadeFile[] = [];
  readonly reactions: string[] = [];
  readonly charts: Chart[] = [];
  /** What people said to a task while it was under way. */
  private readonly heard: string[] = [];
  silent: string | null = null;
  private pictures = 0;
  /** What it was told to do, by the question and by its instructions. */
  private asking: string[] = [];
  /** By the short id that the AI knows it by. Nothing else can be named. */
  private readonly seen = new Map<string, ReadMessage>();
  private readonly known = new Map<string, string>();
  private readonly filesSeen = new Map<
    string,
    { message: ReadMessage; file: ReadFile }
  >();
  /** What a task made before a restart, by the id that the AI has. */
  private readonly own = new Map<string, AttachmentDto>();
  private before: Memory["channels"] = [];
  /** All that it read, but the question. */
  private readonly counted = new Set<string>();
  private readonly apps: AppTools;
  readonly jobs: JobTool;
  /** The messages that the question replies to. */
  private readonly chain = new Set<string>();
  /** What the AI can do. An app can add to it while the answer is made. */
  private list: BotTool[] | null = null;

  constructor(
    protected readonly deps: TurnDeps,
    protected readonly of: TurnOf,
  ) {
    this.apps = new AppTools(
      deps.door,
      deps.apps,
      () => of.now,
      async () => {
        const { members } = (await deps.reach()).state;
        return new Map(members.map(({ id, name }) => [id.toLowerCase(), name]));
      },
      {
        ...deps.changes,
        asked: of.job ? null : (of.question?.content ?? null),
      },
    );
    this.jobs = new JobTool({
      known: null,
      mayRepeat: () => Promise.resolve(true),
      idOf: (name) => name,
      ...deps.jobs,
      now: of.now,
      saidAt: of.question?.createdAt ?? new Date(of.now).toISOString(),
      said: () => this.saidHere(),
    });
  }

  get door(): AppDoor {
    return this.deps.door;
  }
  /** What it proposes to change, each with a card under the answer. */
  get changes(): readonly Draft[] {
    return this.apps.offers.drafts?.all ?? [];
  }
  /** All cards for under the answer. */
  get links(): string {
    return [this.jobs.links, this.apps.offers.drafts?.links]
      .filter(Boolean)
      .join("\n");
  }
  get read(): number {
    return this.counted.size;
  }

  /**
   * Whether all that the work rests on may still be read, to look at it once
   * more before anything is shown. A message that was only deleted meanwhile
   * was read rightly.
   */
  mayStillRead(reach: Reach): boolean {
    return (
      [...this.seen.values()].every((read) =>
        this.mayRead({ ...read, deleted: false }, reach),
      ) &&
      this.before.every(({ since: createdAt, ...at }) =>
        this.mayRead({ ...at, createdAt, deleted: false }, reach),
      )
    );
  }

  /** The same, by what may be read at this moment. */
  async maySayNow(): Promise<boolean> {
    return this.mayStillRead((await this.deps.reach()).reach);
  }

  memory(): Memory {
    const oldest = new Map<string, Memory["channels"][number]>();
    for (const at of this.before) {
      const known = oldest.get(at.channelId);
      if (!known || at.since < known.since) oldest.set(at.channelId, at);
    }
    for (const { serverId, channelId, createdAt } of this.seen.values()) {
      const known = oldest.get(channelId);
      if (known && known.since <= createdAt) continue;
      oldest.set(channelId, { serverId, channelId, since: createdAt });
    }
    return { channels: [...oldest.values()], apps: this.door.memory() };
  }
  remember({ channels, apps }: Memory): void {
    this.before = channels;
    this.door.remember(apps);
  }

  /** The message that an id stands for, of those that it was shown. */
  named(id: string): ReadMessage | undefined {
    return this.seen.get(id) ?? this.seen.get(this.known.get(id) ?? "");
  }

  /**
   * What the asker said here, or agreed to: the bot's own words as well, but
   * not those that strangers may have had it write.
   */
  private saidHere(): string[] {
    const { question, place, bot } = this.of;
    const here = [...this.seen.values()].filter(
      ({ id, authorId, channelId }) =>
        channelId === place?.id &&
        !isHeldId(id) &&
        (authorId === question?.authorId ||
          authorId === `bot:${bot.id}` ||
          this.chain.has(id)),
    );
    return [...here.map(({ content }) => content), ...this.heard];
  }

  /** Where a channel's messages belong: a conversation is a place of its own. */
  private serverOf(channelId: string): string {
    const { place, bot } = this.of;
    return place && place.kind !== "CHANNEL" && place.id === channelId
      ? place.id
      : bot.server_id;
  }

  /** Whether the bot may read this for the question at hand. */
  mayRead(
    message: Pick<
      ReadMessage,
      "serverId" | "channelId" | "createdAt" | "deleted"
    >,
    reach: Reach,
  ): boolean {
    const { place, bot } = this.of;
    if (place && message.serverId === place.id) {
      if (place.kind === "DIRECT") return !message.deleted;
      if (place.kind === "GROUP") return isWithin(reach, place.id, message);
    }
    return isWithin(reach, bot.server_id, message);
  }

  /** What may be read of these, as the AI gets it, each on a line. */
  protected async note(
    messages: readonly ReadMessage[],
    reach: Reach,
    state: ServerState,
    withChannel = false,
  ): Promise<string[]> {
    const lines = await this.linesOf(messages, reach, state, withChannel);
    this.count(messages.filter((message) => this.mayRead(message, reach)));
    return lines;
  }

  private count(messages: readonly ReadMessage[]): void {
    for (const { id } of messages) {
      if (id !== this.of.question?.id) this.counted.add(id);
    }
  }

  /** Only the lines: where not all of them reach the AI, whoever asks counts. */
  private async linesOf(
    messages: readonly ReadMessage[],
    reach: Reach,
    state: ServerState,
    withChannel: boolean,
  ): Promise<string[]> {
    const readable = messages.filter((message) => this.mayRead(message, reach));
    for (const message of readable) this.idOf(message);
    // A card contains only plain words. Its quotes cannot name app documents or chat messages.
    const words = readable.map(({ content }) => withCardDetails(content));
    const markdown = readable.map(({ content }, i) =>
      words[i] === content ? content : "",
    );
    await this.learnLinks(markdown, reach);
    const texts = await this.earlier(markdown);
    return readable.map((message, at) => {
      const id = this.idOf(message);
      const channel = state.channels.find((c) => c.id === message.channelId);
      const replyTo = message.replyToId && this.known.get(message.replyToId);
      return JSON.stringify({
        id,
        ...(withChannel
          ? { channel: channel ? `#${channel.name}` : "this conversation" }
          : {}),
        from: this.fromOf(message),
        at: shortTime(message.createdAt),
        ...(replyTo ? { replyTo } : {}),
        text: markdown[at]
          ? asReferences(texts[at], (one) => this.known.get(one))
          : words[at],
        ...(message.attachments.length > 0
          ? { files: message.attachments.map((f) => this.fileOf(message, f)) }
          : {}),
      });
    });
  }

  /** What was said before, naming documents of apps as the AI does now. */
  async earlier(said: readonly string[]): Promise<string[]> {
    const { door } = this.deps;
    const stands = await this.deps.changes.stands(
      said.flatMap(changesIn),
      (driveId) => door.isWholeAt(driveId),
    );
    const texts = said.map((text) =>
      withStands(chartsAsWords(text), (id) => stands.get(id)),
    );
    await this.apps.recall(texts);
    return texts.map((text) =>
      door.marked(asMarks(text, (...of) => door.idAt(...of), door.moments)),
    );
  }

  /** What people said later counts as asked for, too. */
  hears(texts: readonly string[]): void {
    this.asking.push(...texts.map(wordsOf));
    this.heard.push(...texts);
  }

  /** The same for what it noted in a task, with ids for messages, too. */
  async noted(texts: readonly string[]): Promise<string[]> {
    const { reach } = await this.deps.reach();
    await this.learnLinks(texts, reach);
    return (await this.earlier(texts)).map((text) =>
      asReferences(text, (one) => this.known.get(one)),
    );
  }

  /** What it made before a restart, as the AI can open it again. */
  ownFiles(files: readonly AttachmentDto[]) {
    return files.map((file) => {
      const id = `o${this.own.size + 1}`;
      this.own.set(id, file);
      return { fileId: id, name: file.fileName };
    });
  }

  /** Gives the messages that these link to an id, too, if it may read them. */
  private async learnLinks(
    texts: readonly string[],
    reach: Reach,
  ): Promise<void> {
    const ids = texts.flatMap(linkedIn).filter((id) => !this.known.has(id));
    if (ids.length === 0) return;
    const linked = await this.deps.find([...new Set(ids)].slice(-MOST_LINKED));
    for (const message of linked) {
      if (this.mayRead(message, reach)) this.idOf(message);
    }
  }

  private fromOf({ id, authorId, authorName }: ReadMessage): string {
    if (hasArrived(id)) return `${authorName} (sent to it by others)`;
    if (authorId === `bot:${this.of.bot.id}`) return `${authorName} (you)`;
    if (isBotMember(authorId)) return `${authorName} (a bot)`;
    return isWebhookAuthor(authorId) ? `${authorName} (a service)` : authorName;
  }

  private idOf(message: ReadMessage): string {
    let id = this.known.get(message.id);
    if (!id) {
      id = `m${this.known.size + 1}`;
      this.known.set(message.id, id);
    }
    this.seen.set(id, message);
    return id;
  }

  private fileOf(message: ReadMessage, file: ReadFile) {
    let id = [...this.filesSeen].find(
      ([, seen]) => seen.file.id === file.id && seen.message.id === message.id,
    )?.[0];
    if (!id) {
      id = `f${this.filesSeen.size + 1}`;
      this.filesSeen.set(id, { message, file });
    }
    return {
      id,
      name: file.fileName,
      type: file.mimeType,
      bytes: file.sizeBytes,
    };
  }

  // ── the question ────────────────────────────────────────────────────────

  /** All that goes along with the question. */
  async begin(more = ""): Promise<{ system: string; parts: Part[] }> {
    const { bot, chatName, now, asker, place, question, text, job } = this.of;
    const { state, reach } = await this.deps.reach();
    await this.apps.offers.begin();
    const older = question || job ? await this.lastBefore(question, reach) : [];
    const chain: ReadMessage[] = [];
    let next = question?.replyToId;
    while (next && chain.length < MOST_IN_CHAIN) {
      const message = (await this.deps.find([next])).at(0);
      if (!message || !this.mayRead(message, reach)) break;
      chain.unshift(message);
      this.chain.add(message.id);
      next = message.replyToId;
    }
    const heard = this.asking;
    this.asking = [
      ...heard,
      text,
      ...[question, ...chain.filter((one) => !isByStrangers(one))].map(
        (message) => message?.content ?? "",
      ),
      bot.instructions,
    ].map(wordsOf);
    const looks = [...(question ? [question] : []), ...chain.slice(-1)];
    const before = await this.note(older, reach, state);
    const replied = await this.note(chain, reach, state);
    const channel = state.channels.find((c) => c.id === place?.id);
    const written = questionFor({
      now,
      asker,
      place: place?.kind === "CHANNEL" ? (channel?.name ?? "") : null,
      isGroup: place?.kind === "GROUP",
      channels: state.channels
        .filter(({ id }) => reach.has(id))
        .map(({ name }) => name),
      before,
      chain: replied,
      question: question
        ? ((await this.note([question], reach, state)).at(0) ?? "")
        : JSON.stringify({ from: asker, text }),
      job,
      jobs: job ? null : await this.jobs.standing(),
      hasTools: bot.uses_tools,
    });
    const tools = new Set(this.tools().map(({ name }) => name));
    // Without tools it can do nothing of what apps offer.
    const { guides, mayChange, notHere } = bot.uses_tools
      ? this.apps.offers
      : {};
    return {
      system: rulesFor({ bot, chatName, tools, guides, mayChange, notHere }),
      parts: [
        { type: "text", text: more ? `${written}\n\n${more}` : written },
        ...(await this.picturesOf(looks, reach)),
      ],
    };
  }

  /** The last messages where it is asked, before one or before now. */
  protected lastBefore(
    before: ReadMessage | null,
    reach: Reach,
  ): Promise<ReadMessage[]> {
    const { place } = this.of;
    if (!place) return Promise.resolve([]);
    return this.deps.page({
      serverId: this.serverOf(place.id),
      channelId: place.id,
      since: reach.get(place.id) ?? null,
      limit: LAST_MESSAGES,
      ...(before ? { before } : {}),
    });
  }

  private async picturesOf(
    messages: readonly ReadMessage[],
    reach: Reach,
  ): Promise<Part[]> {
    if (!this.of.bot.reads_pictures) return [];
    const pictures: Part[] = [];
    for (const message of messages) {
      if (!this.mayRead(message, reach)) continue;
      for (const file of message.attachments) {
        if (pictures.length >= MOST_LOOKED_AT) return pictures;
        if (!isPicture(file) || file.sizeBytes > MOST_PICTURE_BYTES) continue;
        const bytes = await this.deps
          .bytesOf(message, file, MOST_PICTURE_BYTES)
          .catch(() => undefined);
        const facts = bytes && pictureIn(Buffer.from(bytes));
        if (bytes && facts) {
          pictures.push({ type: "picture", mimeType: facts.mime, bytes });
        }
      }
    }
    return pictures;
  }

  // ── the tools ───────────────────────────────────────────────────────────

  /** Always the same list, so that what comes to it later is there. */
  tools(): BotTool[] {
    // Some models on people's own computers can't use any.
    if (!this.of.bot.uses_tools) return [];
    if (!this.list) {
      this.list = this.ownTools();
      this.apps.offers.addTo(this.list);
    }
    return this.list;
  }

  protected ownTools(): BotTool[] {
    const id = (what: string) => ({
      type: "string",
      description: `${what}, such as m12`,
    });
    const channel = {
      type: "string",
      description: "The name of one of the channels you can read",
    };
    return [
      {
        name: "read_messages",
        description:
          "Reads messages of a channel, or of this conversation: the last ones, those before one, or those around one.",
        parameters: schema({
          channel,
          before: id("Older ones than this message"),
          around: id(
            "The ones before and after this message. For one that someone links to, too",
          ),
          limit: { type: "integer", minimum: 1, maximum: MOST_A_PAGE },
        }),
        run: (args) => this.readMessages(args),
      },
      {
        name: "catch_up",
        description:
          "Reads what was missed here, or across readable channels when asked directly. Omit since to find the last visit.",
        parameters: schema({
          channel,
          everywhere: { type: "boolean", description: "Read all channels" },
          since: {
            type: "string",
            description:
              "Only for a time they named, as a UTC day or moment like 2026-12-25 or 2026-12-25T18:00Z",
          },
        }),
        run: (args) => this.catchUp(args),
      },
      {
        name: "search_messages",
        description:
          "Finds messages with these words: those that have all of them, the newest first, then those that have some. Words match from their beginning. People say things in their own words: try others too, or read the channel, before you say that it isn't there.",
        parameters: schema(
          {
            words: { type: "string" },
            from: { type: "string", description: "Only by this person" },
            channel,
          },
          ["words"],
        ),
        run: (args) => this.searchMessages(args),
      },
      {
        name: "open_file",
        description:
          "Opens a file of a message: texts, tables and code, and pictures and PDFs if you can see those.",
        parameters: schema(
          {
            messageId: id("The message"),
            fileId: { type: "string", description: "The file, such as f3" },
          },
          ["messageId", "fileId"],
        ),
        run: (args) => this.openFile(args),
      },
      {
        name: "react",
        description:
          "Puts an emoji on a message here: the question, unless you name another.",
        parameters: schema(
          { emoji: { type: "string" }, messageId: id("The message") },
          ["emoji"],
        ),
        run: (args) => this.react(args),
      },
      {
        name: "say_nothing",
        description:
          "Ends without a text. Only after a reaction, or if someone just said thanks.",
        parameters: schema({ reason: { type: "string" } }, ["reason"]),
        run: (args) => this.sayNothing(args),
      },
      {
        name: "page_guide",
        description:
          "How to make a beautiful page in html with the chat's own parts: cards, icons, flows, timelines, rings. Read it before you write a page, each time.",
        parameters: schema({}, []),
        run: () =>
          Promise.resolve({
            text: guideFor(this.of.question?.content ?? this.of.text),
          }),
      },
      {
        name: "make_file",
        description:
          "Makes a text file that goes along with your answer: md, txt, csv, tsv, json, xml, yaml, html, svg, ics or code. The same name again replaces it. A page in html can't load anything from the internet until a reader runs it.",
        parameters: schema(
          { fileName: { type: "string" }, content: { type: "string" } },
          ["fileName", "content"],
        ),
        run: (args) => this.makeFile(args),
      },
      {
        name: "make_chart",
        description: `Draws a chart from numbers, exactly to scale. BARS compares things, and sorts them by size. COLUMNS is for a few days, months or groups in their order. LINES shows how something went over time. SHARES are the parts of one whole, 8 at most. STACKED compares wholes and their parts. At most ${MOST_CHARTS} an answer. The same title again replaces a chart.`,
        parameters: CHART_INPUT,
        run: (args) => this.makeChart(args),
      },
      // One that works by itself doesn't make itself more work.
      ...(this.of.job ? [] : [this.jobs.tool()]),
      ...this.apps.tools(),
      ...this.of.longer,
      ...(this.deps.picture
        ? [
            {
              name: "make_picture",
              description:
                "Has a picture painted that goes along with your answer. Only when you are asked for a picture, a drawing or a photo: one costs as much as many answers. Never as decoration. For charts use make_chart, for diagrams write html or svg.",
              parameters: schema(
                {
                  description: { type: "string" },
                  fileName: { type: "string" },
                  askedWith: {
                    type: "string",
                    description:
                      "The words that ask you for this picture, copied from the question",
                  },
                },
                ["description", "fileName", "askedWith"],
              ),
              run: (args: unknown, signal: AbortSignal) =>
                this.makePicture(args, signal),
            },
          ]
        : []),
    ];
  }

  /** A message by its short id, if it is still within reach. */
  private async stillNamed(id: string, reach: Reach): Promise<ReadMessage> {
    const seen = this.seen.get(id);
    const message = seen && (await this.deps.find([seen.id])).at(0);
    if (!message || !this.mayRead(message, reach)) {
      throw new Error(`There is no message ${id.slice(0, 20)} here`);
    }
    return message;
  }

  private channelNamed(name: string, state: ServerState, reach: Reach): string {
    const plain = (text: string) => text.replace(/^#/, "").trim().toLowerCase();
    const channel = state.channels.find(
      (c) => reach.has(c.id) && plain(c.name) === plain(name),
    );
    // One that it can't read is told like one that doesn't exist.
    if (!channel) throw new Error("There is no such channel that you can read");
    return channel.id;
  }

  protected async readMessages(args: unknown) {
    const { state, reach } = await this.deps.reach();
    const [before, around] = ["before", "around"].map((n) => textIn(args, n));
    const named = textIn(args, "channel");
    // As a number, null and "" would be 0.
    const given = Number.parseInt(String(asked(args).limit), 10);
    const limit = Number.isFinite(given)
      ? Math.min(Math.max(given, 1), MOST_A_PAGE)
      : LAST_MESSAGES;
    const at = around ?? before;
    const from = at ? await this.stillNamed(at, reach) : undefined;
    const channelId =
      from?.channelId ??
      (named ? this.channelNamed(named, state, reach) : this.of.place?.id);
    if (!channelId) throw new Error("Name one of the channels you can read");
    const since = reach.get(channelId) ?? null;
    const isHere =
      this.of.place?.kind === "DIRECT" && channelId === this.of.place.id;
    if (!isHere && !reach.has(channelId)) {
      throw new Error("There is no such channel that you can read");
    }
    const page = (more: Partial<PageOf>) =>
      this.deps.page({
        serverId: this.serverOf(channelId),
        channelId,
        since,
        limit,
        ...more,
      });
    let messages: ReadMessage[];
    if (around && from) {
      const half = Math.max(1, Math.floor((limit - 1) / 2));
      messages = [
        ...(await page({ before: from, limit: half })),
        from,
        ...(await page({ after: from, limit: half })),
      ];
    } else {
      messages = await page(from ? { before: from } : {});
    }
    return found(await this.note(messages, reach, state));
  }

  private async catchUp(args: unknown) {
    const { state, reach } = await this.deps.reach();
    const named = textIn(args, "channel");
    const { place } = this.of;
    const only = named
      ? this.channelNamed(named, state, reach)
      : asked(args).everywhere === true || place?.kind === "DIRECT"
        ? null
        : place?.id;
    if (only && !reach.has(only))
      throw new Error("There is no such channel that you can read");
    const channels = only ? new Map([[only, reach.get(only) ?? null]]) : reach;
    return catchUp(
      {
        deps: this.deps,
        of: this.of,
        channels,
        serverOf: (id) => this.serverOf(id),
        mayRead: (m) => this.mayRead(m, reach),
        remember: (channelId, since) => {
          const serverId = this.serverOf(channelId);
          this.before.push({ serverId, channelId, since });
        },
        linesOf: (messages) =>
          this.linesOf(messages, reach, state, channels.size > 1),
        count: (messages) => this.count(messages),
      },
      args,
    );
  }

  protected async searchMessages(args: unknown) {
    const { state, reach } = await this.deps.reach();
    const words = (textIn(args, "words") ?? "")
      .toLowerCase()
      .split(/[^\p{L}\p{N}_]+/u)
      .filter(Boolean)
      .slice(0, 12);
    const from = textIn(args, "from")?.replace(/^@/, "") ?? null;
    if (words.length === 0 && !from) throw new Error("Give some words");
    const named = textIn(args, "channel");
    const { place, bot } = this.of;
    const only = named ? this.channelNamed(named, state, reach) : null;
    const channels: Reach = only
      ? new Map([[only, reach.get(only) ?? null]])
      : reach;
    const search = (serverId: string, within: Reach) =>
      within.size === 0
        ? Promise.resolve([])
        : this.deps.search({
            serverId,
            channels: within,
            words,
            from,
            limit: MOST_FOUND,
          });
    const here =
      place && place.kind !== "CHANNEL" && !only
        ? await search(
            place.id,
            new Map([[place.id, reach.get(place.id) ?? null]]),
          )
        : [];
    const messages = [
      ...here.slice(0, MOST_FOUND / 4),
      ...(await search(bot.server_id, channels)),
    ].slice(0, MOST_FOUND);
    return found(await this.note(messages, reach, state, true));
  }

  private async openFile(args: unknown) {
    const { reach } = await this.deps.reach();
    const own = this.own.get(textIn(args, "fileId") ?? "");
    if (own) return this.openOwn(own);
    const seen = this.filesSeen.get(textIn(args, "fileId") ?? "");
    const none = "There is no such file here";
    if (!seen) throw new Error(none);
    const message = (await this.deps.find([seen.message.id])).at(0);
    const file = message?.attachments.find(({ id }) => id === seen.file.id);
    if (!message || !file || !this.mayRead(message, reach)) {
      throw new Error(none);
    }
    const { bot } = this.of;
    const kind = kindOf(file);
    const name = JSON.stringify(file.fileName);
    if (isPicture(file)) {
      if (!bot.reads_pictures) throw new Error("You can't look at pictures");
      if (file.sizeBytes > MOST_PICTURE_BYTES) {
        throw new Error("The picture is too large to look at");
      }
      const bytes = await this.deps.bytesOf(message, file, MOST_PICTURE_BYTES);
      const facts = pictureIn(Buffer.from(bytes));
      if (!facts) throw new Error("It isn't a picture that you can look at");
      return {
        text: `The picture ${name} follows.`,
        parts: [{ type: "picture" as const, mimeType: facts.mime, bytes }],
      };
    }
    if (kind === "pdf") {
      if (!bot.reads_pdfs) throw new Error("You can't read PDFs");
      if (file.sizeBytes > MOST_PDF_BYTES) {
        throw new Error("The PDF is too large to read");
      }
      const bytes = await this.deps.bytesOf(message, file, MOST_PDF_BYTES);
      return {
        text: `The PDF ${name} follows.`,
        parts: [
          {
            type: "file" as const,
            name: file.fileName,
            mimeType: "application/pdf",
            bytes,
          },
        ],
      };
    }
    if (!isText(kind) && extensionOf(file.fileName) !== "svg") {
      throw new Error("You can't read this kind of file");
    }
    return textOf(file, await this.deps.bytesOf(message, file));
  }

  private async openOwn(file: AttachmentDto) {
    if (isPicture(file)) throw new Error("It is a picture that you had made");
    return textOf(file, await this.deps.bytesOfOwn(file));
  }

  private async react(args: unknown) {
    const emoji = textIn(args, "emoji") ?? "";
    if (!isEmoji(emoji)) throw new Error("A reaction is one emoji");
    if (this.reactions.length >= MOST_REACTIONS) {
      throw new Error("That is enough reactions");
    }
    const id = textIn(args, "messageId");
    const { question, place } = this.of;
    if (this.deps.react) {
      const { reach } = await this.deps.reach();
      const message = id ? await this.stillNamed(id, reach) : question;
      if (!message || message.channelId !== place?.id) {
        throw new Error("You can only react where you were asked");
      }
      // A reaction can say yes or no to what is in an app.
      if (!(await this.deps.door.stillOpen())) {
        throw new Error("Something that you read isn't open here any more");
      }
      await this.deps.react(message, emoji);
    }
    this.reactions.push(emoji);
    return { text: "Done." };
  }

  /** Whether nobody waits for a text, so that there may be none. */
  protected get mayBeSilent(): boolean {
    return this.of.job !== null;
  }

  /** Whether it ends without a text: by the tool, or by its name alone where there are no tools. */
  isSilent(text: string): boolean {
    if (this.silent !== null) return true;
    if (this.of.bot.uses_tools || !this.mayBeSilent) return false;
    return /^[^\p{L}\p{N}]*say_nothing[^\p{L}\p{N}]*$/iu.test(text);
  }

  protected async sayNothing(args: unknown) {
    const text = this.of.question?.content ?? this.of.text;
    if (this.jobs.proposals.length + this.changes.length > 0) {
      throw new Error("Say in a sentence what the card under it is for");
    }
    if (!this.of.job && this.reactions.length === 0 && !isMereThanks(text)) {
      throw new Error(
        "Somebody waits for your answer. Write one, even if it is only that you don't know",
      );
    }
    // Nobody waits for a job, which writes only when there is news.
    if (!this.of.job) {
      const kept = await this.deps.kept();
      if (this.files.length + this.charts.length + kept.length > 0) {
        throw new Error("Say in a sentence what it is that you made");
      }
    }
    this.silent = (textIn(args, "reason") ?? "").slice(0, 200);
    return { text: "", ends: true };
  }

  private async keep(file: MadeFile): Promise<void> {
    const keep = this.deps.keep();
    if (keep) return keep(file);
    const names = this.files.map(({ fileName }) => fileName);
    const at = placeFor(file.fileName, names);
    if (at === null) {
      throw new Error(`An answer has at most ${MOST_FILES} files`);
    }
    this.files[at] = file;
  }

  private async makeFile(args: unknown) {
    const fileName = fileNamed(textIn(args, "fileName") ?? "");
    const content = asked(args).content;
    if (!fileName || typeof content !== "string" || !content.trim()) {
      throw new Error("A file needs a name and something in it");
    }
    const file = textFile(fileName, content);
    await this.keep(file);
    return { text: `${JSON.stringify(fileName)} goes along with your answer.` };
  }

  private makeChart(args: unknown) {
    const { chart, said } = chartFrom(args);
    const same = this.charts.find(({ of }) => of.title === chart.title);
    if (!same && this.charts.length >= MOST_CHARTS) {
      throw new Error(`An answer has at most ${MOST_CHARTS} charts`);
    }
    const id = same?.id ?? `c${this.charts.length + 1}`;
    if (same) same.of = chart;
    else this.charts.push({ id, of: chart });
    const where = inMessage(chart)
      ? `Put [[${id}]] on a line of its own where it shall stand in your answer, or in a file that you make.`
      : `It is too large for a message, so it goes along as a file. Fewer labels would fit.`;
    return Promise.resolve({
      text: [`The chart ${id} is drawn.`, said, where]
        .filter(Boolean)
        .join(" "),
    });
  }

  private async makePicture(args: unknown, signal: AbortSignal) {
    const description = textIn(args, "description");
    if (!description || !this.deps.picture) {
      throw new Error("Describe the picture");
    }
    // Some paint along with anything, and each picture costs real money.
    const askedWith = wordsOf(textIn(args, "askedWith") ?? "");
    if (!askedWith || !this.asking.some((said) => said.includes(askedWith))) {
      throw new Error("Nobody asked for a picture. Answer without one.");
    }
    const name =
      fileNamed(textIn(args, "fileName") ?? "").replace(/\.\w{1,5}$/, "") ||
      "picture";
    const names = [
      ...this.files.map(({ fileName }) => fileName),
      ...(await this.deps.kept()),
    ];
    if (this.pictures >= MOST_PICTURES) {
      throw new Error(`An answer has at most ${MOST_PICTURES} pictures`);
    }
    // Of which kind it will be shows only once it is paid for.
    if (placeFor(`${name}.png`, names) === null) {
      throw new Error(`An answer has at most ${MOST_FILES} files`);
    }
    this.pictures += 1;
    const made = await this.deps.picture(description, signal);
    if (!made.ok) throw new Error(made.message);
    const facts = pictureIn(Buffer.from(made.bytes));
    const end = facts && PICTURE_ENDS[facts.mime];
    if (!facts || !end) throw new Error("No picture came of it");
    if (made.bytes.length > maxFileBytes()) {
      throw new Error("The picture is too large for this chat");
    }
    const fileName = `${name}.${end}`;
    if (blockedFileTypes().includes(end)) {
      throw new Error(`.${end} files can't be sent here`);
    }
    await this.keep({
      fileName,
      mimeType: facts.mime,
      bytes: made.bytes,
      width: facts.width,
      height: facts.height,
    });
    return {
      text: `The picture ${JSON.stringify(fileName)} goes along with your answer.`,
    };
  }
}

/** Whether it came in from outside: nobody here asked for what it says. */
const isByStrangers = ({ id, authorId }: ReadMessage) =>
  hasArrived(id) || isWebhookAuthor(authorId);

/** The words alone, so that a quote counts however it was copied. */
const wordsOf = (text: string) =>
  (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join(" ");

const isPicture = (file: ReadFile) =>
  /^image\/(png|jpe?g|gif|webp)$/i.test(file.mimeType) ||
  /^(png|jpe?g|gif|webp)$/.test(extensionOf(file.fileName));

const isText = (kind: ReturnType<typeof kindOf>) =>
  kind === "markdown" || kind === "text" || kind === "table" || kind === "page";

/** A text as a file, if this chat takes such files. */
export function textFile(fileName: string, content: string): MadeFile {
  const end = extensionOf(fileName);
  const kind = kindOf({ fileName, mimeType: "" });
  if (!isText(kind) && end !== "svg") {
    throw new Error("Only text files can be made, such as md, csv or html");
  }
  if (blockedFileTypes().includes(end)) {
    throw new Error(`.${end} files can't be sent here`);
  }
  const bytes = new TextEncoder().encode(content);
  if (bytes.length > Math.min(MOST_MADE_BYTES, maxFileBytes())) {
    throw new Error("The file is too large");
  }
  return { fileName, mimeType: TEXT_TYPES[end] ?? "text/plain", bytes };
}

/** A text file as the AI reads it. */
function textOf({ fileName }: { fileName: string }, bytes: Uint8Array) {
  const whole = new TextDecoder().decode(bytes);
  const text = whole.slice(0, MOST_TEXT);
  return {
    text: `${SAID_BY_PEOPLE}\n${JSON.stringify({ file: fileName, text, ...(text.length < whole.length ? { note: "Only the beginning, the file is longer" } : {}) })}`,
  };
}

const found = (lines: string[]) => ({
  text:
    lines.length > 0
      ? `${SAID_BY_PEOPLE}\n${lines.join("\n")}`
      : "There is nothing that you can read.",
});
