/** What a bot can do for longer work, as the AI is told of it. */
import type { Seen } from "../../../editors/power-chat/lib/moments.js";
import type { BotTool, ToolAnswer } from "../bot-ai/types.js";
import type { Step } from "./kinds.js";
import {
  MOST_STEP,
  MOST_STEPS_LISTED,
  MOST_TITLE,
  newSteps,
  plainLine,
  replanned,
  ticked,
} from "./task-words.js";
import { beginningOf } from "./text.js";
import { asked, schema, textIn } from "./tool-input.js";

const MOST_NOTE = 2_000;
const MOST_QUESTION = 300;
const MOST_OPTION = 60;

/** What becomes of it: see engine.ts. */
export type TaskHand = {
  readonly moments?: Seen;
  start(title: string, steps: Step[]): Promise<ToolAnswer>;
  plan(change: (steps: Step[]) => Step[]): Promise<ToolAnswer>;
  note(text: string): Promise<ToolAnswer>;
  ask(
    question: string,
    options: string[],
    anyone: boolean,
  ): Promise<ToolAnswer>;
};

/** Texts as plain lines, without empty and repeated ones. */
function linesIn(
  args: unknown,
  name: string,
  most: number,
  moments?: Seen,
): string[] {
  const given = asked(args)[name];
  const lines = (Array.isArray(given) ? given : [])
    .filter((text): text is string => typeof text === "string")
    .map((text) => plainLine(text, most, moments))
    .filter(Boolean);
  return [...new Set(lines)];
}

const texts = (most: number, letters: number, least = 1) => ({
  type: "array",
  minItems: least,
  maxItems: most,
  items: { type: "string", maxLength: letters },
});
const number = (description: string) => ({ type: "integer", description });

export const taskTools = (hand: TaskHand): BotTool[] => [
  {
    name: "start_task",
    description:
      "Makes a task of this question: people see a card with its steps, can add something and can stop it. Call it before anything else if the work has several steps or takes more than about 20 seconds. Never for a simple question.",
    parameters: schema(
      {
        title: {
          type: "string",
          maxLength: MOST_TITLE,
          description: "What it is about, such as: Prices compared",
        },
        steps: texts(8, MOST_STEP, 2),
      },
      ["title", "steps"],
    ),
    run: (args) => {
      const title = plainLine(
        textIn(args, "title") ?? "",
        MOST_TITLE,
        hand.moments,
      );
      if (!title) throw new Error("A task needs a title");
      const steps = linesIn(args, "steps", MOST_STEP, hand.moments);
      if (steps.length < 2 || steps.length > 8) {
        throw new Error("A task has 2 to 8 steps, each in a few words");
      }
      return hand.start(title, newSteps(steps));
    },
  },
  {
    name: "next_step",
    description:
      "In a task: ticks the step that you were at and goes to the next one. Name them by their numbers if it is another one.",
    parameters: schema({
      done: number("The step that is done"),
      now: number("The step that you begin"),
    }),
    run: (args) => {
      const { done, now } = asked(args);
      return hand.plan((steps) => ticked(steps, done, now));
    },
  },
  {
    name: "update_steps",
    description: `In a task: replaces the steps that aren't done yet, when the work turns out otherwise. At most ${MOST_STEPS_LISTED} in all.`,
    parameters: schema({ steps: texts(MOST_STEPS_LISTED, MOST_STEP) }, [
      "steps",
    ]),
    run: (args) => {
      const steps = linesIn(args, "steps", MOST_STEP, hand.moments);
      if (steps.length === 0) throw new Error("Give at least one step");
      return hand.plan((before) => replanned(before, steps));
    },
  },
  {
    name: "note",
    description:
      "In a task: writes down what you found, for the people who read along and for yourself. After a break, your notes are all that you still know. Facts and numbers, with their sources as in an answer, not what you are about to do.",
    parameters: schema({ text: { type: "string", maxLength: MOST_NOTE } }, [
      "text",
    ]),
    run: async (args) => {
      const text = textIn(args, "text");
      if (!text) throw new Error("Write something into the note");
      const isCut = text.length > MOST_NOTE;
      const kept = isCut ? beginningOf(text, MOST_NOTE) : text;
      const answer = await hand.note(kept);
      return isCut && !answer.ends
        ? {
            text: `It was too long. Only its beginning is there, up to ${JSON.stringify(kept.slice(-60))}, so write all that comes after that into another one. ${answer.text}`,
          }
        : answer;
    },
  },
  {
    name: "ask_person",
    description:
      "In a task: asks the person who wants it something that you can't decide or find out, with 2 to 4 answers to choose from. They may write another one. It can take days, so ask only when you can't go on without, and everything at once.",
    parameters: schema(
      {
        question: { type: "string", maxLength: MOST_QUESTION },
        options: texts(4, MOST_OPTION, 2),
        anyone: {
          type: "boolean",
          description: "Whether anybody there may answer",
        },
      },
      ["question", "options"],
    ),
    run: (args) => {
      const question = plainLine(
        textIn(args, "question") ?? "",
        MOST_QUESTION,
        hand.moments,
      );
      const options = linesIn(args, "options", MOST_OPTION, hand.moments);
      if (!question) throw new Error("Ask something");
      if (options.length < 2 || options.length > 4) {
        throw new Error("Give 2 to 4 different answers to choose from");
      }
      return hand.ask(question, options, asked(args).anyone === true);
    },
  },
];
