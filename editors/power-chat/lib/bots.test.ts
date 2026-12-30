import { describe, expect, it } from "vitest";
import { speaksTo } from "../../../subgraphs/power-chat-api/bots/text.js";
import type { Bot, BotFace, BotModel } from "./api.js";
import {
  botsMentioned,
  filterModels,
  goesTo,
  inputOf,
  isBot,
  keyEnd,
  MAX_EXAMPLE,
  MAX_EXAMPLES,
  MAX_INSTRUCTIONS,
  MAX_PURPOSE,
  moneyProblem,
  NEW_BOT,
  obstacleOf,
  openStep,
  priceInWords,
  providerOf,
  questionsProblem,
  RESULT_ORDER,
  resultText,
  sameAbout,
  STANDINGS,
  STARTS,
  suggestionsAmong,
  sumIn,
  usd,
} from "./bots.js";

const face: BotFace = {
  id: "bot:1",
  name: "Ada",
  color: null,
  picture: null,
  purpose: "",
  examples: [],
  owner: "0x1",
  ownerName: "Tom",
  awake: true,
  awayWhy: null,
  mayAsk: true,
  directMessages: true,
  channelIds: ["general"],
  quietChannelIds: [],
  textsGoTo: "Anthropic, through OpenRouter",
};
const model = (more: Partial<BotModel>): BotModel => ({
  id: "a/b",
  name: "Sonnet",
  company: "Anthropic",
  readsPictures: false,
  readsPdfs: false,
  keepsNothing: true,
  contextTokens: null,
  inUsd: null,
  outUsd: null,
  perAnswerUsd: null,
  suggested: null,
  free: false,
  ...more,
});

it("is known by its id alone, as an older server has nothing else", () => {
  expect(isBot("bot:1")).toBe(true);
  expect(isBot("0x1")).toBe(false);
  expect(isBot("webhook:1")).toBe(false);
});

describe("prices", () => {
  it("are told the other way round", () => {
    const words = (perAnswerUsd: number | null) =>
      priceInWords({ free: false, perAnswerUsd });
    expect(words(0.0033)).toBe("about 300 answers for a dollar");
    expect(words(0.021)).toBe("about 48 answers for a dollar");
    expect(words(0.00012)).toBe("about 8,300 answers for a dollar");
    expect(words(0.66)).toBe("about 2 answers for a dollar");
    expect(words(0.68)).toBe("about $0.68 for an answer");
    expect(words(1.42)).toBe("about $1.42 for an answer");
    expect(words(0)).toBe("Free");
    expect(words(null)).toBe("Price not known");
  });
  it("are as exact as they need to be", () => {
    expect([0, 0.0004, 0.0042, 0.41, 3.2, 20, 1000].map(usd)).toEqual([
      "$0",
      "less than $0.001",
      "$0.004",
      "$0.41",
      "$3.20",
      "$20",
      "$1,000",
    ]);
  });
  it("are read as people type them", () => {
    expect(["$5", "4,50", " 12.5 ", "five", "-1", ""].map(sumIn)).toEqual([
      5,
      4.5,
      12.5,
      null,
      null,
      null,
    ]);
    expect(moneyProblem("0.05")).not.toBeNull();
    expect(moneyProblem("0.10")).toBeNull();
    expect(moneyProblem("1001")).not.toBeNull();
    expect(questionsProblem("20")).toBeNull();
    expect(questionsProblem("0")).not.toBeNull();
    expect(questionsProblem("2.5")).not.toBeNull();
    expect(questionsProblem("501")).not.toBeNull();
  });
});

describe("models", () => {
  const all = [
    model({ id: "1", suggested: "GOOD", readsPictures: true }),
    model({ id: "2", name: "Flash", company: "Google", suggested: "CHEAP" }),
    model({ id: "3", name: "Llama", company: "Meta", free: true }),
  ];
  const ids = (more: object) =>
    filterModels(all, {
      query: "",
      pictures: false,
      free: false,
      company: "",
      ...more,
    }).map(({ id }) => id);
  it("are found by any words, and by what they can", () => {
    expect(ids({})).toEqual(["1", "2", "3"]);
    expect(ids({ query: "google FLA" })).toEqual(["2"]);
    expect(ids({ pictures: true })).toEqual(["1"]);
    expect(ids({ free: true })).toEqual(["3"]);
    expect(ids({ company: "Meta", query: "flash" })).toEqual([]);
  });
  it("are suggested from cheap to best, and only those there are", () => {
    expect(suggestionsAmong(all).map(({ id }) => id)).toEqual(["2", "1"]);
  });
});

describe("a key", () => {
  const now = Date.parse("2026-12-26T10:00:00.000Z");
  const inDays = (days: number) =>
    new Date(now + days * 86_400_000).toISOString();
  it("shows whose it is", () => {
    expect(providerOf("sk-or-v1-abc")).toBe("OPENROUTER");
    expect(providerOf(" sk-ant-abc")).toBe("ANTHROPIC");
    expect(providerOf("sk-proj-abc")).toBe("OPENAI");
    expect(providerOf("AIzaabc")).toBe("GOOGLE");
    expect(providerOf("xai-abc")).toBe("XAI");
    expect(providerOf("hello")).toBeNull();
  });
  it("warns in its last week", () => {
    expect(keyEnd(null, now)).toBeNull();
    expect(keyEnd(inDays(30), now)?.soon).toBe(false);
    expect(keyEnd(inDays(7), now)?.soon).toBe(true);
    expect(keyEnd(inDays(3), now)?.text).toContain("in 3 days");
    expect(keyEnd(inDays(0.2), now)?.text).toContain("within a day");
    expect(keyEnd(inDays(-1), now)?.text).toContain("has ended");
  });
});

const bot = {
  ...NEW_BOT,
  id: "1",
  ai: null,
  channels: [],
  standing: "NO_AI",
} as unknown as Bot;

it("says who gets to read what it reads", () => {
  expect(goesTo(bot, face)).toBe("Anthropic, through OpenRouter");
  expect(goesTo(bot, undefined)).toBe("the company whose AI it uses");
  const ai = { provider: "GOOGLE" } as Bot["ai"];
  expect(goesTo({ ai, ownerName: "Tom" }, undefined)).toBe("Google Gemini");
});

it("goes on with the step that is missing", () => {
  const ai = {} as Bot["ai"];
  expect(openStep(bot)).toBe(2);
  expect(openStep({ ...bot, ai })).toBe(2);
  expect(openStep({ ...bot, ai, model: "m" })).toBe(3);
  const channels = [{} as Bot["channels"][number]];
  expect(openStep({ ...bot, ai, model: "m", channels })).toBeNull();
});

it("saves what is set, and nothing that only the server says", () => {
  const input = inputOf(bot, { model: "m" });
  expect(input).toEqual({ ...NEW_BOT, model: "m" });
  expect(input).not.toHaveProperty("standing");
});

it("begins with something that fits", () => {
  for (const { fills } of STARTS) {
    expect(fills.purpose.length).toBeLessThanOrEqual(MAX_PURPOSE);
    expect(fills.instructions.length).toBeLessThanOrEqual(MAX_INSTRUCTIONS);
    expect(fills.examples.length).toBeLessThanOrEqual(MAX_EXAMPLES);
    for (const example of fills.examples)
      expect(example.length).toBeLessThanOrEqual(MAX_EXAMPLE);
  }
});

it("asks about unsaved changes only when there are some", () => {
  expect(sameAbout(NEW_BOT, { ...NEW_BOT, examples: ["", " "] })).toBe(true);
  expect(sameAbout(NEW_BOT, { ...NEW_BOT, name: " Ada" })).toBe(false);
});

it("says everything in plain words", () => {
  const texts = [
    ...Object.values(STANDINGS).map(({ text }) => text),
    ...RESULT_ORDER.map(resultText),
    ...STARTS.flatMap(({ label, hint, fills }) => [
      label,
      hint,
      fills.purpose,
      fills.instructions,
    ]),
  ];
  for (const text of texts) expect(text).not.toMatch(/—|–|[A-Z]_[A-Z]/);
});

describe("writing to one", () => {
  const members = [
    { id: "0x1", name: "Tom" },
    { id: "bot:1", name: "Ada" },
    { id: "bot:2", name: "Ada Two" },
  ];
  const named = (text: string) =>
    botsMentioned(text, members).map(({ id }) => id);
  it("is noticed by its name, and by no code or other name", () => {
    expect(named("@Ada when?")).toEqual(["bot:1"]);
    expect(named("@AdaTwo when?")).toEqual(["bot:2"]);
    expect(named("@Tom when?")).toEqual([]);
    expect(named("@everyone when?")).toEqual([]);
    const hera = [{ id: "bot:3", name: "Here to help" }];
    expect(botsMentioned("@here when?", hera)).toEqual([]);
    expect(botsMentioned("@heret when?", hera)).toEqual(hera);
    expect(named("`@Ada`")).toEqual([]);
  });
  it("isn't meant by a beginning that others share, as on the server", () => {
    const [, ada] = members;
    const adam = { id: "0x2", name: "Adam" };
    for (const [text, is] of [
      ["@Ad when?", false],
      ["@Ada when?", true],
    ] as const) {
      expect(botsMentioned(text, [ada, adam])).toEqual(is ? [ada] : []);
      expect(speaksTo(text, ada, [ada, adam])).toBe(is);
    }
    expect(botsMentioned("@Ad when?", [ada])).toEqual([ada]);
  });
  it("tells why it won't answer here", () => {
    const why = (more: Partial<BotFace>, channel: string | null = "general") =>
      obstacleOf({ ...face, ...more }, channel)?.why ?? null;
    expect(why({})).toBeNull();
    expect(why({}, "plans")).toBe("ELSEWHERE");
    expect(why({ quietChannelIds: ["general"] })).toBe("QUIET");
    // In a group, who may write to it directly doesn't count.
    const group = { ...face, directMessages: false, channelIds: ["g"] };
    expect(obstacleOf(group, "g", true)).toBeNull();
    expect(
      obstacleOf({ ...group, quietChannelIds: ["g"] }, "g", true)?.text,
    ).toBe("Ada can't answer here: whoever runs it isn't in this group.");
    expect(why({ awake: false })).toBe("AWAY");
    expect(why({ mayAsk: false })).toBe("NOT_YOU");
    // Directly, no channel matters.
    expect(why({ channelIds: [] }, null)).toBeNull();
    expect(why({ directMessages: false }, null)).toBe("NOT_YOU");
    // The two are set apart.
    expect(why({ directMessages: false })).toBeNull();
    expect(why({ mayAsk: false }, null)).toBeNull();
  });
  it("says the server's reason for being away", () => {
    const away = { ...face, awake: false, awayWhy: "Someone paused it." };
    expect(obstacleOf(away, "general")?.text).toBe(
      "Ada can't answer now. Someone paused it.",
    );
  });
});
