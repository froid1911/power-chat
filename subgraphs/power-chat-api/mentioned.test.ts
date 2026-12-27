import { describe, expect, it, vi } from "vitest";
import {
  mentionHandle,
  mentions,
  type Mentioned,
} from "../../editors/power-chat/lib/mentions.js";
import { mentionsOf } from "./mentioned.js";

const PEOPLE = [
  "Frank",
  "Frank (3aC6)",
  "Frank Smith",
  "Émile Zola",
  "ΣΟΦΟΣ",
  "İpek",
  "李 小龙",
  "x",
  "",
  "🙂",
  "Eve",
  "Hera",
];
const SAID = [
  ...PEOPLE.map((name) => `@${mentionHandle(name)}`),
  ...PEOPLE.map((name) => `@${mentionHandle(name).toUpperCase()}: hello`),
  ...PEOPLE.map((name) => `see @${mentionHandle(name).slice(0, 3)}.`),
  "@everyone look",
  "@HERE",
  "`@Frank` is code",
  "mail frank@example.org",
  "[@Frank](https://example.org/@Frank)",
  "@f",
  "@fr and @Fran",
  "@Frankie",
  "nobody",
  "@",
];

describe("mentionsOf", () => {
  it("says the same as the app's mentions, for everyone", () => {
    let found = 0;
    for (const name of PEOPLE) {
      const who: Mentioned = {
        name,
        former: name === "Eve" ? ["Frankie", "Old Name"] : undefined,
        others: PEOPLE.filter((other) => other !== name),
      };
      const isMeant = mentionsOf(who);
      for (const text of [...SAID, ...SAID]) {
        expect([name, text, isMeant(text)]).toEqual([
          name,
          text,
          mentions(text, who),
        ]);
        if (isMeant(text)) found++;
      }
    }
    expect(found).toBeGreaterThan(50);
  });

  it("looks at the others only for a word that could mean them", () => {
    const looked = vi.fn();
    const others = new Proxy(["Bea", "Cy"], {
      get(target, key, self) {
        if (key === "some") looked();
        return Reflect.get(target, key, self) as unknown;
      },
    });
    const isMeant = mentionsOf({ name: "Ada", others });
    for (let i = 0; i < 100; i++) {
      expect(isMeant("@Bea and @Cy")).toBe(false);
      expect(isMeant("@Bea and @ad")).toBe(true);
    }
    expect(looked).toHaveBeenCalledTimes(1);
  });
});
