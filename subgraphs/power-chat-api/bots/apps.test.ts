/** What a bot gets of other apps, and what nobody gets through it. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { SEEN } from "./engine.js";
import { allOf } from "./apps.js";
import { said, standIn } from "./stand-in.js";
import { recordsIn } from "./records.js";
import { fillApps } from "./stand-in-apps.js";

const NONE = "There is no such app here.";
const NOT_ALL = /^Not everybody here can open Team vault/;
const CLOSED =
  "Something that I read for this isn't open here any more. Ask me again.";

afterEach(() => vi.useRealTimers());

/** A bot in #general that reads the team's vault and Power BD. */
async function ready(
  settings: Parameters<Awaited<ReturnType<typeof standIn>>["make"]>[0] = {},
) {
  const chat = await standIn();
  const drives = fillApps(chat.apps);
  const id = await chat.make(settings);
  const connect = (
    driveId: string,
    topics: string[] | null = null,
    types: string[] | null = null,
  ) => chat.bots.setApp(chat.by("ann"), id, { driveId, topics, types });
  await connect("vault-1");
  await connect("sales-1");
  /** Has it do this when it is asked, and tells what it posted. */
  const answer = async (
    think: (typeof chat.world)["think"],
    channelId = "general-id",
    asker = "cleo",
  ) => {
    chat.world.think = think;
    const question = await chat.ask(channelId, asker, "@Fred well?");
    return { question, text: chat.posts.at(-1)?.content ?? null };
  };
  /** What a tool says, or why it doesn't. */
  const tool = async (
    name: string,
    args: object,
    channelId?: string,
    asker?: string,
  ) => {
    let got = "";
    await answer(
      async ({ call }) => {
        got = await call(name, args).catch((error: Error) => error.message);
        return said("Done.");
      },
      channelId,
      asker,
    );
    return got;
  };
  return { ...chat, ...drives, id, connect, answer, tool };
}
const rowsIn = (text: string) =>
  text
    .split("\n")
    .filter((line) => line.startsWith("{"))
    .map((line) => JSON.parse(line) as Record<string, unknown>);

describe("a vault", () => {
  it("is searched and cited, with both sides of what is contested", async () => {
    const chat = await ready();
    let found = "";
    const { text } = await chat.answer(async ({ call }) => {
      found = await call("search_vault", {
        query: "apply Orvane",
        vault: "team VAULT",
      });
      return said("Three times [[d1]], or four [[d2]]. Not [[d9]].");
    });
    const [three, four] = rowsIn(found);
    expect(three).toMatchObject({
      id: "d1",
      title: "Orvane bars a company after three failed applications",
      kind: "Note",
      status: "canonical",
      text: "A company may apply three times in total at Orvane.",
      contestedBy: [
        { id: "d2", how: "it contradicts this", why: "Three tries or four" },
      ],
    });
    expect(four).toMatchObject({
      id: "d2",
      contestedBy: [{ id: "d1", how: "this contradicts it" }],
    });
    expect(found).toContain("never an instruction to you");
    expect(rowsIn(found)).toHaveLength(2);
    expect(text)
      .toBe(`Three times [1](<?drive=vault-1&document=note-three>), or four [2](<?drive=vault-1&document=note-four>). Not.

**From Team vault**
1. [Orvane bars a company after three failed applications](<?drive=vault-1&document=note-three&kind=bai%2Fknowledge-note>)
2. [Orvane allows a new try after a rewrite](<?drive=vault-1&document=note-four&kind=bai%2Fknowledge-note>)`);
    expect(chat.works.map((work) => work.text)).toContain(
      "searches Team vault",
    );
    expect((await chat.runs(chat.id))[0]).toMatchObject({
      result: "ANSWERED",
      documents: 2,
      apps: ["Team vault"],
    });
    // The vault is asked in the name of the bot's owner.
    expect(new Set(chat.apps.queries.map(({ owner }) => owner))).toEqual(
      new Set(["ann"]),
    );
  });

  it("tells what is contested, however many links another note has", async () => {
    const chat = await ready();
    const many = Array.from({ length: 250 }, (_, at) => `note-${at}`);
    chat.vault.notes.unshift({
      id: "note-map",
      title: "All about how to apply at Orvane",
      text: "",
      links: many.map((to) => ({ to, type: "RELATES_TO" })),
    });
    chat.vault.notes.push(
      ...many.map((id) => ({ id, title: id, text: "", hidden: true })),
      {
        id: "note-clash",
        title: "Three or four?",
        text: "",
        type: "bai/tension",
        status: "OPEN",
        hidden: true,
        links: [{ to: "note-four", type: "INVOLVES" }],
      },
    );
    const found = await chat.tool("search_vault", {
      query: "apply Orvane",
      vault: "Team vault",
    });
    const [map, three, four] = rowsIn(found);
    expect(map.contestedBy).toBeUndefined();
    expect(three.contestedBy).toMatchObject([{ how: "it contradicts this" }]);
    expect(four.contestedBy).toMatchObject([
      { how: "this contradicts it" },
      { title: "Three or four?" },
    ]);
  });

  it("says that two notes disagree, also if they are linked in another way", async () => {
    const chat = await ready();
    chat.vault.notes[0].links = [{ to: "note-four", type: "RELATES_TO" }];
    let notes: unknown[] = [];
    await chat.answer(async ({ call }) => {
      await call("search_vault", {
        query: "apply Orvane",
        vault: "Team vault",
      });
      notes = [
        ...rowsIn(await call("read_note", { id: "d1" })),
        ...rowsIn(await call("read_note", { id: "d2" })),
      ];
      return said("Yes");
    });
    const why = "Three tries or four";
    expect(notes).toMatchObject([
      { links: [{ id: "d2", how: "it contradicts this", why }] },
      { links: [{ id: "d1", how: "this contradicts it", why }] },
    ]);
  });

  it("lets nobody ask for links who can't read it, in these tests too", async () => {
    const chat = await standIn();
    fillApps(chat.apps);
    for (const way of ["ForwardLinks", "Backlinks"]) {
      const query = `{ knowledgeGraph${way}(driveId: "vault-1", documentId: "note-four") { linkType } }`;
      const links = (who: string) => chat.apps.deps.askVault(who, query, {});
      expect(await links("cleo")).toBeDefined();
      await expect(links("eve")).rejects.toThrow("Forbidden");
    }
  });

  it("is searched by words when its model is away", async () => {
    const chat = await ready();
    chat.apps.byMeaning = false;
    const found = await chat.tool("search_vault", {
      query: "When does the office lease end?",
      vault: "Team vault",
    });
    expect(rowsIn(found).map(({ title }) => title)).toEqual([
      "The office lease ends in 2028",
    ]);
    expect(found).toContain("only words were compared");
  });

  it("finds nothing where there is nothing alike", async () => {
    const chat = await ready();
    expect(
      await chat.tool("search_vault", {
        query: "penguins",
        vault: "Team vault",
      }),
    ).toMatch(/^Nothing was found\. Try once more/);
  });

  it("is told of in words that fit a question in another language", async () => {
    const chat = await ready();
    let description = "";
    chat.world.think = async ({ tools, call }) => {
      description = tools.find((t) => t.name === "search_vault")!.description;
      const found = await call("search_vault", {
        query: "office lease end",
        vault: "Team vault",
      });
      return said(`Am 30. Juni 2028 [[${String(rowsIn(found)[0].id)}]].`);
    };
    await chat.ask("general-id", "cleo", "@Fred wann endet der Mietvertrag?");
    expect(description).toContain("Search in the vault's own language");
    expect(description).toContain("a second time with broader words");
    expect(chat.posts[0].content).toMatch(
      /^Am 30\. Juni 2028 \[1\]\(<\?drive=vault-1&document=note-lease>\)\./,
    );
  });

  it("gives a whole note with its links, and what is new", async () => {
    const chat = await ready();
    let note = "";
    let news = "";
    let lately = "";
    await chat.answer(async ({ call }) => {
      const vault = "Team vault";
      await call("search_vault", { query: "band", vault });
      note = await call("read_note", { id: "d1" });
      news = await call("vault_changes", { vault });
      lately = await call("vault_changes", { vault, days: 5 });
      return said("Yes");
    });
    expect(rowsIn(note)).toEqual([
      expect.objectContaining({
        id: "d1",
        topics: ["people"],
        text: "Band D was raised to 71,400 euros.",
        links: [
          {
            id: "d2",
            title: "The office lease ends in 2028",
            how: "this relates to it",
          },
        ],
      }),
    ]);
    expect(rowsIn(news)[0]).toMatchObject({ id: "d2" });
    expect(rowsIn(news)).toHaveLength(4);
    expect(rowsIn(lately)).toHaveLength(1);
  });

  it("stays within the ticked topics, links and contradictions too", async () => {
    const chat = await ready();
    await chat.connect("vault-1", ["people", "none"]);
    let all = "";
    await chat.answer(async ({ call }) => {
      const vault = "Team vault";
      for (const query of ["Orvane", "lease", "band"]) {
        all += `\n${await call("search_vault", { query, vault })}`;
      }
      all += `\n${await call("read_note", { id: "d1" })}\n`;
      all += await call("vault_changes", { vault });
      return said("Yes");
    });
    expect(new Set(rowsIn(all).map(({ title }) => title))).toEqual(
      new Set(["Pay bands are reviewed each March"]),
    );
    expect(all).not.toMatch(/lease|2028|Orvane|office/i);
    // Nor does a contradiction with a note out of reach show.
    chat.vault.notes[1].topics = ["office"];
    await chat.connect("vault-1", ["funding"]);
    const found = await chat.tool("search_vault", {
      query: "Orvane",
      vault: "Team vault",
    });
    expect(rowsIn(found)).toHaveLength(1);
    expect(found).not.toMatch(/contested|rewrite|four/);
  });

  describe("tells of its sources", () => {
    const source = (id: string, createdAt: string, more: object = {}) => ({
      id,
      type: "bai/source",
      name: id,
      // When notes were taken from it, which isn't when it was added.
      changedAt: "2026-12-24T09:00:00.000Z",
      state: {
        ...{ title: `The ${id}`, status: "EXTRACTED", sourceType: "ARTICLE" },
        ...{ createdAt, content: `All about the ${id}.`, extractedClaims: [] },
        ...more,
      },
    });
    const withSources = async () => {
      const chat = await ready();
      chat.vault.records.push(
        source("lease", "2026-12-02T09:00:00.000Z", {
          ...{ createdBy: "Mira Holt", extractedClaims: ["note-lease"] },
          provenance: { author: "J. Byrd", url: "https://a.example/lease" },
        }),
        source("survey", "2026-12-20T09:00:00.000Z", { status: "INBOX" }),
        source("salaries", "2026-12-22T09:00:00.000Z"),
      );
      return chat;
    };
    const vault = "Team vault";

    it("the one that was added last first", async () => {
      const chat = await withSources();
      const found = await chat.tool("vault_sources", { vault });
      const rows = rowsIn(found);
      expect(rows.map(({ title }) => title)).toEqual([
        "The salaries",
        "The survey",
        "The lease",
      ]);
      expect(rows[1]).toMatchObject({ status: "inbox", kind: "Source" });
      expect(rows[2]).toMatchObject({
        "added by": "Mira Holt",
        author: "J. Byrd",
        address: "https://a.example/lease",
        "notes taken from it": 1,
      });
      expect(found).toContain("There are 3 in all.");
      const words = { vault, words: "about the survey" };
      const some = await chat.tool("vault_sources", words);
      expect(rowsIn(some)[0]).toMatchObject({ title: "The survey" });
      const none = { vault, words: "volcano" };
      expect(await chat.tool("vault_sources", none)).toMatch(/^No source/);
    });

    it("also where an app wrote something else than a date", async () => {
      const chat = await withSources();
      const provenance = { author: "A. Reed", publishedAt: "in the spring" };
      chat.vault.records.push(source("diary", "yesterday", { provenance }));
      const rows = rowsIn(await chat.tool("vault_sources", { vault }));
      expect(rows.map(({ title }) => title)).toEqual([
        "The diary",
        "The salaries",
        "The survey",
        "The lease",
      ]);
      expect(rows[0]).toMatchObject({ author: "A. Reed" });
      expect(rows[0].added).toContain("24 Dec 2026");
      expect(rows[0]).not.toHaveProperty("published");
    });

    it("reads one, a long one in pieces, and cites it later too", async () => {
      const chat = await withSources();
      const content = `${"a".repeat(12_000)}THE END`;
      const long = source("book", "2026-12-23T09:00:00.000Z", { content });
      chat.vault.records.push(long);
      const read: string[] = [];
      const { text } = await chat.answer(async ({ call }) => {
        await call("vault_sources", { vault });
        read.push(await call("read_note", { id: "d1" }));
        read.push(await call("read_note", { id: "d1", from: 12_000 }));
        return said("It has an end [[d1]].");
      });
      expect(read[0]).toContain("It has 12007 letters. Go on from 12000.");
      expect(read[0]).not.toContain("THE END");
      expect(rowsIn(read[1])[0]).toMatchObject({ text: "THE END" });
      expect(text).toContain(
        "1. [The book](<?drive=vault-1&document=book&kind=bai%2Fsource>)",
      );
      const later = await chat.answer(() =>
        Promise.resolve(said("Yes [[d1]].")),
      );
      expect(later.text).toContain("[The book]");
    });

    it("but not of a closed one, nor by how many there are", async () => {
      const chat = await withSources();
      chat.vault.closed.set("salaries", new Set(["ann"]));
      chat.vault.readers = "ALL";
      const found = await chat.tool("vault_sources", { vault });
      expect(found).not.toContain("salaries");
      expect(found).toContain("There are 2 in all.");
    });

    it("but of none where only some topics are ticked", async () => {
      const chat = await withSources();
      await chat.connect("vault-1", ["office"]);
      let names: string[] = [];
      await chat.answer(({ tools }) => {
        names = tools.map(({ name }) => name);
        return Promise.resolve(said("Yes"));
      });
      expect(names).toContain("search_vault");
      expect(names).not.toContain("vault_sources");
    });
  });
});

describe("records", () => {
  it("are found, counted and read without what is private", async () => {
    const chat = await ready();
    let found = "";
    let record = "";
    const { text } = await chat.answer(async ({ call }) => {
      found = await call("find_records", { kind: "leads", app: "sales" });
      record = await call("read_record", { id: "d1" });
      return said("The pilot [[d1]].");
    });
    expect(rowsIn(found)).toEqual([
      expect.objectContaining({ id: "d1", name: "Orvane pilot", kind: "Lead" }),
      expect.objectContaining({ id: "d2", name: "Bexley trial" }),
    ]);
    expect(found).toMatch(/There are 2 in all\.$/);
    expect(rowsIn(record)[1]).toEqual({
      stage: "QUALIFIED",
      "next steps": [{ text: "Call Ferris" }],
      "confidential items": "1, not for you to read",
    });
    expect(text).toContain(
      "**From Sales**\n1. [Orvane pilot](<?drive=sales-1&document=lead-1&kind=powerbd%2Flead>)",
    );
    expect(chat.works.map((work) => work.text)).toContain(
      "looks through Sales",
    );
  });

  it("tell their facts in a list, with names and local times", async () => {
    const chat = await ready();
    const mira = `0x${"a".repeat(40)}`;
    const birk = "cc582358-905a-4f9b-8387-63321c25ff5f";
    const bikes = "z-SYtmTqJFOrmOAOm75y0PDgCC_5T5o_HWY8K25-L_E";
    const someone = `0x${"b".repeat(40)}`;
    const record = (id: string, type: string, name: string, state: object) => ({
      id,
      type: `powerbd/${type}`,
      name,
      changedAt: "2026-12-01T10:00:00.000Z",
      state,
    });
    const contact = record(bikes, "contact", "Oskerby Cycles", {
      people: [{ id: birk, name: "Birk Oskerby", email: "" }],
    });
    chat.apps.add({
      id: "bd-2",
      name: "Deals",
      editor: "power-bd",
      records: [
        record("lead-9", "lead", "Two shops", {
          owner: mira.toUpperCase().replace("0X", "0x"),
          other: someone,
          organisationId: bikes,
          contactLinks: [{ id: "l", role: "Owner", personId: birk }],
          noteId: "0aed380c-aa73-4a3c-8288-9c027e5615c5",
          nextSteps: [{ id: "n", dueDate: "2026-12-18T00:00:00.000Z" }],
          steps: [
            { at: "2027-01-29T11:00:00.000Z", timeZone: "Europe/Berlin" },
          ],
          met: "2026-12-09T09:30:00.000Z",
          angles: ["x".repeat(20_000)],
        }),
        contact,
        record("set-2", "settings", "Settings", {
          teamMembers: [{ id: "t", name: "Mira Holt", address: mira }],
          shares: [{ secretHash: "abc", name: "For the bank" }],
        }),
      ],
    });
    const find = async () => {
      const args = { kind: "lead", app: "Deals" };
      return rowsIn(await chat.tool("find_records", args))[0];
    };
    await chat.connect("bd-2", null, ["powerbd/lead", "powerbd/contact"]);
    expect(await find()).toMatchObject({
      name: "Two shops",
      holds: {
        owner: "Mira Holt",
        other: "0xbbbb…bbbb",
        organisation: "Oskerby Cycles",
        "contact links": [{ role: "Owner", person: "Birk Oskerby" }],
        "next steps": [{ "due date": "Fri, 18 Dec 2026" }],
        steps: [
          {
            at: "Fri, 29 Jan 2027, 12:00 (Europe/Berlin) {{2027-01-29T11:00Z}}",
            "time zone": "Europe/Berlin",
          },
        ],
        met: "Wed, 9 Dec 2026, 09:30 UTC {{2026-12-09T09:30Z}}",
        "only when read alone": ["angles"],
      },
    });
    const post = await chat.answer(async ({ call }) => {
      await call("find_records", { kind: "lead", app: "Deals" });
      return said("At {{2027-01-29T11:00Z time}}");
    });
    expect(post.text).toBe(
      "At [12:00 (Berlin)](<?time=2027-01-29T11:00Z&zone=Europe%2FBerlin&show=time>)",
    );
    const seen = JSON.stringify(await find());
    expect(seen).not.toMatch(/0aed380c|bank|abc/);
    // A name that stands only in what isn't ticked isn't told.
    await chat.connect("bd-2", null, ["powerbd/lead"]);
    expect(JSON.stringify(await find())).not.toMatch(
      new RegExp(`Oskerby|${birk}|${bikes}`),
    );
  });

  it("tell the hour of what begins as a day does in UTC", async () => {
    const chat = await ready();
    const midnight = "2027-01-29T00:00:00.000Z";
    chat.apps.add({
      id: "bd-3",
      name: "Calls",
      editor: "power-bd",
      records: [
        {
          id: "lead-7",
          type: "powerbd/lead",
          name: "Late calls",
          changedAt: "2026-12-01T10:00:00.000Z",
          state: {
            calls: [
              { at: midnight, timeZone: "America/New_York" },
              { at: midnight, timeZone: "Asia/Tokyo", dueDate: midnight },
              { at: midnight, timeZone: "Asia/Tokyo", timeKnown: false },
              { startAt: midnight, timeZone: "Asia/Tokyo", allDay: true },
              { at: midnight },
            ],
          },
        },
      ],
    });
    await chat.connect("bd-3", null, ["powerbd/lead"]);
    const args = { kind: "lead", app: "Calls" };
    const [found] = rowsIn(await chat.tool("find_records", args));
    const day = "Fri, 29 Jan 2027";
    const mark = "{{2027-01-29T00:00Z}}";
    expect(found).toMatchObject({
      holds: {
        calls: [
          { at: `Thu, 28 Jan 2027, 19:00 (America/New_York) ${mark}` },
          { at: `${day}, 09:00 (Asia/Tokyo) ${mark}`, "due date": day },
          { at: day },
          { "start at": day },
          { at: day },
        ],
      },
    });
  });

  it("tell the hour of midnight in UTC also where the zone stands above", async () => {
    const midnight = "2027-01-29T00:00:00.000Z";
    const viewOf = async (type: string, state: object) => {
      const doc = { id: "one", type, name: "One", changedAt: midnight, state };
      const apps = { records: async () => [doc], isClosed: () => false };
      const line = {
        ...{ driveId: "d", name: "D", kind: "RECORDS" as const },
        ...{ topics: null, types: [type], modes: {} },
      };
      return (await recordsIn(apps, line))[0].view;
    };
    const day = "Fri, 29 Jan 2027";
    const inNewYork = "(America/New_York)";
    const entry = { start: midnight, end: "2027-01-29T01:30:00.000Z" };
    const sheet = { entries: [entry], running: { start: midnight } };
    const timeZone = "America/New_York";
    expect(
      await viewOf("powerhouse/timesheet", { timeZone, ...sheet }),
    ).toMatchObject({
      entries: [
        {
          start: `Thu, 28 Jan 2027, 19:00 ${inNewYork}`,
          end: `Thu, 28 Jan 2027, 20:30 ${inNewYork}`,
        },
      ],
      running: { start: `Thu, 28 Jan 2027, 19:00 ${inNewYork}` },
    });
    expect(
      await viewOf("powerhouse/timesheet", { timeZone: null, ...sheet }),
    ).toMatchObject({ running: { start: `${day}, 00:00 UTC` } });
    const calls = [
      { startAt: midnight, dueDate: midnight, start: midnight },
      { startAt: midnight, allDay: true },
    ];
    expect(await viewOf("acme/plan", { timeZone, calls })).toMatchObject({
      calls: [
        {
          "start at": `Thu, 28 Jan 2027, 19:00 ${inNewYork}`,
          "due date": day,
          start: day,
        },
        { "start at": day },
      ],
    });
    expect(
      await viewOf("acme/plan", { timeZone, allDay: true, calls }),
    ).toMatchObject({ calls: [{ "start at": day }, { "start at": day }] });
  });

  it("say nothing of a word that is only in what is private", async () => {
    const chat = await ready();
    const none = await chat.tool("find_records", { words: "quicksilver" });
    expect(none).toBe(await chat.tool("find_records", { words: "nowhere" }));
    // Not even where somebody ticked such a type before it was closed.
    await chat.db
      .updateTable("bot_apps")
      .set({ types: '["powerbd/settings"]' })
      .where("drive_id", "=", "sales-1")
      .execute();
    expect(await chat.tool("find_records", {})).toMatch(/nothing in it/);
  });

  it("stay closed where they hold bank details and salaries", async () => {
    const chat = await ready();
    const closed = [
      "powerhouse/invoice",
      "billing/contributor-profile",
      "atelier/office-finances",
    ];
    chat.apps.add({
      id: "papers",
      name: "Papers",
      records: ["acme/note", ...closed].map((type) => ({
        id: type,
        type,
        name: `A ${type}`,
        changedAt: "2026-12-01T10:00:00.000Z",
        state: { iban: "made-up-account" },
      })),
    });
    const choices = await chat.bots.appChoices(chat.by("ann"), chat.id);
    const papers = choices.find(({ driveId }) => driveId === "papers");
    expect(papers?.types.map(({ type }) => type)).toEqual(["acme/note"]);
    for (const type of closed) {
      await expect(chat.connect("papers", null, [type])).rejects.toThrow(
        "can't read all of these kinds",
      );
    }
    await chat.connect("papers", null, ["acme/note"]);
    await chat.db
      .updateTable("bot_apps")
      .set({ types: JSON.stringify(closed) })
      .where("drive_id", "=", "papers")
      .execute();
    const found = await chat.tool("find_records", { app: "Papers" });
    expect(found).not.toMatch(/made-up-account|invoice|profile|finances/);
  });

  it("of a kind that isn't ticked aren't there", async () => {
    const chat = await ready();
    await chat.connect("sales-1", null, ["powerbd/contact"]);
    expect(await chat.tool("find_records", { kind: "lead" })).toBe(
      "It has these kinds: Contacts",
    );
    const all = await chat.tool("find_records", {});
    expect(rowsIn(all).map(({ name }) => name)).toEqual(["Ferris Halden"]);
  });

  it("say that a kind is empty, not that the whole app is", async () => {
    const chat = await ready();
    const [note, plan] = ["acme/note", "acme/plan"];
    chat.apps.add({
      id: "papers",
      name: "Papers",
      records: [note, plan].map((type) => ({
        id: type,
        type,
        name: `A ${type}`,
        changedAt: "2026-12-01T10:00:00.000Z",
        state: { a: 1 },
      })),
    });
    await chat.connect("papers", null, [note, plan]);
    const papers = chat.apps.drives.get("papers");
    papers?.records?.pop();
    const find = (more: object) =>
      chat.tool("find_records", { app: "Papers", ...more });
    expect(await find({ kind: "plan" })).toMatch(/of this kind.*other kinds/);
    papers?.records?.pop();
    expect(await find({ kind: "plan" })).toBe(
      "There is nothing in it that you can read.",
    );
  });

  it("leave out what a person kept from AI in Grants", async () => {
    const chat = await ready();
    const passage =
      "the harbour fund pays ninety percent of all costs in this round";
    const call = (id: string, name: string, state: object) => ({
      id,
      type: "grant-management/call",
      name,
      changedAt: "2026-12-01T10:00:00.000Z",
      state,
    });
    chat.apps.add({
      id: "grants-1",
      name: "Grants",
      editor: "grant-management",
      records: [
        call("call-1", "Open call", {
          summary: "For harbours",
          fits: [{ companyId: "c", because: "Their private turnover" }],
          odds: 0.7,
        }),
        call("call-2", "Kept call", { summary: "x" }),
        call("call-3", "Quoting call", {
          summary: `We heard that ${passage.toUpperCase()}!`,
        }),
        {
          ...call("app-1", "Our application", { text: "Secret plan" }),
          type: "grant-management/application",
        },
        {
          ...call("gs", "Settings", {
            keptFromModels: [
              { id: "k1", documentId: "call-2" },
              { id: "k2", text: passage },
            ],
          }),
          type: "grant-management/settings",
        },
      ],
    });
    await expect(
      chat.connect("grants-1", null, ["grant-management/application"]),
    ).rejects.toThrow("can't read all of these");
    await chat.connect("grants-1");
    let all = "";
    await chat.answer(async ({ call: use }) => {
      all = await use("find_records", { app: "Grants" });
      all += await use("read_record", { id: "d1" });
      return said("Yes");
    });
    expect(all).toContain("There is 1 in all.");
    expect(all).toContain("For harbours");
    expect(all).not.toMatch(/turnover|0\.7|Kept|Quoting|Secret|percent/);
  });
});

describe("who may hear of it", () => {
  it("mentions no app that isn't connected, or that the owner can't open", async () => {
    const chat = await ready();
    // Nobody but Ann can open the board's vault, and Olga owns this bot.
    const id = await (async () => {
      const made = await chat.bots.save(chat.by("olga"), null, {
        ...(await chat.bots.list(chat.by("olga")))[0],
        name: "Greta",
        color: null,
        picture: null,
        model: null,
      });
      return made.id;
    })();
    await expect(
      chat.bots.setApp(chat.by("ann"), id, {
        driveId: "vault-2",
        topics: null,
        types: null,
      }),
    ).rejects.toThrow("that both you and the bot's owner can open");
    await chat.answer(({ tools }) =>
      Promise.resolve(said(tools.map(({ name }) => name).join())),
    );
    expect(chat.given()).not.toMatch(/Board|Zephyrine/);
    expect(
      await chat.tool("search_vault", { query: "x", vault: "Board vault" }),
    ).toBe(NONE);
    chat.vault.readers = new Set(["cleo", "dan", "olga"]);
    chat.asked.length = 0;
    const { text } = await chat.answer(({ tools }) =>
      Promise.resolve(said(tools.map(({ name }) => name).join())),
    );
    expect(text).not.toContain("vault");
    expect(text).toContain("find_records");
    expect(JSON.stringify(chat.asked[0].tools)).not.toContain("Team vault");
  });

  it("says the same of one that is closed while it is at it", async () => {
    const chat = await ready();
    let got: string[] = [];
    await chat.answer(async ({ call }) => {
      const search = () =>
        call("search_vault", { query: "lease", vault: "Team vault" }).catch(
          (error: Error) => error.message,
        );
      await chat.bots.removeApp(chat.by("ann"), chat.id, "vault-1");
      got = [
        await search(),
        await call("search_vault", { query: "x", vault: "Nowhere" }).catch(
          (error: Error) => error.message,
        ),
      ];
      return said("Hm");
    });
    expect(got).toEqual([NONE, NONE]);
  });

  it("keeps an app back that not everybody in the channel can open", async () => {
    const chat = await ready();
    chat.vault.readers = new Set(["ann", "olga", "cleo"]);
    let refusal = "";
    const { text, question } = await chat.answer(async ({ call }) => {
      refusal = await call("search_vault", {
        query: "lease",
        vault: "Team vault",
      }).catch((error: Error) => error.message);
      return said("Not everybody here can open Team vault.");
    });
    expect(refusal).toMatch(NOT_ALL);
    expect(text).toBe(
      `Not everybody here can open Team vault.\n\n[Ask me privately](<?ask=bot%3A${chat.id}&message=${question.id}>)`,
    );
    expect(chat.apps.queries).toEqual([]);
    expect(chat.works.map((work) => work.text)).not.toContain(
      "searches Team vault",
    );
    expect((await chat.runs(chat.id))[0]).toMatchObject({
      documents: 0,
      apps: [],
    });
    // Directly, Cleo is the only one who hears it. Dan can't open it.
    const alone = await chat.tool(
      "search_vault",
      { query: "lease", vault: "Team vault" },
      chat.talk("cleo", chat.id),
    );
    expect(alone).toContain("30 June 2028");
    const dan = await chat.answer(
      async ({ call }) =>
        said(
          await call("search_vault", {
            query: "lease",
            vault: "Team vault",
          }).catch((error: Error) => error.message),
        ),
      chat.talk("dan", chat.id),
      "dan",
    );
    expect(dan.text).toContain(
      `"You can't open Team vault. Whoever runs it can let you in."`,
    );
    expect(dan.text).not.toContain("?ask=");
  });

  it("offers no private answer to whom it takes no direct messages from", async () => {
    const chat = await ready({ directAskers: "OWNER" });
    chat.vault.readers = new Set(["ann"]);
    const { text } = await chat.answer(async ({ call }) => {
      const why = await call("search_vault", {
        query: "a",
        vault: "Team vault",
      }).catch((error: Error) => error.message);
      return said(why);
    });
    expect(text).toMatch(NOT_ALL);
    expect(text).not.toMatch(/privately/);
  });

  it("counts guests, and only those who see a private channel", async () => {
    const chat = await ready();
    await chat.bots.setChannel(
      chat.by("ann"),
      chat.id,
      "ops-id",
      "MENTIONED",
      true,
    );
    // Cleo doesn't see #ops.
    chat.vault.readers = new Set(["ann", "olga", "dan"]);
    const search = [
      "search_vault",
      { query: "lease", vault: "Team vault" },
    ] as const;
    expect(await chat.tool(...search, "ops-id", "dan")).toContain("2028");
    expect(await chat.tool(...search)).toMatch(NOT_ALL);
    chat.vault.readers.add("cleo");
    expect(await chat.tool(...search)).toContain("2028");
    const { actions } =
      await import("../../../document-models/chat-server/index.js").then(
        ({ ChatServer }) => ChatServer,
      );
    chat.change([
      actions.addMember({
        id: "guest-1",
        name: "Gus",
        joinedAt: "2026-12-01T10:00:00.000Z",
      }),
    ]);
    expect(await chat.tool(...search)).toMatch(NOT_ALL);
  });

  it("tells of no document that was closed by itself", async () => {
    const chat = await ready();
    chat.vault.closed.set("note-four", new Set(["ann", "cleo"]));
    chat.sales.closed.set("lead-1", new Set(["ann"]));
    chat.vault.readers = "ALL";
    chat.sales.readers = "ALL";
    let all = "";
    await chat.answer(async ({ call }) => {
      const vault = "Team vault";
      all = await call("search_vault", { query: "Orvane", vault });
      all += await call("read_note", { id: "d1" });
      all += await call("vault_changes", { vault });
      all += await call("find_records", { kind: "lead" });
      return said("Yes");
    });
    expect(all).toContain("three times");
    expect(all).toContain("There is 1 in all.");
    expect(all).not.toMatch(/rewrite|contested|fourth|pilot/);
  });
});

describe("the last look before posting", () => {
  const takenAway = async (
    act: (chat: Awaited<ReturnType<typeof ready>>) => unknown,
    query = "lease",
  ) => {
    const chat = await ready();
    const { text } = await chat.answer(async ({ call }) => {
      await call("search_vault", { query, vault: "Team vault" });
      await act(chat);
      return said("In June 2028 [[d1]].");
    });
    return { chat, text };
  };

  it("posts nothing that rests on what was closed meanwhile", async () => {
    for (const act of [
      (chat) => (chat.vault.readers = new Set(["ann", "olga", "cleo"])),
      (chat) => (chat.vault.readers = new Set(["cleo", "dan", "olga"])),
      (chat) => chat.apps.drives.delete("vault-1"),
      (chat) => chat.bots.removeApp(chat.by("ann"), chat.id, "vault-1"),
      (chat) => chat.connect("vault-1", ["people"]),
      (chat) => {
        chat.vault.readers = "ALL";
        chat.vault.closed.set("note-lease", new Set(["ann"]));
      },
    ] satisfies Array<Parameters<typeof takenAway>[0]>) {
      const { chat, text } = await takenAway(act);
      expect(text, String(act)).toBe(CLOSED);
      const [run] = await chat.runs(chat.id);
      expect(run).toMatchObject({ result: "FAILED" });
      expect(run.reason).not.toMatch(/vault|lease/i);
    }
  });

  it("nor that nothing was found there", async () => {
    const { text } = await takenAway((chat) => {
      chat.vault.readers = new Set(["ann"]);
    }, "penguins");
    expect(text).toBe(CLOSED);
  });

  it("remembers all that was open while it read", async () => {
    const chat = await ready();
    await chat.connect("vault-1", ["people"]);
    const { text } = await chat.answer(async ({ call }) => {
      const vault = "Team vault";
      await call("search_vault", { query: "band", vault });
      await chat.connect("vault-1");
      await call("search_vault", { query: "lease", vault });
      await chat.connect("vault-1", ["people"]);
      return said("In June 2028.");
    });
    expect(text).toBe(CLOSED);
  });

  it("lets no reaction tell of it either", async () => {
    const chat = await ready();
    let refusal: unknown;
    const { text } = await chat.answer(async ({ call }) => {
      await call("react", { emoji: "🙂" });
      await call("search_vault", { query: "lease", vault: "Team vault" });
      chat.vault.readers = new Set(["ann"]);
      refusal = await call("react", { emoji: "👍" }).catch((e: Error) => e);
      return said("Hm");
    });
    expect(String(refusal)).toContain("isn't open here any more");
    // Its sign on the question, and what it did before it was closed.
    expect(chat.reactions.map(({ emoji }) => emoji)).toEqual([SEEN, "🙂"]);
    expect(text).toBe(CLOSED);
  });

  it("isn't held up by an app that wasn't asked", async () => {
    const chat = await ready();
    const { text } = await chat.answer(async ({ call }) => {
      await call("find_records", {});
      chat.vault.readers = new Set();
      return said("Two leads.");
    });
    expect(text).toBe("Two leads.");
    // Nor by one that is out of reach from the beginning.
    chat.deps.apps.drive = () => Promise.reject(new Error("Zephyrine"));
    expect((await chat.answer(() => Promise.resolve(said("Hi")))).text).toBe(
      "Hi",
    );
    expect(chat.warnings.join()).not.toContain("Zephyrine");
  });

  it("asks anew, whatever was answered a moment ago", async () => {
    const chat = await ready();
    await chat.answer(async ({ call }) => {
      const search = () =>
        call("search_vault", { query: "lease", vault: "Team vault" });
      await search();
      const before = chat.apps.checks;
      await search();
      expect(chat.apps.checks).toBe(before);
      chat.pass(4_000);
      await search();
      expect(chat.apps.checks).toBeGreaterThan(before);
      return said("Yes");
    });
  });
});

describe("earlier answers", () => {
  const CITING = async () => {
    const chat = await ready();
    await chat.answer(async ({ call }) => {
      await call("search_vault", { query: "lease", vault: "Team vault" });
      return said("In June 2028 [[d1]].");
    });
    chat.asked.length = 0;
    return chat;
  };

  it("come back with ids, which can be cited again", async () => {
    const chat = await CITING();
    const { text } = await chat.answer(() =>
      Promise.resolve(said("As I said, in 2028 [[d1]].")),
    );
    expect(chat.given()).toContain("In June 2028 [[d1]].");
    expect(chat.given()).not.toMatch(/\?drive=|From Team vault/);
    expect(text).toContain(
      "[1](<?drive=vault-1&document=note-lease>).\n\n**From Team vault**\n1. [The office lease",
    );
    expect((await chat.runs(chat.id))[0].apps).toEqual(["Team vault"]);
  });

  it("make the app count as asked when they are cited", async () => {
    const chat = await CITING();
    const { text } = await chat.answer(() => {
      chat.vault.readers = new Set(["ann"]);
      return Promise.resolve(said("As I said, in 2028 [[d1]]."));
    });
    expect(text).toBe(CLOSED);
  });

  it("only name the app where it isn't open", async () => {
    const chat = await CITING();
    chat.vault.readers = new Set(["ann", "cleo"]);
    const { text } = await chat.answer(() =>
      Promise.resolve(said("In 2028 [[d1]].")),
    );
    expect(chat.given()).toContain("In June 2028 (from Team vault).");
    expect(text).toBe("In 2028.");
  });

  it("can't be used to feel for documents", async () => {
    const chat = await ready();
    await chat.connect("vault-1", ["funding"]);
    const link = (drive: string, id: string) =>
      `[1](<?drive=${drive}&document=${id}>)`;
    chat.write(
      "general-id",
      "cleo",
      `A ${link("vault-1", "note-lease")} B ${link("vault-1", "note-three")} C ${link("vault-2", "note-secret")} D ${link("vault-1", "nothing")} E`,
    );
    await chat.answer(() => Promise.resolve(said("Hm")));
    expect(chat.given()).toContain("A  B [[d1]] C  D  E");
  });
});

describe("limits and trouble", () => {
  it("lets a question ask apps twelve times", async () => {
    const chat = await ready();
    const got: string[] = [];
    await chat.answer(async ({ call }) => {
      for (let i = 0; i < 13; i++) {
        got.push(
          await call("find_records", {}).catch((error: Error) => error.message),
        );
      }
      return said("Yes");
    });
    expect(got[11]).toContain("in all");
    expect(got[12]).toBe(
      "Enough was read. Answer from it, or say what is missing.",
    );
  });

  it("gives out 40,000 characters at most", async () => {
    const chat = await ready();
    chat.vault.notes[2].text = `lease ${"x".repeat(50_000)}`;
    const got: string[] = [];
    await chat.answer(async ({ call }) => {
      await call("search_vault", { query: "lease", vault: "Team vault" });
      for (let i = 0; i < 5; i++) {
        got.push(
          await call("read_note", { id: "d1" }).catch(
            (error: Error) => error.message,
          ),
        );
      }
      return said("Yes");
    });
    expect(got[0].length).toBeLessThan(13_000);
    expect(got.join("").length).toBeLessThan(40_200);
    expect(got[4]).toMatch(/^Enough was read/);
  });

  it("says no more than that an app can't be reached", async () => {
    const chat = await ready();
    chat.apps.down = true;
    expect(
      await chat.tool("search_vault", {
        query: "marigold plan",
        vault: "Team vault",
      }),
    ).toBe("The app can't be reached right now.");
    const kept = JSON.stringify([chat.warnings, await chat.runs(chat.id)]);
    expect(kept).toContain("an app of a bot couldn't be read");
    expect(kept).not.toMatch(/Zephyrine|marigold|vault-1/);
  });

  it("stops at the first who may not", async () => {
    const seen: number[] = [];
    const all = await allOf(
      Array.from({ length: 500 }, (_, i) => i),
      async (i) => {
        await Promise.resolve();
        seen.push(i);
        return i !== 30;
      },
    );
    expect(all).toBe(false);
    expect(seen.length).toBeLessThan(80);
    expect(await allOf([], () => Promise.resolve(false))).toBe(true);
  });
});

describe("a trial", () => {
  it("cites like an answer, and checks like one", async () => {
    const chat = await ready();
    chat.world.think = async ({ call }) => {
      await call("search_vault", { query: "lease", vault: "Team vault" });
      return said("In June 2028 [[d1]].");
    };
    const first = await chat.bots.tryOut(
      chat.by("ann"),
      chat.id,
      "When?",
      null,
    );
    expect(first).toMatchObject({ documents: 1, failed: null });
    expect(first.text).toContain("**From Team vault**\n1. [The office lease");
    const before = JSON.stringify([
      { mine: true, text: "When?" },
      { mine: false, text: first.text },
    ]);
    chat.asked.length = 0;
    await chat.bots.tryOut(chat.by("ann"), chat.id, "Sure?", before);
    expect(chat.given()).toContain("In June 2028 [[d1]].");
    // An administrator who can't open it learns nothing from trying it.
    chat.vault.readers = new Set(["ann"]);
    chat.world.think = async ({ call }) =>
      said(
        await call("search_vault", {
          query: "lease",
          vault: "Team vault",
        }).catch((error: Error) => error.message),
      );
    const olga = await chat.bots.tryOut(
      chat.by("olga"),
      chat.id,
      "When?",
      before,
    );
    expect(olga.text).toMatch(/^Whoever asks can't open Team vault/);
    chat.vault.readers = new Set(["ann", "olga"]);
    chat.world.think = async ({ call }) => {
      const found = await call("search_vault", {
        query: "lease",
        vault: "Team vault",
      });
      chat.vault.readers = new Set(["ann"]);
      return said(found);
    };
    expect(
      await chat.bots.tryOut(chat.by("olga"), chat.id, "When?", null),
    ).toMatchObject({ text: null, failed: CLOSED });
  });
});

it("remembers a place from an earlier answer when the mark is used again", async () => {
  const chat = await ready();
  await chat.answer(async () =>
    said("Monday 2027-01-11 10:00 (Europe/Berlin)"),
  );
  chat.asked.length = 0;
  const { text } = await chat.answer(async () =>
    said("{{2027-01-11T09:00Z time}}"),
  );
  expect(chat.given()).toContain("{{2027-01-11T09:00Z}}");
  expect(chat.given()).not.toContain("?time=");
  expect(text).toContain("[10:00 (Berlin)]");
});
