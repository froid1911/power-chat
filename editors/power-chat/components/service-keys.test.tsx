/** Keys, other owners and closed channels of a bot that a service answers for. */
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { ChatApi } from "../lib/api.js";
import type { ServiceBot } from "../lib/bot-directory.js";
import type { OutgoingSettings, OutgoingWebhook } from "../lib/services-api.js";
import type { ServerState } from "../lib/server.js";

// Drawn once, as on a server: a store is what it is now.
vi.mock("react", async (real) => ({
  ...(await real<object>()),
  useSyncExternalStore: (_watch: unknown, now: () => unknown) => now(),
}));
vi.mock("@powerhousedao/reactor-browser", async (real) => ({
  ...(await real<object>()),
  useRenown: () => null,
  useRenownUrl: () => undefined,
}));
vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });

const { BotList } = await import("./BotList.js");
const { OutgoingDetails } = await import("./OutgoingDetails.js");
const { OutgoingForm } = await import("./OutgoingForm.js");
const { ServiceProfile } = await import("./ServiceProfile.js");
const { KeyUses } = await import("./ServiceKeys.js");
const { readsAlongHint, serviceHint, servicesIn, suggestServices } =
  await import("../lib/bot-directory.js");

const nothing = () => undefined;
const words = (what: ReactNode) =>
  renderToStaticMarkup(what)
    .replace(/<[^>]*>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ");

const TOM = `0x${"1".repeat(40)}`;
const ANA = `0x${"2".repeat(40)}`;
const MIA = `0x${"3".repeat(40)}`;
const state = {
  members: [
    { id: TOM, name: "Tom", roleIds: ["admin"] },
    { id: ANA, name: "Ana", roleIds: ["admin"] },
    { id: MIA, name: "Mia", roleIds: [] },
  ],
  roles: [
    { id: "everyone", name: "everyone", permissions: [] },
    { id: "admin", name: "Admin", permissions: ["ADMINISTRATOR"] },
  ],
  categories: [],
  channels: [
    { id: "general", name: "general", kind: "TEXT", private: false },
    { id: "plans", name: "plans", kind: "TEXT", private: true, access: [] },
  ],
} as unknown as ServerState;

const key = {
  ...{ id: "k1", hint: "ab12", lastUsedAt: null },
  madeAt: "2026-12-27T10:00:00.000Z",
};
const bot = (more: Partial<OutgoingWebhook> = {}): OutgoingWebhook => ({
  ...{ id: "o1", name: "Fleet", color: null, picture: null, word: "fleet" },
  ...{ channelIds: ["general", "plans"], host: "", hasSecret: false },
  ...{ who: "OWNER", people: [], answers: true, paused: false },
  ...{ standing: "ON", isMine: true, madeBy: TOM, madeByName: "Tom" },
  ...{ createdAt: "2026-12-20T10:00:00.000Z", lastAt: null, lastResult: null },
  ...{ via: "PULL", scopes: [], keys: [], isAsking: false, hasOwner: true },
  ...{ quietChannelIds: [], turnedPrivateIds: [], offeredTo: null },
  ...more,
});
/** As an older server tells of one. */
const before = (more: Partial<OutgoingWebhook> = {}): OutgoingWebhook => ({
  ...bot({ host: "hooks.example" }),
  ...{ via: undefined, scopes: undefined, keys: undefined },
  ...{ isAsking: undefined, hasOwner: undefined, offeredTo: undefined },
  ...{ quietChannelIds: undefined, turnedPrivateIds: undefined },
  ...more,
});
const theirs = { isMine: false, madeBy: ANA, madeByName: "Ana" };
const settings = (more: Partial<OutgoingSettings> = {}): OutgoingSettings => ({
  ...{ webhooks: [], available: true, whyNot: null, provesPeople: true },
  ...{ hasPublicAddress: true, keysAvailable: true },
  callsAt: "https://chat.example/bots/v1",
  ...more,
});
const page = (of: OutgoingWebhook, more?: Partial<OutgoingSettings>) =>
  words(
    <OutgoingDetails
      state={state}
      me={{ id: TOM, name: "Tom", color: "#fff", signedIn: true }}
      api={{ webhookUrl: ({ url }) => url } as ChatApi}
      serverId="s1"
      driveId={null}
      run={() => Promise.resolve(true)}
      manage={() => Promise.resolve()}
      busy={false}
      webhook={of}
      settings={settings(more)}
      made={false}
      guide="any"
      onGuide={nothing}
      change={() => Promise.resolve(true)}
      onEdit={nothing}
      onDelete={nothing}
      onBack={nothing}
    />,
  );
const form = (of: OutgoingWebhook | null, more?: Partial<OutgoingSettings>) =>
  words(
    <OutgoingForm
      state={state}
      meId={TOM}
      settings={settings(more)}
      webhook={of}
      busy={false}
      guide="any"
      onGuide={nothing}
      onSave={nothing}
      onCancel={nothing}
    />,
  );

const OLD = { keysAvailable: undefined, callsAt: undefined };

describe("the form", () => {
  it("asks how the messages get there, and wants no address to fetch", () => {
    expect(form(null)).toContain("How it gets its messages");
    expect(form(null)).toContain("Address");
    const text = form(bot());
    expect(text).toContain("It fetches them itself, with a key");
    expect(text).not.toContain("Address");
    expect(text).not.toContain("Secret");
    expect(text).toContain("gives orders to your program");
  });
  it("asks nothing where there are no keys", () => {
    for (const keysAvailable of [undefined, false])
      expect(form(null, { keysAvailable })).not.toContain("How it gets");
  });
  it("says that a channel which became private is still closed", () => {
    const text = form(bot({ turnedPrivateIds: ["plans"] }));
    expect(text).toContain("It gets nothing from plans yet");
  });
});

describe("its page", () => {
  it("has its keys, its rights and whether its program asks", () => {
    const text = page(bot({ keys: [key], scopes: ["messages:write"] }));
    for (const said of [
      ...["pcb_…ab12", "never used", "Revoke", "Make another key"],
      ...["Write by itself", "Mention people", "Isn't asking now"],
      ...["A program that you run", "How to connect your program"],
      ...["SERVER=", "https://chat.example/bots/v1", "Hand it over"],
    ])
      expect(text).toContain(said);
    expect(page(bot({ isAsking: true }))).toContain("Is asking for messages");
    const two = page(bot({ keys: [key, { ...key, id: "k2" }] }));
    expect(two).toContain("There are two. Revoke one first.");
  });
  it("shows another administrator neither keys nor a hand-over", () => {
    const text = page(bot({ ...theirs, keys: [key] }));
    expect(text).toContain("a program of theirs fetches its messages");
    for (const said of ["pcb_", "Hand it over", "Write by itself"])
      expect(text).not.toContain(said);
  });
  it("is as before with an older server", () => {
    const text = page(before(), OLD);
    expect(text).toContain("How to connect your service");
    for (const said of ["Keys", "Hand it over", "with a key", "take it over"])
      expect(text).not.toContain(said);
    expect(page(before(theirs), OLD)).toContain("Ana runs it");
  });
  it("says who can accept it, and what happens then", () => {
    const text = page(bot({ ...theirs, offeredTo: TOM }));
    expect(text).toContain("Ana offers you this bot.");
    expect(text).toContain("Its keys end, and so do the addresses");
    expect(text).toMatch(/Accept.*Decline/);
    const push = { ...theirs, offeredTo: TOM, via: "PUSH" as const };
    expect(page(bot({ ...push, host: "hooks.example" }))).toContain(
      "go on to the same address, hooks.example",
    );
    expect(page(bot({ offeredTo: ANA }))).toContain("Take the offer back");
    expect(page(bot({ ...theirs, offeredTo: ANA }))).not.toContain("Accept");
  });
  it("can be taken over once its owner is no administrator", () => {
    const gone = { hasOwner: false, standing: "MAKER_GONE" as const };
    expect(page(bot({ ...theirs, ...gone }))).toContain("Take it over");
    expect(page(bot(theirs))).not.toContain("Take it over");
    // It comes without an address.
    expect(page(bot({ via: "PUSH" }))).toContain("It has no address yet.");
  });
  it("asks its owner about a channel that became private", () => {
    const closed = { turnedPrivateIds: ["plans"] };
    const mine = page(bot(closed));
    expect(mine).toContain("became private");
    expect(mine).toMatch(/Allow it there.*Remove the channel/);
    const other = page(bot({ ...closed, ...theirs }));
    expect(other).toContain("until Ana allows it");
    expect(other).not.toContain("Allow it there");
    // Without a key and with an address, it goes on as always.
    const push = bot({ ...closed, via: "PUSH", host: "hooks.example" });
    expect(page(push)).not.toContain("became private");
  });
  it("lets every administrator have it answer again", () => {
    const quiet = { quietChannelIds: ["general"], ...theirs };
    const text = page(bot(quiet));
    expect(text).toContain("Someone made it quiet in general");
    expect(text).toContain("Let it answer again");
  });
});

it("lists what was written with a key, and leads there", () => {
  const at = "2026-12-27T10:00:00.000Z";
  const use = { messageId: "m1", channelId: "general", hint: "ab12" };
  const list = (channelId: string, changedAt: string | null) =>
    words(
      <KeyUses
        uses={[{ ...use, channelId, writtenAt: at, changedAt }]}
        state={state}
        onOpen={nothing}
      />,
    );
  expect(list("general", null)).toMatch(
    /Written in #general, with …ab12 .*Open/,
  );
  expect(list("general", at)).toContain("Written, then changed");
  expect(list("gone", null)).not.toContain("Open");
});

it("has an offer first in the list, for whom it is", () => {
  const list = (meId: string) =>
    words(
      <BotList
        state={state}
        meId={meId}
        bots={[]}
        services={[
          bot({ id: "o0", name: "Older" }),
          bot({
            ...{ ...theirs, offeredTo: TOM, offeredToName: "Tom" },
            createdAt: "2026-12-21T10:00:00.000Z",
          }),
          bot({ id: "o2", name: "Lost", ...theirs, hasOwner: false }),
        ]}
        mayAdd={{ ai: true, service: true }}
        whyNone={null}
        busy={false}
        gone="DELETED"
        onOpen={nothing}
        onOpenService={nothing}
        onNew={nothing}
        onPauseAll={nothing}
      />,
    );
  expect(list(TOM)).toMatch(/Ana offers it to you.*Older/);
  expect(list(TOM)).toContain("You can take it over.");
  expect(list(MIA)).toMatch(/Older.*Offered to Tom/);
  expect(list(TOM)).toContain("Its program isn't asking for messages");
});

describe("reading along", () => {
  const reading = (more: Partial<OutgoingWebhook> = {}) =>
    bot({ readsAlongIn: [], ...more });
  it("is offered to its owner for each of its channels, and off", () => {
    const text = page(reading());
    expect(text).toContain("Reading along");
    expect(text.match(/Let it read along/g)).toHaveLength(2);
    expect(text).not.toContain("Reads along in");
    // Nobody else switches it on, and all administrators see where it is.
    const seen = page(reading({ ...theirs, readsAlongIn: ["general"] }));
    expect(seen).not.toContain("Let it read along");
    expect(seen).toMatch(/Reads along in\s+general/);
    // An older server knows nothing of it.
    expect(page(before())).not.toContain("Reading along");
  });
  it("can be stopped where it is on, and waits while the bot is paused", () => {
    const on = reading({ readsAlongIn: ["general"] });
    expect(page(on)).toMatch(/general\s+Reads along\s+Stop/);
    const paused = { ...on, paused: true, standing: "PAUSED" as const };
    expect(page(paused)).toContain("Reads along once it isn't paused");
  });
  it("isn't offered where nobody can be sure who writes, or it is closed", () => {
    const text = page(reading(), { provesPeople: false });
    expect(text).toContain("no bot can read along here");
    expect(text).not.toContain("Let it read along");
    const quiet = page(reading({ quietChannelIds: ["general"] }));
    expect(quiet.match(/Let it read along/g)).toHaveLength(1);
    expect(quiet).toContain("Closed to it now");
    // Orders go on to an address in a channel that became private, and its
    // owner can switch this on there, too, now that they know.
    const shut = { turnedPrivateIds: ["plans"], host: "hooks.example" };
    const waysOn = (more: Partial<OutgoingWebhook>) =>
      page(reading({ ...shut, ...more })).match(/Let it read along/g)?.length;
    expect(waysOn({ via: "PUSH" })).toBe(2);
    expect(waysOn({ via: "PULL" })).toBe(1);
  });
  it("ends with another owner, which both are told", () => {
    const offered = { ...theirs, offeredTo: TOM, readsAlongIn: ["general"] };
    expect(page(reading(offered))).toContain(
      "It no longer reads along anywhere, until you let it.",
    );
  });
});

describe("an address of its own", () => {
  const url = "https://chat.example/webhooks/token-1";
  const own = {
    ...{ channelId: "general", url, passesOn: false },
    madeAt: "2026-12-27T10:00:00.000Z",
  };
  const pushes = { via: "PUSH" as const, host: "hooks.example" };
  it("is offered to its owner, and an older server knows nothing of it", () => {
    const text = page(bot({ ...pushes, ownAddress: null }));
    expect(text).toContain("An address of its own");
    expect(text).toContain("Make an address");
    expect(page(before())).not.toContain("An address of its own");
    expect(page(bot({ ...theirs, ownAddress: null }))).not.toContain(
      "An address of its own",
    );
    const unsure = page(bot({ ownAddress: null }), { provesPeople: false });
    expect(unsure).toContain("so no bot can have an address of its own here");
    expect(unsure).not.toContain("Make an address");
  });
  it("is hidden until its owner wants to see it, and can be renewed", () => {
    const text = page(bot({ ...pushes, ownAddress: own }));
    expect(text).not.toContain("token-1");
    for (const what of [
      "Doesn't go to its service",
      "Let it go to the service",
      "New address",
      "Take it away",
      "What the service gets",
      "What arrived lately",
      '"saidBy": "stranger"',
    ]) {
      expect(text.replaceAll("&quot;", '"')).toContain(what);
    }
    // There is nothing to sign with here.
    expect(text).not.toContain("choose GitHub here under Change");
  });
  it("shows other administrators what it does, and nothing to press", () => {
    const text = page(
      bot({ ...theirs, ownAddress: { ...own, url: null, passesOn: true } }),
    );
    expect(text).toContain("Goes to its service, too");
    expect(text).toContain("Only Ana sees the address");
    for (const what of ["New address", "Take it away", "Copy", "Stop"]) {
      expect(text).not.toContain(what);
    }
  });
  it("says when nothing goes there: while paused, or closed to it", () => {
    const on = { ...pushes, ownAddress: { ...own, passesOn: true } };
    const paused = page(
      bot({ ...on, paused: true, standing: "PAUSED" as const }),
    );
    expect(paused).toContain("Takes nothing while paused");
    expect(paused).toContain("Goes to its service once it isn't paused");
    expect(page(bot({ ...on, quietChannelIds: ["general"] }))).toContain(
      "Closed to it now",
    );
  });
  it("asks its owner when the channel became private, also without a key", () => {
    const text = page(
      bot({
        ...{ ...pushes, turnedPrivateIds: ["plans"] },
        ownAddress: { ...own, channelId: "plans" },
      }),
    );
    expect(text).toContain("Closed to it now");
    expect(text).toContain(
      "What others send to its own address doesn't appear in it until you allow it.",
    );
    expect(text).toContain("Allow it there");
    // Its orders go on as before, so nothing is said of another channel.
    const elsewhere = { ...pushes, turnedPrivateIds: ["plans"] };
    expect(page(bot({ ...elsewhere, ownAddress: own }))).not.toContain(
      "became private",
    );
  });
  it("ends with another owner, which both are told", () => {
    const offered = { ...theirs, offeredTo: TOM, readsAlongIn: ["general"] };
    expect(page(reading(offered))).toContain(
      "It no longer reads along anywhere, until you let it.",
    );
  });
});

describe("an address of its own", () => {
  const url = "https://chat.example/webhooks/token-1";
  const own = {
    ...{ channelId: "general", url, passesOn: false },
    madeAt: "2026-12-27T10:00:00.000Z",
  };
  const pushes = { via: "PUSH" as const, host: "hooks.example" };
  it("is offered to its owner, and an older server knows nothing of it", () => {
    const text = page(bot({ ...pushes, ownAddress: null }));
    expect(text).toContain("An address of its own");
    expect(text).toContain("Make an address");
    expect(page(before())).not.toContain("An address of its own");
    expect(page(bot({ ...theirs, ownAddress: null }))).not.toContain(
      "An address of its own",
    );
    const unsure = page(bot({ ownAddress: null }), { provesPeople: false });
    expect(unsure).toContain("so no bot can have an address of its own here");
    expect(unsure).not.toContain("Make an address");
  });
  it("is hidden until its owner wants to see it, and can be renewed", () => {
    const text = page(bot({ ...pushes, ownAddress: own }));
    expect(text).not.toContain("token-1");
    for (const what of [
      "Doesn't go to its service",
      "Let it go to the service",
      "New address",
      "Take it away",
      "What the service gets",
      "What arrived lately",
      '"saidBy": "stranger"',
    ]) {
      expect(text.replaceAll("&quot;", '"')).toContain(what);
    }
    // There is nothing to sign with here.
    expect(text).not.toContain("choose GitHub here under Change");
  });
  it("shows other administrators what it does, and nothing to press", () => {
    const text = page(
      bot({ ...theirs, ownAddress: { ...own, url: null, passesOn: true } }),
    );
    expect(text).toContain("Goes to its service, too");
    expect(text).toContain("Only Ana sees the address");
    for (const what of ["New address", "Take it away", "Copy", "Stop"]) {
      expect(text).not.toContain(what);
    }
  });
  it("says when nothing goes there: while paused, or closed to it", () => {
    const on = { ...pushes, ownAddress: { ...own, passesOn: true } };
    const paused = page(
      bot({ ...on, paused: true, standing: "PAUSED" as const }),
    );
    expect(paused).toContain("Takes nothing while paused");
    expect(paused).toContain("Goes to its service once it isn't paused");
    expect(page(bot({ ...on, quietChannelIds: ["general"] }))).toContain(
      "Closed to it now",
    );
  });
  it("asks its owner when the channel became private, also without a key", () => {
    const text = page(
      bot({
        ...{ ...pushes, turnedPrivateIds: ["plans"] },
        ownAddress: { ...own, channelId: "plans" },
      }),
    );
    expect(text).toContain("Closed to it now");
    expect(text).toContain(
      "What others send to its own address doesn't appear in it until you allow it.",
    );
    expect(text).toContain("Allow it there");
    // Its orders go on as before, so nothing is said of another channel.
    const elsewhere = { ...pushes, turnedPrivateIds: ["plans"] };
    expect(page(bot({ ...elsewhere, ownAddress: own }))).not.toContain(
      "became private",
    );
  });
  it("tells an owner who isn't signed in why no address is there", () => {
    const text = page(bot({ ...pushes, ownAddress: { ...own, url: null } }));
    expect(text).toContain("Sign in with Renown to see the address");
  });
  it("ends with another owner, which both are told", () => {
    const offered = { ...theirs, offeredTo: TOM, ownAddress: own };
    expect(page(bot(offered))).toContain(
      "The address of its own that others send to ends, and you make a new one.",
    );
  });
});

describe("for members", () => {
  const fleet = (more: Partial<ServiceBot> = {}): ServiceBot => ({
    ...{ kind: "SERVICE", id: "webhook:o1", name: "Fleet", handle: "fleet" },
    ...{ color: null, picture: null, purpose: "", owner: ANA },
    ...{ ownerName: "Ana", awake: true, awayWhy: null, mayAsk: true },
    ...{ channelIds: ["general", "plans"], textsGoTo: "a program" },
    ...{ who: "EVERYONE", isPulled: true, quietChannelIds: [] },
    turnedPrivateIds: [],
    ...more,
  });
  const hint = (of: ServiceBot, meId = TOM) =>
    serviceHint("@fleet hi", null, [of], "general", meId);
  it("says whose program gets what one writes", () => {
    expect(hint(fleet())?.text).toBe("This goes to a program that Ana runs.");
    expect(hint(fleet(), ANA)?.text).toContain("a program that you run");
    const card = (quiet: Parameters<typeof ServiceProfile>[0]["quiet"]) =>
      words(
        <ServiceProfile
          bot={fleet()}
          state={state}
          meId={TOM}
          onAsk={null}
          quiet={quiet}
        />,
      );
    expect(card(null)).toContain("goes to a program that Ana runs .");
    expect(card(null)).not.toContain("Quiet in this channel");
    expect(card({ on: false, change: nothing })).toContain(
      "Quiet in this channel",
    );
  });
  it("sees at any time which bots read along, and who runs them", () => {
    const reads = fleet({ readsAlongIn: ["general"] });
    const pushes = fleet({
      ...{ id: "webhook:o2", name: "Scout", handle: "scout", isPulled: false },
      ...{ textsGoTo: "scout.example", readsAlongIn: ["general", "plans"] },
    });
    const line = (bots: ServiceBot[], channelId = "general", meId = TOM) =>
      readsAlongHint(bots, channelId, meId);
    expect(line([reads])).toBe(
      "Fleet reads along: what people write here goes to a program that Ana runs.",
    );
    expect(line([reads], "general", ANA)).toContain("a program that you run.");
    expect(line([reads, pushes])).toBe(
      "2 bots read along, and get what people write here: Fleet (a program that Ana runs); Scout (scout.example, which Ana runs).",
    );
    expect(line([reads, pushes], "plans")).toMatch(/^Scout reads along/);
    expect(line([fleet(), fleet({ readsAlongIn: [] })])).toBeNull();
    // A line that is missing would say that nobody does.
    const unsure = "It can't be checked right now which bots read along here.";
    expect(readsAlongHint([], "general", TOM, true)).toBe(unsure);
    expect(readsAlongHint([reads], "general", TOM, true)).toBe(
      `${line([reads])} ${unsure}`,
    );
    // It gets this one, although it isn't written to it.
    const inside = (of: ServiceBot) =>
      serviceHint("ask @fleet about it", null, [of], "general", TOM);
    expect(inside(fleet())?.text).toContain("only gets messages that begin");
    expect(inside(reads)).toBeNull();
    const card = (of: ServiceBot) =>
      words(
        <ServiceProfile
          bot={of}
          state={state}
          meId={TOM}
          onAsk={null}
          quiet={null}
        />,
      );
    expect(card(reads)).toContain("reads along in #general");
    expect(card(reads)).toContain("every message that people write there");
    expect(card(reads)).not.toContain("doesn't read along");
    expect(card(fleet())).toContain(
      "It doesn't read along in any channel that you see.",
    );
  });
  it("sees on its card where others can write through it", () => {
    const card = (of: ServiceBot) =>
      words(
        <ServiceProfile
          bot={of}
          state={state}
          meId={TOM}
          onAsk={null}
          quiet={null}
        />,
      );
    expect(card(fleet())).not.toContain("address of its own");
    const arrives = { arrivesIn: ["general"], passesOnIn: [] };
    expect(card(fleet(arrives))).toContain(
      "appears in #general as its message, and doesn't go to its service.",
    );
    expect(card(fleet({ ...arrives, passesOnIn: ["general"] }))).toContain(
      "and goes to its service, too. Anybody who has that address may have written it.",
    );
  });
  it("offers none in a channel that is closed to it, and says why", () => {
    const quiet = fleet({ quietChannelIds: ["general"] });
    expect(
      suggestServices(servicesIn([fleet()], "general"), "fl"),
    ).toHaveLength(1);
    expect(servicesIn([quiet], "general")).toEqual([]);
    expect(servicesIn([quiet], "plans")).toHaveLength(1);
    expect(hint(quiet)).toEqual({
      ...{ text: "Fleet is quiet in this channel.", leaves: false },
      quiet,
    });
    const shut = fleet({ turnedPrivateIds: ["general"] });
    expect(servicesIn([shut], "general")).toEqual([]);
    expect(hint(shut)?.text).toContain("until Ana allows it");
    expect(hint(shut, ANA)?.text).toContain("until you allow it");
  });
});
