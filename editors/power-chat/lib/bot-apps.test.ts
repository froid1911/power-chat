/** What a bot's page knows of its apps, when it asks, and the few words for it. */
import { describe, expect, it, vi } from "vitest";
import type { BotApp } from "./api.js";
import {
  BotAppsBook,
  lineOf,
  mayShort,
  needALook,
  readsShort,
  stateOf,
  troubleOf,
} from "./bot-apps.js";

const [VAULT, RECORDS] = ["VAULT", "RECORDS"] as const;
const [OFF, ASK, DIRECT] = ["OFF", "ASK", "DIRECT"] as const;
const [NAME, TOM] = ["Team vault", "Tom"];
const [GONE_THERE, AWAY_THERE] = [
  "A drive that is gone",
  "An app that can't be reached now",
];

const app = (more: Partial<BotApp> = {}): BotApp => ({
  ...{ driveId: NAME, name: NAME, appName: NAME, kind: VAULT, open: true },
  ...{ gone: false, topics: null, types: [], known: true, closedIn: [] },
  ...{ addedAt: NAME, addedByName: TOM },
  ...more,
});
const types = (...on: boolean[]): BotApp["types"] =>
  on.map((isOn, at) => {
    const name = `Kind ${at}`;
    return { type: name, name, count: 0, on: isOn, note: null };
  });
const records = (...on: boolean[]) =>
  app({ kind: RECORDS, types: types(...on) });
const changing = (...modes: Array<"OFF" | "ASK" | "DIRECT">) =>
  app({
    changes: modes.map((mode, at) => {
      const name = `Change ${at}`;
      return { name, label: name, about: name, careful: false, mode };
    }),
  });
const closedIn = (count: number): BotApp["closedIn"] =>
  Array.from({ length: count }, (_, at) => {
    return { channelId: `c${at}`, people: [TOM], more: 0 };
  });

describe("the few words of a row", () => {
  it.each([
    [app(), "Everything"],
    [app({ topics: [NAME] }), "1 topic"],
    [app({ topics: [NAME, TOM] }), "2 topics"],
    [app({ topics: [] }), "Some topics"],
    [records(true, true), "Everything"],
    [records(true, true, false), "2 of 3 kinds"],
    [records(false, false), "Nothing yet"],
    [records(), "Up to the app"],
  ])("say what it reads: %#", (one, words) =>
    expect(readsShort(one)).toBe(words),
  );

  it.each([
    [app(), null],
    [changing(), null],
    [changing(OFF, OFF), "Never"],
    [changing(ASK, ASK), "Asks first"],
    [changing(DIRECT), "Right away"],
    [changing(ASK, OFF, ASK, OFF, DIRECT), "3 of 5"],
    [changing(ASK, DIRECT), "2 of 2"],
  ])("say what it may change: %#", (one, words) =>
    expect(mayShort(one)).toBe(words),
  );

  const partly = app({ closedIn: closedIn(2) });
  it.each([
    [app(), null, "Works", "Reads everything"],
    [records(), null, "Works", "Reads what the app shows it"],
    [records(false), "NOTHING", "Not set up", "Reads nothing yet"],
    [partly, "CLOSED", "Not for all", "Not for everybody in 2 channels"],
    [app({ open: false }), "SHUT", "No access", "Tom can't open it"],
    [app({ open: false, gone: null }), "AWAY", "No answer", "It didn't answer"],
    [app({ open: false, gone: true }), "GONE", "Gone", "Its drive is gone"],
  ])("say how it is: %#", (one, trouble, state, line) =>
    expect([troubleOf(one), stateOf(one), lineOf(one, TOM)]).toEqual([
      trouble,
      state,
      line,
    ]),
  );

  it("know a drive that is gone also from an older server", () => {
    const old = (name: string) =>
      troubleOf(app({ gone: undefined, open: false, name }));
    expect([old(GONE_THERE), old(AWAY_THERE), old(NAME)]).toEqual([
      ...["GONE", "AWAY", "SHUT"],
    ]);
    // A newer one says it itself, whatever somebody called the drive.
    expect(troubleOf(app({ name: GONE_THERE }))).toBeNull();
  });

  it("count those that need a look, and are silent when none does", () => {
    const shut = app({ open: false });
    expect(needALook([app(), records(true)])).toBeNull();
    expect(needALook([app(), shut])).toBe("1 app needs a look");
    expect(needALook([shut, app(), records(false)])).toBe("2 apps need a look");
  });
});

/** Answers when it is told to, in whatever order. */
function book() {
  const waiting: Array<PromiseWithResolvers<BotApp[]>> = [];
  const page = { hidden: false };
  const ask = vi.fn(() => {
    const next = Promise.withResolvers<BotApp[]>();
    waiting.push(next);
    return next.promise;
  });
  const known = new BotAppsBook(ask, () => page.hidden);
  const names = () => known.read().apps?.map(({ name }) => name);
  return { known, ask, page, waiting, names };
}
const [OLD, NEW] = [[app({ name: `old` })], [app({ name: `new` })]];

describe("what is known of the apps", () => {
  it("is asked for once, and shown while it is asked for again", async () => {
    const { known, ask, waiting, names } = book();
    const tell = vi.fn();
    known.watch(tell);
    // The page opens, and its tab is pressed before the answer is there.
    const both = [known.look(), known.look()];
    expect(ask).toHaveBeenCalledTimes(1);
    waiting[0].resolve(OLD);
    await Promise.all(both);
    expect(names()).toEqual(["old"]);
    expect(tell).toHaveBeenCalledTimes(1);

    const again = known.look();
    expect(ask).toHaveBeenCalledTimes(2);
    expect(names()).toEqual(["old"]);
    waiting[1].resolve(NEW);
    await again;
    expect(names()).toEqual(["new"]);
  });

  it("waits while nobody sees the page, and comes once they do", async () => {
    const { known, ask, page } = book();
    page.hidden = true;
    await known.look();
    await known.look(true);
    known.seen();
    expect(ask).not.toHaveBeenCalled();
    page.hidden = false;
    known.seen();
    known.seen();
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it("isn't undone by a slower answer to an older question", async () => {
    const { known, waiting, names } = book();
    const slow = known.look();
    await known.change(() => Promise.resolve(NEW));
    waiting[0].resolve(OLD);
    await slow;
    expect(names()).toEqual(["new"]);

    const [first, second] = [known.look(), known.look(true)];
    waiting[2].resolve(NEW);
    await second;
    waiting[1].resolve(OLD);
    await first;
    expect(names()).toEqual(["new"]);
  });

  it("stays when asking again fails, and says so when there is nothing", async () => {
    const { known, waiting, names } = book();
    const first = known.look();
    waiting[0].reject(new Error());
    await first;
    expect(known.read()).toEqual({ apps: null, failed: true });
    const next = known.look();
    expect(known.read().failed).toBe(false);
    waiting[1].resolve(OLD);
    await next;
    const last = known.look();
    waiting[2].reject(new Error());
    await last;
    expect(names()).toEqual(["old"]);
    expect(known.read().failed).toBe(false);
  });
});
