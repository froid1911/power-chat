/**
 * How a bot proposes a standing job. It only puts a card under its answer:
 * nothing runs before somebody who may says yes. The time has to be one that
 * the asker really said, as an AI likes to make one up.
 */
import type { BotTool } from "../bot-ai/types.js";
import { jobLink, shortName } from "./cites.js";
import { SAID_BY_PEOPLE } from "./prompt.js";
import { asked, schema, textIn } from "./tool-input.js";
import {
  checkClock,
  checkedPlan,
  DAYS,
  inWords,
  type JobPlan,
  LAST_DAY,
  planIn,
  WHEN_KINDS,
} from "./when.js";

export const MAX_JOB_TITLE = 60;
export const MAX_JOB_TASK = 1000;
const MOST_PROPOSED = 3;

export type Proposal = {
  id: string;
  title: string;
  task: string;
  plan: JobPlan;
};

/** What stands or was proposed already, where the bot is asked. */
export type KnownJob = {
  id: string;
  title: string;
  task: string;
  /** Null for one that was only proposed. */
  stands: { words: string; by: string; zone: string } | null;
  /** What tells two times apart, wherever they are. */
  sameTime: string;
};

export type JobToolDeps = {
  /** Null where it is only tried out. */
  known: (() => Promise<KnownJob[]>) | null;
  /** Whether the asker may set up what repeats. */
  mayRepeat: () => Promise<boolean>;
  /** An id made of the question and this, so that it stays the same. */
  idOf: (of: string) => string;
  now: number;
  /** When the asker said it, ISO. */
  saidAt: string;
  /** What the asker said here, of what the bot has read. */
  said: () => string[];
};

/** The words alone, however they were copied. */
const wordsOf = (text: string) =>
  text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const plain = (text: string) => wordsOf(text).join(" ");

/** What tells two times apart, whatever place they are for. */
export const timeKey = (
  plan: Pick<JobPlan, "kind" | "date" | "days" | "dayOfMonth" | "time">,
) =>
  JSON.stringify([plan.kind, plan.date, plan.days, plan.dayOfMonth, plan.time]);

/** Whether two tasks are mostly the same words. */
function alike(one: string, other: string): boolean {
  const [a, b] = [new Set(wordsOf(one)), new Set(wordsOf(other))];
  const both = [...a].filter((word) => b.has(word)).length;
  return both >= Math.min(a.size, b.size) * 0.7;
}

/** "Tomorrow at 09:00", as whoever asked would say it. */
function planInWords(plan: JobPlan, now: number): string {
  const { inMinutes } = plan;
  if (inMinutes === null) return inWords(planIn(plan, "UTC"), now);
  return inMinutes % 60 === 0
    ? `In ${inMinutes / 60} ${inMinutes === 60 ? "hour" : "hours"}`
    : `In ${inMinutes} ${inMinutes === 1 ? "minute" : "minutes"}`;
}

export class JobTool {
  readonly proposals: Proposal[] = [];

  constructor(private readonly deps: JobToolDeps) {}

  /** The cards, for under the answer: only this writes such links. */
  get links(): string {
    return this.proposals.map(({ id, title }) => jobLink(id, title)).join("\n");
  }

  /** What stands here already, for the AI to know; null for nothing. */
  async standing(): Promise<string | null> {
    const known = (await this.deps.known?.()) ?? [];
    if (known.length === 0) return null;
    const lines = known.map(({ title, task, stands }) =>
      JSON.stringify(
        stands
          ? { title, when: stands.words, setUpBy: stands.by, task }
          : { title, onlyProposed: true, task },
      ),
    );
    return `Your standing jobs here, and those that you proposed and nobody has set up. ${SAID_BY_PEOPLE}\n${lines.join("\n")}`;
  }

  tool(): BotTool {
    return {
      name: "propose_job",
      description:
        "Proposes to do something later or again and again, such as every Friday at 16:00. Only if someone asks for that. It sets nothing up: a card with buttons goes under your answer. The same title again replaces the one before.",
      parameters: schema(
        {
          title: {
            type: "string",
            description: `A short name, at most ${MAX_JOB_TITLE} characters, such as Weekly numbers`,
          },
          task: {
            type: "string",
            description: `What to do each time, as an instruction to yourself, in the language of the question. You won't see this conversation then: say all that matters. At most ${MAX_JOB_TASK} characters`,
          },
          when: {
            ...schema(
              {
                kind: {
                  type: "string",
                  enum: [...WHEN_KINDS],
                  description: "WEEKLY with all seven days is every day",
                },
                days: {
                  type: "array",
                  items: { type: "string", enum: [...DAYS] },
                  description: "Of WEEKLY",
                },
                dayOfMonth: {
                  type: "integer",
                  description: `Of MONTHLY: 1 to 28, or ${LAST_DAY} for the last day of each month`,
                },
                inDays: {
                  type: "integer",
                  description:
                    "Of ONCE: 0 for today, 1 for tomorrow, and so on. Never work out the date of tomorrow yourself: it may be another day where they are",
                },
                date: {
                  type: "string",
                  description: "Of ONCE, for a day that was named: 2026-12-31",
                },
                inMinutes: {
                  type: "integer",
                  description:
                    "Of ONCE, for a while from now, such as 120 for in two hours. Without a time",
                },
                time: {
                  type: "string",
                  description:
                    "The time of day as they said it, such as 16:00. Don't convert it",
                },
              },
              ["kind"],
            ),
          },
          saidWhen: {
            type: "array",
            items: { type: "string" },
            description:
              "The words with which they said when, copied from what they wrote, the time of day included. If they said none, ask them instead of calling this",
          },
        },
        ["title", "task", "when", "saidWhen"],
      ),
      run: (args) => this.propose(args),
    };
  }

  private async propose(args: unknown) {
    const { known, now, saidAt } = this.deps;
    const title = shortName(textIn(args, "title") ?? "", MAX_JOB_TITLE);
    const task = textIn(args, "task") ?? "";
    if (!title || !task) throw new Error("Give a title and a task");
    if (task.length > MAX_JOB_TASK) {
      throw new Error(`Say the task in at most ${MAX_JOB_TASK} characters`);
    }
    const when = known ? this.checkSaid(asked(args).saidWhen) : [];
    // Some put what belongs into "when" beside it.
    const given = { ...asked(args), ...asked(asked(args).when) };
    const plan = checkedPlan(given, saidAt, now);
    checkClock(plan, when);
    const words = planInWords(plan, now);
    if (!known) {
      return {
        text: `Here you are only tried out, so nothing comes of it. In the chat, a card for ${JSON.stringify(title)} (${words}) would be under your answer now. Say that, and that jobs can also be added under Jobs in your settings.`,
      };
    }
    const id = await this.idFor(title, task, plan);
    const before = this.proposals.findIndex(
      (one) => one.id === id || plain(one.title) === plain(title),
    );
    if (before >= 0) this.proposals.splice(before, 1);
    if (this.proposals.length >= MOST_PROPOSED) {
      throw new Error(`Propose at most ${MOST_PROPOSED} jobs at once`);
    }
    this.proposals.push({ id, title, task, plan });
    const who =
      plan.kind === "ONCE" || (await this.deps.mayRepeat())
        ? "They can set it up there."
        : "Only an administrator of the chat can set it up there: say so.";
    return {
      text: `A card for ${JSON.stringify(title)} goes under your answer: ${words}, on the clock of whoever sets it up. ${who} It isn't set up yet, so don't say that it is. If that isn't the time they said, call this again with the same title.`,
    };
  }

  /**
   * Only what they said counts, not what would be usual. Gives their words
   * for when.
   */
  private checkSaid(given: unknown): string[] {
    const list = (Array.isArray(given) ? given : [given])
      .filter((one): one is string => typeof one === "string")
      .filter((one) => plain(one));
    const said = this.deps.said().map(plain);
    // 6:00 isn't said in 16:00, but 9:00 is in 09:00. Only numbers have such
    // edges: some languages write no blanks between words.
    const isSaid = (words: string) => {
      const whole = new RegExp(
        String.raw`(?<![^\P{N}0]0*(?=\p{N}))${plain(words)}(?!(?<=\p{N})\p{N})`,
        "u",
      );
      return said.some((text) => whole.test(text));
    };
    if (list.length === 0 || !list.every(isSaid)) {
      throw new Error(
        "They didn't write these words. Copy how they said when it should be, word by word. If they named no day or no time, ask for it and propose nothing",
      );
    }
    return list;
  }

  /** Refuses what stands already; a proposal that is still open stays one. */
  private async idFor(
    title: string,
    task: string,
    plan: JobPlan,
  ): Promise<string> {
    const time = timeKey(plan);
    for (const job of (await this.deps.known?.()) ?? []) {
      const sameName = plain(job.title) === plain(title);
      const { stands } = job;
      // One that stands has a date, where "tomorrow" depends on the place.
      const there = stands ? timeKey(planIn(plan, stands.zone)) : time;
      const sameTime = plan.inMinutes === null && job.sameTime === there;
      // To call Tom or Ann is one word apart. A card too many does less harm
      // than a reminder that is missing.
      const sameTask =
        plan.kind === "ONCE"
          ? plain(job.task) === plain(task)
          : alike(job.task, task);
      if (stands && (sameName || (sameTime && sameTask))) {
        throw new Error(
          `There is such a job here already: ${JSON.stringify(job.title)}, ${stands.words}, set up by ${stands.by}. Tell them so and propose nothing. Administrators can change it in your settings, under Jobs`,
        );
      }
      if (!stands && sameTime && sameName && sameTask) {
        // One day later, "tomorrow" is another day.
        if (plan.kind !== "ONCE") return job.id;
      }
    }
    return this.deps.idOf(`${title}\n${time}\n${task}\n${plan.inMinutes}`);
  }
}
