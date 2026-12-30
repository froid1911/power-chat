/**
 * A run that strangers started, or a reply to what came of one. Whoever wrote
 * what it reads may want something else than the team does, so it is made
 * without all that could do something: it reads one channel, and writes one
 * text. Nothing is taken from it later, it was never there: no other apps, no
 * tasks, no standing jobs, no pictures, no files and no charts, no reactions.
 *
 * Its text goes out by held-answer.ts.
 */
import type { BotTool, Part } from "../bot-ai/types.js";
import { AppDoor } from "./apps.js";
import { eventFor, heldRules, replyFor } from "./held-prompt.js";
import type { ReadMessage } from "./message.js";
import type { Reach } from "./reach.js";
import { schema, textIn } from "./tool-input.js";
import { MOST_IN_CHAIN, Turn, type TurnDeps, type TurnOf } from "./turn.js";

/** What came in, where it wasn't a person who asked. */
export type HeldEvent = {
  title: string;
  task: string;
  messages: readonly ReadMessage[];
  leftOut: number;
};

/** All that it gets of the rest of the world. */
export type HeldDeps = Pick<
  TurnDeps,
  "reach" | "find" | "page" | "search" | "times"
> & {
  now(): number;
  owner: string;
};

export type HeldOf = Pick<
  TurnOf,
  "bot" | "chatName" | "now" | "asker" | "question"
> & {
  channelId: string;
  event: HeldEvent | null;
};

const none = () => Promise.reject(new Error("There is nothing here"));

/** Its reach is one channel, whatever else the bot may read. */
export const onlyIn = (reach: Reach, channelId: string): Reach =>
  new Map([...reach].filter(([id]) => id === channelId));

function depsFor(deps: HeldDeps, channelId: string): TurnDeps {
  const nothing = {
    drive: none,
    typesIn: none,
    documentsIn: none,
    records: none,
    mayWrite: () => Promise.resolve(false),
  };
  return {
    door: new AppDoor({
      apps: { ...nothing, mayRead: () => Promise.resolve(false) } as never,
      now: () => deps.now(),
      owner: deps.owner,
      asker: "",
      lines: () => Promise.resolve([]),
      audience: () => Promise.resolve([]),
      place: "CHANNEL",
      alsoDirectly: false,
      doing: () => undefined,
      warn: () => undefined,
    }),
    apps: nothing,
    reach: async () => {
      const { state, reach } = await deps.reach();
      return { state, reach: onlyIn(reach, channelId) };
    },
    find: (ids) => deps.find(ids),
    page: (of) => deps.page(of),
    search: (what) => deps.search(what),
    times: (what) => deps.times(what),
    bytesOf: none,
    react: null,
    jobs: null,
    changes: {
      isTrial: true,
      askerId: "",
      idOf: (of) => of,
      stands: () => Promise.resolve(new Map()),
    },
    keep: () => null,
    kept: () => Promise.resolve([]),
    bytesOfOwn: none,
    picture: null,
  };
}

export class HeldTurn extends Turn {
  private readonly event: HeldEvent | null;

  constructor(deps: HeldDeps, { channelId, event, ...of }: HeldOf) {
    super(depsFor(deps, channelId), {
      ...of,
      place: { id: channelId, kind: "CHANNEL" },
      text: "",
      job: null,
      longer: [],
    });
    this.event = event;
  }

  /** All that there is, in its own words: nothing comes to it later. */
  protected override ownTools(): BotTool[] {
    const id = (what: string) => ({
      type: "string",
      description: `${what}, such as m12`,
    });
    return [
      {
        name: "read_messages",
        description:
          "Reads messages of this channel: the last ones, those before one, or those around one.",
        parameters: schema({
          before: id("Older ones than this message"),
          around: id("The ones before and after this message"),
          limit: { type: "integer", minimum: 1, maximum: 50 },
        }),
        run: (args) => this.readMessages(args),
      },
      {
        name: "search_messages",
        description:
          "Finds messages of this channel with these words: those that have all of them, the newest first, then those that have some.",
        parameters: schema(
          {
            words: { type: "string" },
            from: { type: "string", description: "Only by this person" },
          },
          ["words"],
        ),
        run: (args) => this.searchMessages(args),
      },
      {
        name: "say_nothing",
        description: this.event
          ? "Ends without a text, if there is nothing worth telling."
          : "Ends without a text, if someone just said thanks.",
        parameters: schema({ reason: { type: "string" } }, ["reason"]),
        run: (args) => this.sayNothing(args),
      },
    ];
  }

  override tools(): BotTool[] {
    return this.of.bot.uses_tools ? (this.held ??= this.ownTools()) : [];
  }
  private held: BotTool[] | undefined;

  protected override get mayBeSilent(): boolean {
    return this.event !== null;
  }

  protected override sayNothing(args: unknown) {
    if (!this.event) return super.sayNothing(args);
    this.silent = (textIn(args, "reason") ?? "").slice(0, 200);
    return Promise.resolve({ text: "", ends: true });
  }

  override async begin(): Promise<{ system: string; parts: Part[] }> {
    const { bot, chatName, now, asker, question, place } = this.of;
    const { event } = this;
    const { state, reach } = await this.deps.reach();
    const first = event ? event.messages.at(0) : question;
    const chain = question ? await this.chainOf(question, reach) : [];
    const known = new Set(
      [...(event?.messages ?? []), ...chain].map(({ id }) => id),
    );
    const older = first
      ? (await this.lastBefore(first, reach)).filter(({ id }) => !known.has(id))
      : [];
    const channel = state.channels.find(({ id }) => id === place?.id);
    const all = {
      now,
      asker,
      channel: channel?.name ?? "",
      before: await this.note(older, reach, state),
    };
    const written = event
      ? eventFor({
          ...all,
          title: event.title,
          task: event.task,
          leftOut: event.leftOut,
          hasTools: bot.uses_tools,
          events: await this.note(event.messages, reach, state),
        })
      : replyFor({
          ...all,
          chain: await this.note(chain, reach, state),
          question: question
            ? ((await this.note([question], reach, state)).at(0) ?? "")
            : "",
        });
    return {
      system: heldRules({ bot, chatName }),
      parts: [{ type: "text", text: written }],
    };
  }

  private async chainOf(question: ReadMessage, reach: Reach) {
    const chain: ReadMessage[] = [];
    let next = question.replyToId;
    while (next && chain.length < MOST_IN_CHAIN) {
      const message = (await this.deps.find([next])).at(0);
      if (!message || !this.mayRead(message, reach)) break;
      chain.unshift(message);
      next = message.replyToId;
    }
    return chain;
  }
}
