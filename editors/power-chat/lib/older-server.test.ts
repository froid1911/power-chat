/** The app is often newer than the Switchboard it talks to. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ChatApi } from "./api.js";
import { NEW_BOT } from "./bots.js";

vi.mock("@powerhousedao/reactor-browser", () => ({
  ambientRenownTokenProvider: () => Promise.resolve("token"),
}));

const api = new ChatApi("https://sb.example/graphql", "0xme");
const settings = {
  publicKey: "key-1",
  level: "MENTIONS",
  mutedUntil: null,
  mutedChannels: [],
};
let asked: string[] = [];
/**
 * Answers as Switchboard does where it doesn't know a field. With `schema`, it
 * tells what is in each type; without, it can't be asked that.
 */
const serve = (
  unknown: string | null,
  data: object,
  schema: Record<string, string[]> | null = null,
) => {
  asked = [];
  vi.stubGlobal("fetch", (_url: string, init: { body: string }) => {
    const { query, variables } = JSON.parse(init.body) as {
      query: string;
      variables: Record<string, string>;
    };
    if (query.includes("__type(")) {
      const fields = schema?.[variables.type]?.map((name) => ({ name }));
      return Promise.resolve(
        Response.json({ data: { __type: fields ? { fields } : null } }),
      );
    }
    asked.push(query);
    const refused = unknown !== null && query.includes(unknown);
    const message = `Cannot query field "${unknown}" on type "Some".`;
    return Promise.resolve(
      Response.json(refused ? { errors: [{ message }] } : { data }),
    );
  });
};
beforeEach(() => serve(null, {}));
afterEach(() => vi.unstubAllGlobals());

it("doesn't know whether someone chose what to hear of: they aren't asked", async () => {
  const known = { ...settings, chosen: true };
  serve("chosen", { powerChatPushSettings: settings });
  expect(await api.pushSettings("s1")).toEqual(known);
  serve("chosen", { powerChatPushLevel: settings });
  expect(await api.pushLevel("s1", "MENTIONS")).toEqual(known);
  serve("chosen", { powerChatMute: settings });
  expect(await api.mute("s1", null, 60)).toEqual(known);
  expect(asked).toHaveLength(2);
  // A newer one is asked once, and believed.
  serve(null, { powerChatPushSettings: { ...settings, chosen: false } });
  expect((await api.pushSettings("s1")).chosen).toBe(false);
  expect(asked).toHaveLength(1);
});

it("can't send a test, which is said in words", async () => {
  serve("powerChatPushTest", {});
  await expect(api.pushTest("s1", "https://push.example/1")).rejects.toThrow(
    /^Test notifications aren't available here yet\.$/,
  );
});

it("has no conversations, so nobody waits for them", async () => {
  serve("powerChatConversations", {});
  expect(await api.talks()).toEqual([]);
});

it("runs no web page, which is no reason to do without files", async () => {
  const path = "/api/power-chat/run";
  serve("runPath", { powerChatFeatures: { filesPath: "/files" } });
  expect(await api.runUrl()).toBeNull();
  expect((await api.features()).filesPath).toBe("/files");
  // A newer one says where, and isn't told who is looking.
  serve(null, { powerChatFeatures: { runPath: path } });
  expect(await api.runUrl()).toBe(`https://sb.example${path}`);
});

it("has no webhooks, and tells the rest of what it offers", async () => {
  serve("webhooks", { powerChatFeatures: { filesPath: "/files" } });
  const features = await api.features();
  expect(features.filesPath).toBe("/files");
  expect(features.webhooks).toBeUndefined();
  expect(asked).toHaveLength(2);
  // Updated since: it is asked again, not remembered as an old one.
  serve(null, { powerChatFeatures: { filesPath: "/files", webhooks: true } });
  expect((await api.features()).webhooks).toBe(true);
  expect(asked).toHaveLength(1);
});

it("says any other error as it is", async () => {
  vi.stubGlobal("fetch", () =>
    Promise.resolve(Response.json({ errors: [{ message: "Sign in" }] })),
  );
  await expect(api.pushSettings("s1")).rejects.toThrow("Sign in");
  await expect(api.pushTest("s1", "e")).rejects.toThrow("Sign in");
  await expect(api.talks()).rejects.toThrow("Sign in");
});

it("has webhooks and no bots, or neither", async () => {
  serve("bots", { powerChatFeatures: { webhooks: true } });
  expect(await api.features()).toEqual({ webhooks: true });
  expect(asked).toHaveLength(2);
  serve(null, { powerChatFeatures: { webhooks: true, bots: true } });
  expect((await api.features()).bots).toBe(true);
  expect(asked).toHaveLength(1);
});

it("is asked what bots do only where there are some", async () => {
  const page = { addEventListener() {}, removeEventListener() {} };
  vi.stubGlobal("window", page);
  vi.stubGlobal("document", { ...page, hidden: false });
  const urls: string[] = [];
  const listen = async (unknown: string | null, features: object) => {
    serve(unknown, { powerChatFeatures: features });
    const answer = globalThis.fetch;
    vi.stubGlobal("fetch", (url: string, init: { body: string }) => {
      if (!url.includes("/stream")) return answer(url, init);
      urls.push(new URL(url).searchParams.get("query") ?? "");
      return new Promise(() => undefined);
    });
    urls.length = 0;
    const stop = api.events("s1", () => undefined);
    await vi.waitFor(() => expect(urls).not.toHaveLength(0));
    await api.features();
    await new Promise((resolve) => setTimeout(resolve, 20));
    stop();
    return urls.map((query) => query.includes("botWork"));
  };
  // It turns out while it listens: it is asked once more, with them.
  expect(await listen("bots", { webhooks: true })).toEqual([true, false]);
  expect(await listen(null, { webhooks: true, bots: true })).toEqual([
    false,
    true,
  ]);
  expect(await listen(null, { webhooks: true, bots: true })).toEqual([true]);
});

it("doesn't say which model a bot uses", async () => {
  serve("modelName", { powerChatBotFaces: [{ id: "bot:1" }] });
  expect(await api.botFaces("s1")).toEqual([{ id: "bot:1" }]);
});

it("has bots that read no other apps, and is asked nothing about them", async () => {
  const old = { webhooks: true, bots: true, botKeys: true };
  serve("botApps", { powerChatFeatures: old });
  expect(await api.features()).toEqual(old);
  expect(asked).toHaveLength(2);
  expect(asked[1]).toMatch(/webhooks bots botKeys /);
  serve(null, { powerChatBots: [], powerChatBotRuns: [], powerChatTryBot: {} });
  await api.bots("s1", "0xme");
  await api.botRuns("s1", "0xme", "1", null);
  await api.tryBot("s1", "0xme", "1", "Hi", []);
  expect(asked.join()).not.toMatch(/ apps| documents/);
  // A newer one is.
  serve(null, { powerChatFeatures: { ...old, botApps: true } });
  await api.features();
  serve(null, { powerChatBots: [], powerChatBotRuns: [], powerChatTryBot: {} });
  await api.bots("s1", "0xme");
  await api.botRuns("s1", "0xme", "1", null);
  await api.tryBot("s1", "0xme", "1", "Hi", []);
  expect(asked.map((q) => / apps /.test(q) || / documents /.test(q))).toEqual([
    true,
    true,
    true,
  ]);
});

it("says which model a bot uses, and not which apps it reads, or neither", async () => {
  const old = new ChatApi("https://older.example/graphql", "0xme");
  serve(" apps", { powerChatBotFaces: [] });
  const answer = globalThis.fetch;
  // As the validator words it: without the blank.
  vi.stubGlobal("fetch", async (url: string, init: { body: string }) => {
    const text = await (await answer(url, init)).text();
    return Response.json(JSON.parse(text.replace(/\\" apps/, '\\"apps')));
  });
  expect(await old.botFaces("s1")).toEqual([]);
  expect(asked.at(-1)).toMatch(/modelName/);
  expect(asked.at(-1)).not.toMatch(/ apps/);
  const tries = asked.length;
  await old.botFaces("s1");
  expect(asked).toHaveLength(tries + 1);
});

it("doesn't say which bots think on a computer, and still says all the rest", async () => {
  const old = new ChatApi("https://no-on-computer.example/graphql", "0xme");
  serve("onComputer", { powerChatBotFaces: [] });
  expect(await old.botFaces("s1")).toEqual([]);
  expect(asked.at(-1)).toMatch(/modelName apps/);
  const all = { bots: [], unread: [] };
  serve("onComputer", { all });
  expect(await old.services.directory("s1")).toEqual(all);
  expect(asked.at(-1)).toMatch(/isPulled/);
  expect(asked.at(-1)).not.toMatch(/onComputer/);
});

it("has bots without longer work, and is told nothing of its limits", async () => {
  const old = new ChatApi("https://no-tasks.example/graphql", "0xme");
  const known = { webhooks: true, bots: true, botKeys: true, botApps: true };
  serve("botTasks", { powerChatFeatures: known });
  expect(await old.features()).toEqual(known);
  const input = { ...NEW_BOT, name: "Ada", taskLimitUsd: 2, taskMinutes: 45 };
  const act = async () => {
    serve(null, { powerChatBots: [], powerChatBotRuns: [] });
    await old.saveBot("s1", "0xme", null, input);
    await old.bots("s1", "0xme");
    await old.botRuns("s1", "0xme", "1", null);
  };
  await act();
  expect(asked.join()).not.toMatch(/taskLimitUsd|taskMinutes| task /);
  // Updated since.
  serve(null, { powerChatFeatures: { ...known, botTasks: true } });
  await old.features();
  await act();
  expect(asked[0]).toMatch(/taskMinutes:\$taskMinutes/);
  expect(asked[1]).toMatch(/taskLimitUsd taskMinutes/);
  expect(asked[2]).toMatch(/ task /);
});

it("tells of what it knows when it doesn't know the newest", async () => {
  const page = { addEventListener() {}, removeEventListener() {} };
  vi.stubGlobal("window", page);
  vi.stubGlobal("document", { ...page, hidden: false });
  const newer = new ChatApi("https://went-back.example/graphql", "0xme");
  const all = { webhooks: true, bots: true, botTasks: true };
  serve(null, { powerChatFeatures: all });
  await newer.features();
  const asks: string[] = [];
  vi.stubGlobal("fetch", (url: string) => {
    const query = new URL(url).searchParams.get("query") ?? "";
    asks.push(query);
    return query.includes("botTask")
      ? Promise.resolve(new Response("", { status: 400 }))
      : new Promise(() => undefined);
  });
  const stop = newer.events("s1", () => undefined);
  await vi.waitFor(() => expect(asks).toHaveLength(2));
  stop();
  expect(asks.map((query) => query.includes("botWork"))).toEqual([true, true]);
  expect(asks[1]).not.toContain("botTask");
});

it("has bots that change nothing, and is asked nothing about it", async () => {
  const old = new ChatApi("https://no-changes.example/graphql", "0xme");
  const known = { webhooks: true, bots: true, botApps: true, botJobs: true };
  serve("botChanges", { powerChatFeatures: known });
  expect(await old.features()).toEqual(known);
  serve(null, { powerChatBotApps: [], powerChatSetBotApp: [] });
  await old.botApps("s1", "0xme", "1");
  expect(asked.join()).not.toMatch(/ changes /);
  // Updated since.
  serve(null, { powerChatFeatures: { ...known, botChanges: true } });
  await old.features();
  serve(null, { powerChatBotApps: [], powerChatSetBotApp: [] });
  await old.botApps("s1", "0xme", "1");
  await old.setBotApp("s1", "0xme", "1", "v", { topics: null, types: null });
  for (const query of asked)
    expect(query).toMatch(/ changes { name label about careful mode }/);
});

it("has bots that no webhook starts, and is asked nothing about it", async () => {
  const old = new ChatApi("https://no-triggers.example/graphql", "0xme");
  const known = { webhooks: true, bots: true, outgoingWebhooks: true };
  serve("botTriggers", { powerChatFeatures: known });
  expect(await old.features()).toEqual(known);
  serve(null, { powerChatBotRuns: [] });
  await old.botRuns("s1", "0xme", "1");
  expect(asked.join()).not.toContain("byWebhook");
  // Updated since.
  serve(null, { powerChatFeatures: { ...known, botTriggers: true } });
  await old.features();
  serve(null, { powerChatBotRuns: [] });
  await old.botRuns("s1", "0xme", "1");
  expect(asked[0]).toContain(" byWebhook }");
});

it("is asked for all changes on the screen in one request", async () => {
  serve(null, { c0: { id: "a" }, c1: null });
  expect(await api.botChanges(["a", "b"])).toEqual([{ id: "a" }]);
  expect(asked).toHaveLength(1);
  expect(asked[0]).toMatch(
    /^query\(\$viewerId:String!,\$id0:String!,\$id1:String!\){ c0:powerChatBotChange\(id:\$id0,viewerId:\$viewerId\){.+} c1:powerChatBotChange\(id:\$id1/,
  );
});

it("still shows and decides cards where signatures aren't known", async () => {
  const old = new ChatApi("https://no-signatures.example/graphql", "0xme");
  serve("needsSignature", { c0: { id: "a" } });
  expect(await old.botChanges(["a"])).toEqual([{ id: "a" }]);
  expect(asked).toHaveLength(2);
  expect(asked[0]).toContain("needsSignature");
  expect(asked[1]).not.toContain("needsSignature");
  serve("needsSignature", { powerChatDecideBotChange: { id: "a" } });
  expect(await old.decideBotChange("a", true)).toEqual({ id: "a" });
  expect(asked).toHaveLength(1);
  expect(asked[0]).not.toMatch(/needsSignature|signed/);
});

it("never retries a signed decision without the signatures", async () => {
  const here = new ChatApi("https://signatures.example/graphql", "0xme");
  serve(null, { powerChatBotChangeToSign: [] });
  expect(await here.botChangeToSign("a")).toEqual([]);
  expect(asked[0]).toContain("powerChatBotChangeToSign(id:$id,userId:$userId)");
  serve("needsSignature", {});
  await expect(here.decideBotChange("a", true, [])).rejects.toThrow();
  expect(asked).toHaveLength(1);
  expect(asked[0]).toContain("signed:$signed");
});

it("has webhooks that come in, and none that go out", async () => {
  serve("outgoingWebhooks", { powerChatFeatures: { webhooks: true } });
  expect(await api.features()).toEqual({ webhooks: true });
  serve("powerChatOutgoingWebhooks", {});
  expect(await api.services.settings("s1", "0xme")).toBeNull();
  // Anything else that goes wrong is said.
  vi.stubGlobal("fetch", () =>
    Promise.resolve(Response.json({ errors: [{ message: "Not now." }] })),
  );
  await expect(api.services.settings("s1", "0xme")).rejects.toThrow("Not now.");
});

it("doesn't keep what a service is for, which it is asked once", async () => {
  const old = new ChatApi("https://no-purpose.example/graphql", "0xme");
  serve("purpose", {
    powerChatOutgoingWebhooks: { webhooks: [] },
    c0: [],
    c1: [],
  });
  expect((await old.services.settings("s1", "0xme"))?.keepsPurpose).toBe(false);
  expect(asked).toHaveLength(2);
  // All channels in one request, and nothing asked in vain a second time.
  const here = await old.services.hereIn("s1", ["general", "plans"]);
  expect([...here.keys()]).toEqual(["general", "plans"]);
  expect(asked).toHaveLength(3);
  const newer = new ChatApi("https://purpose.example/graphql", "0xme");
  serve(null, { powerChatOutgoingWebhooks: { webhooks: [] } });
  expect((await newer.services.settings("s1", "0xme"))?.keepsPurpose).toBe(
    true,
  );
});

it("has bots and no computers, which it is asked about once", async () => {
  const old = new ChatApi("https://no-computers.example/graphql", "0xme");
  serve("computer", { powerChatBots: [{ id: "1" }] });
  expect(await old.bots("s1", "0xme")).toEqual([{ id: "1" }]);
  expect(old.linksComputers).toBe(false);
  expect(asked).toHaveLength(2);
  await old.bots("s1", "0xme");
  serve(null, { powerChatPauseBot: {} });
  await old.pauseBot("s1", "0xme", "1", true);
  expect(asked.join()).not.toMatch(/computer/);
  // A newer one is asked about them wherever a bot comes back.
  const newer = new ChatApi("https://computers.example/graphql", "0xme");
  serve(null, { powerChatBots: [], powerChatPauseBot: {} });
  await newer.bots("s1", "0xme");
  await newer.pauseBot("s1", "0xme", "1", true);
  expect(newer.linksComputers).toBe(true);
  expect(asked.map((q) => q.includes("computer { id name"))).toEqual([
    true,
    true,
  ]);
});

it("is asked for nothing in vain where its schema says what it has", async () => {
  const old = new ChatApi("https://says-no.example/graphql", "0xme");
  const data = {
    powerChatOutgoingWebhooks: { webhooks: [] },
    powerChatBots: [],
    c0: [],
  };
  const settings = () => old.services.settings("s1", "0xme");
  serve("purpose", data, {
    PowerChatOutgoingWebhook: ["id", "name"],
    PowerChatOutgoingHere: ["id", "name"],
  });
  expect((await settings())?.keepsPurpose).toBe(false);
  await old.services.hereIn("s1", ["general"]);
  expect(asked).toHaveLength(2);
  serve("computer", data, { PowerChatBotAi: ["provider"] });
  await old.bots("s1", "0xme");
  expect(old.linksComputers).toBe(false);
  expect(asked).toHaveLength(1);

  const newer = new ChatApi("https://says-yes.example/graphql", "0xme");
  serve(null, data, {
    PowerChatOutgoingWebhook: ["id", "purpose"],
    PowerChatBotAi: ["provider", "computer"],
  });
  expect((await newer.services.settings("s1", "0xme"))?.keepsPurpose).toBe(
    true,
  );
  await newer.bots("s1", "0xme");
  expect(newer.linksComputers).toBe(true);
  expect(asked).toHaveLength(2);
});

it("has no keys for services on 1.18.7, and all else as before", async () => {
  const old = new ChatApi("https://no-keys.example/graphql", "0xme");
  const all = { bots: [], unread: [] };
  serve(
    "via",
    { powerChatOutgoingWebhooks: { webhooks: [] }, saved: { id: "o1" }, all },
    {
      PowerChatOutgoingWebhook: ["id", "purpose"],
      PowerChatListedBot: ["id", "quietChannelIds"],
    },
  );
  const settings = await old.services.settings("s1", "0xme");
  expect(settings?.keepsPurpose).toBe(true);
  expect(settings?.keysAvailable).toBeUndefined();
  await old.services.save("s1", "0xme", "o1", { name: "New" });
  expect(await old.services.directory("s1")).toEqual(all);
  expect(asked).toHaveLength(3);
  expect(asked.join()).not.toMatch(
    /keysAvailable|callsAt|isPulled|turnedPrivate|ownAddress|arrivesIn/,
  );
  // One that doesn't tell what it has is asked once in vain.
  const shy = new ChatApi("https://no-keys-shy.example/graphql", "0xme");
  serve("via", { powerChatOutgoingWebhooks: { webhooks: [] } });
  expect((await shy.services.settings("s1", "0xme"))?.keepsPurpose).toBe(true);
  await shy.services.settings("s1", "0xme");
  expect(asked).toHaveLength(3);
});

it("can't list all bots at once, which it is asked a single time", async () => {
  const older = new ChatApi("https://no-directory.example/graphql", "0xme");
  serve("powerChatBotDirectory", {});
  expect(await older.services.directory("s1")).toBeNull();
  expect(await older.services.directory("s2")).toBeNull();
  expect(asked).toHaveLength(1);
  // A newer one is asked for each chat, and believed.
  const newer = new ChatApi("https://directory.example/graphql", "0xme");
  const all = { bots: [], unread: [] };
  serve(null, { all });
  expect(await newer.services.directory("s1")).toEqual(all);
  expect(await newer.services.directory("s1")).toEqual(all);
  expect(asked).toHaveLength(2);
});

it("hides channel picture controls only on servers without the query", async () => {
  serve("powerChatChannelPictures", {});
  expect(await api.channelPictures("s1")).toBeNull();
  serve(null, { powerChatChannelPictures: [] });
  expect(await api.channelPictures("s1")).toEqual(new Map());
  serve(null, {
    powerChatChannelPictures: [
      { channelId: "a", picture: "one" },
      { channelId: "b", picture: "two" },
    ],
  });
  expect(await api.channelPictures("s1")).toEqual(
    new Map([
      ["a", "one"],
      ["b", "two"],
    ]),
  );
  expect(asked).toHaveLength(1);
});

const [ME, BOT, DRIVE] = ["0xme", "1", "v"];
const EVERYTHING = { topics: null, types: null };
const APP = { driveId: DRIVE, name: DRIVE, open: true };
const CHANGE = { name: DRIVE, mode: `ASK` } as const;
const [GONE, ALL_CHOICES, ONE_CHOICE] = [
  "gone",
  "powerChatBotAppChoices(",
  "powerChatBotAppChoice(",
];
const OLD_APPS = "https://no-gone.example/graphql";
it("doesn't say whether an app is gone, and does all the same with it", async () => {
  const old = new ChatApi(OLD_APPS, ME);
  serve(GONE, { powerChatBotApps: [APP] });
  expect(await old.botApps(`s1`, ME, BOT)).toEqual([APP]);
  expect(asked).toHaveLength(2);
  // From then on it isn't asked for what it doesn't know.
  serve(GONE, { powerChatBotApps: [APP] });
  await old.botApps(`s1`, ME, BOT);
  serve(GONE, { powerChatSetBotApp: [APP] });
  const set = await old.setBotApp(`s1`, ME, BOT, DRIVE, EVERYTHING);
  expect(set).toEqual([APP]);
  serve(GONE, { powerChatSetBotAppChanges: [APP] });
  await old.setBotAppChanges(`s1`, ME, BOT, DRIVE, [CHANGE]);
  serve(GONE, { powerChatRemoveBotApp: [] });
  expect(await old.removeBotApp(`s1`, ME, BOT, DRIVE)).toEqual([]);
  expect(asked).toHaveLength(1);
  expect(asked.join()).not.toContain(GONE);
});

it("doesn't say whether changes are hidden, and does all the same", async () => {
  const old = new ChatApi("https://no-hidden.example/graphql", ME);
  serve(null, { powerChatFeatures: { bots: true, botChanges: true } });
  await old.features();
  serve("changesHidden", { powerChatBotApps: [APP] });
  expect(await old.botApps(`s1`, ME, BOT)).toEqual([APP]);
  expect(asked).toHaveLength(2);
  expect(asked[1]).toContain(" gone");
  serve("changesHidden", { powerChatBotApps: [APP] });
  await old.botApps(`s1`, ME, BOT);
  expect(asked).toHaveLength(1);
});

const OLD_CHOICES = "https://no-choice.example/graphql";
const UNKNOWN = `Cannot query field "powerChatBotAppChoice" on type "Query". Did you mean "powerChatBotAppChoices"?`;
it("tells all apps where only one is asked for", async () => {
  const old = new ChatApi(OLD_CHOICES, ME);
  const queries: string[] = [];
  const other = { ...APP, driveId: BOT };
  const errors = [{ message: UNKNOWN }];
  const data = { powerChatBotAppChoices: [other, APP] };
  vi.stubGlobal(`fetch`, (_url: string, { body }: { body: string }) => {
    const { query } = JSON.parse(body) as { query: string };
    queries.push(query);
    const isNew = query.includes(ONE_CHOICE);
    return Promise.resolve(Response.json(isNew ? { errors } : { data }));
  });
  expect(await old.botAppChoice(`s1`, ME, BOT, DRIVE)).toEqual(APP);
  expect(await old.botAppChoice(`s1`, ME, BOT, GONE)).toBeNull();
  expect(queries.map((query) => query.includes(ALL_CHOICES))).toEqual([
    false,
    true,
    true,
  ]);
  // A newer one is asked for that one only.
  serve(null, { powerChatBotAppChoice: APP });
  expect(await api.botAppChoice(`s1`, ME, BOT, DRIVE)).toEqual(APP);
  expect(asked).toHaveLength(1);
  expect(asked[0]).toContain(ONE_CHOICE);
});

it("offers nothing only where it can't say, not where asking went wrong", async () => {
  serve("powerChatFeatures", {});
  expect(await api.features()).toMatchObject({ files: false, voice: false });
  const answers = [
    () => Response.json({ errors: [{ message: "Sign in" }] }),
    () => new Response(null, { status: 401 }),
  ];
  for (const answer of answers) {
    vi.stubGlobal("fetch", () => Promise.resolve(answer()));
    await expect(api.features()).rejects.toThrow(/sign in/i);
  }
});
