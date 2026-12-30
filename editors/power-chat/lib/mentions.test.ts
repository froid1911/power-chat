import { describe, expect, it } from "vitest";
import {
  activeMention,
  insertMention,
  mentionHandle,
  mentions,
  suggestMembers,
  whomNamesMean,
} from "./mentions.js";

const people = [
  { id: "f", name: "Frank Pfeift" },
  { id: "w", name: "Wes" },
  { id: "a", name: "Alfred" },
  { id: "o", name: "O'Neil Ray" },
  { id: "r", name: "Fred" },
];
const names = (list: Array<{ name: string }>) => list.map((p) => p.name);

describe("@mention autocomplete", () => {
  it("finds the @word at the caret, only at a word start", () => {
    expect(activeMention("hi @fr", 6)).toEqual({ start: 3, query: "fr" });
    expect(activeMention("@", 1)).toEqual({ start: 0, query: "" });
    expect(activeMention("hi @fr there", 6)).toEqual({ start: 3, query: "fr" });
    expect(activeMention("mail a@b.com", 12)).toBeNull();
    expect(activeMention("hi @fr there", 12)).toBeNull();
  });

  it("ranks name starts, then word starts, then the rest, recent speakers first", () => {
    expect(names(suggestMembers(people, "fr", []))).toEqual([
      "Frank Pfeift",
      "Fred",
      "Alfred",
    ]);
    expect(names(suggestMembers(people, "fr", ["r"]))).toEqual([
      "Fred",
      "Frank Pfeift",
      "Alfred",
    ]);
    expect(names(suggestMembers(people, "pf", []))).toEqual(["Frank Pfeift"]);
    expect(names(suggestMembers(people, "", ["w"], 2))).toEqual([
      "Wes",
      "Alfred",
    ]);
    expect(suggestMembers(people, "zz", [])).toEqual([]);
  });

  it("offers nobody whom no @word can mean", () => {
    const all = ["🚀🚀", "...", "李", "_", "x.", "🚀 Ann", "李娜"];
    const offered = suggestMembers(
      all.map((name) => ({ id: name, name })),
      "",
      [],
    );
    expect(names(offered).sort()).toEqual(["李娜", "🚀 Ann"]);
    for (const name of all)
      expect(mentions(`@${mentionHandle(name)} `, name), name).toBe(
        names(offered).includes(name),
      );
  });

  it("inserts a handle that mentions the person, spaces and symbols dropped", () => {
    expect(mentionHandle("O'Neil Ray")).toBe("ONeilRay");
    const typed = insertMention("hey @o", 4, 6, mentionHandle("O'Neil Ray"));
    expect(typed).toEqual({ text: "hey @ONeilRay ", caret: 14 });
    expect(mentions(typed.text, "O'Neil Ray")).toBe(true);
    expect(mentions("@FrankPfeift look", "Frank Pfeift")).toBe(true);
    expect(mentions("@FrankPfeift look", "Wes")).toBe(false);
  });

  it("reuses a space that already follows the caret", () => {
    expect(insertMention("hi @w there", 3, 5, "Wes")).toEqual({
      text: "hi @Wes there",
      caret: 8,
    });
  });
});

describe("who an @mention means", () => {
  const frank = { name: "Frank", others: ["Frank (3aC6)", "Bob"] };
  const later = { name: "Frank (3aC6)", others: ["Frank", "Bob"] };

  it("is found before a full stop, also when names have dots themselves", () => {
    for (const text of ["Thanks @Frank.", "@frank...", "is it @Frank?"]) {
      expect(mentions(text, "Frank")).toBe(true);
    }
    expect(mentions("Thanks @frank.eth.", "frank.eth")).toBe(true);
    expect(mentions("Ask @AdaL. now", "Ada L.")).toBe(true);
    expect(mentions("Hello @everyone.", "Frank")).toBe(true);
    expect(mentions("@frank.eth", "Frank")).toBe(false);
  });
  it("is nobody after an @ in an address, in code, or in a web page", () => {
    for (const text of [
      ...["ann@frank.io", "write to Ann.Lee+chat@frank.com, please", "a@Frank"],
      ...["https://medium.com/@frank/post", "[post](https://a.io/@frank)"],
      ...["`@Frank`", "```\n@Frank()\n```", "```css\n@frank{}\n```"],
      "<!doctype html><html><style>@frank{}</style>@everyone</html>",
    ])
      expect(mentions(text, "Frank"), text).toBe(false);
    for (const text of [
      ...["ann@frank.io and @Frank", "(@frank)", "**@Frank**", "_@frank_"],
      ...["cc:@frank", "a/@frank", "- a\n- @frank", "`x` @frank", ".@Frank"],
    ])
      expect(mentions(text, "Frank"), text).toBe(true);
  });
  it("is nobody in the name of a package, and still each of two people", () => {
    for (const text of ["@frank/tools 1.0", "npm i @frank/tools@latest"])
      expect(mentions(text, "Frank"), text).toBe(false);
    for (const text of [
      "@Frank/@Bob",
      "@frank/ Bob",
      "@Frank/Bob",
      "@frank /b",
    ])
      expect(mentions(text, "Frank"), text).toBe(true);
  });

  it("means someone only when a name or a webhook here fits", () => {
    const means = whomNamesMean(["liberuum", "Tom Reed"], ["fleet"]);
    const yes = ["liberuum", "LIBER", "tomreed", "tom", "Fleet"];
    yes.push("everyone", "here", "Here");
    for (const handle of yes) expect(means(handle), handle).toBe(true);
    const no = [
      "powerhousedao",
      "t",
      "her",
      "heres",
      "liberuum2",
      "flee",
      "every",
    ];
    for (const handle of no) expect(means(handle), handle).toBe(false);
  });

  it("is each person after @here, by the same rules as after @everyone", () => {
    for (const all of ["everyone", "here"]) {
      const yes = [`@${all}`, `Hi @${all}.`, `**@${all}**`, `> @${all}`];
      yes.push(`(@${all})`, `- a\n- @${all}, look`, `@${all.toUpperCase()}`);
      for (const text of yes) expect(mentions(text, "Bob"), text).toBe(true);
      const no = [all, `\`@${all}\``, `\`\`\`\n@${all}\n\`\`\``, `a@${all}`];
      no.push(`ann@${all}.example`, `@${all}/pkg`, `@${all}abouts`);
      no.push(`https://a.io/@${all}`, `[x](https://a.io/@${all})`);
      for (const text of no) expect(mentions(text, "Bob"), text).toBe(false);
      // Even where someone took the name before it was reserved.
      const other = { name: "Bob", others: [all] };
      expect(mentions(`@${all}`, other)).toBe(true);
    }
  });

  it("is the one with exactly that name, not one it begins", () => {
    expect(mentions("hi @Frank", frank)).toBe(true);
    expect(mentions("hi @Frank", later)).toBe(false);
    expect(mentions(`hi @${mentionHandle(later.name)}`, later)).toBe(true);
    expect(mentions(`hi @${mentionHandle(later.name)}`, frank)).toBe(false);
    expect(mentions("hi @Frank", { ...later, others: ["Bob"] })).toBe(true);
  });

  it("is the one with exactly that name, also when it ends in a full stop", () => {
    const short = { name: "Ada L.", others: ["Ada Lee"] };
    const long = { name: "Ada Lee", others: ["Ada L."] };
    for (const text of ["@AdaL. look", "@AdaL look", "Ask @AdaL."]) {
      expect(mentions(text, short), text).toBe(true);
      expect(mentions(text, long), text).toBe(false);
    }
    expect(mentions("@AdaLee look", short)).toBe(false);
    const renamed = { name: "Bea", former: ["Ada L."], others: ["Bob"] };
    expect(mentions("@AdaL. look", renamed)).toBe(true);
  });

  it("is still someone who changed their name, unless another has it now", () => {
    const renamed = { name: "Ada", former: ["Ann Lee"], others: ["Bob"] };
    expect(mentions("@AnnLee look", renamed)).toBe(true);
    expect(mentions("@Ann look", renamed)).toBe(false);
    expect(mentions("@AnnLee look", { ...renamed, others: ["Ann Lee"] })).toBe(
      false,
    );
  });
});
