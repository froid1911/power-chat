import { describe, expect, it } from "vitest";
import { justTyped, withEmojis } from "./emoticons.js";
import { Emoticons } from "./use-emoticons.js";

describe("smileys typed with the keyboard", () => {
  it("become emojis", () => {
    for (const [typed, emoji] of [
      [":)", "🙂"],
      [":-)", "🙂"],
      [":D", "😄"],
      [":-D", "😄"],
      [";)", "😉"],
      ["xD", "😆"],
      [":P", "😛"],
      [":o", "😮"],
      [":(", "🙁"],
      [":'(", "😢"],
      [":/", "😕"],
      [":*", "😘"],
      [">:(", "😠"],
      ["<3", "❤️"],
      ["</3", "💔"],
      ["-_-", "😑"],
      [":fire:", "🔥"],
      [":+1:", "👍"],
    ]) {
      expect(withEmojis(typed)).toBe(emoji);
      expect(withEmojis(`Hi ${typed} there`)).toBe(`Hi ${emoji} there`);
      expect(withEmojis(`Done!${typed}\nNext`)).toBe(`Done!${emoji}\nNext`);
    }
  });

  it("may be longer, side by side, or before a sentence's end", () => {
    expect(withEmojis(":))) :DDD :((((")).toBe("😄 😄 😢");
    expect(withEmojis(":) :) <3")).toBe("🙂 🙂 ❤️");
    expect(withEmojis("Nice :), thanks :D.")).toBe("Nice 🙂, thanks 😄.");
    expect(withEmojis("🎉:)")).toBe("🎉🙂");
    expect(withEmojis(":fire::fire:")).toBe("🔥🔥");
  });

  it("leave the ) of a bracket alone", () => {
    expect(withEmojis("(see you :))")).toBe("(see you 🙂)");
    expect(withEmojis("(see you :D)")).toBe("(see you 😄)");
    expect(withEmojis("(so :) and :))")).toBe("(so 🙂 and 🙂)");
    expect(withEmojis("(yes) :))")).toBe("(yes) 😄");
    // A ) that closes nothing says nothing about the ( after it.
    expect(withEmojis("1) Come by (or not :))")).toBe("1) Come by (or not 🙂)");
    expect(withEmojis("(cool B-) see you :))")).toBe("(cool 😎 see you 🙂)");
    expect(withEmojis("1) Come by :))")).toBe("1) Come by 😄");
  });

  it("are nothing where one wrote something else", () => {
    for (const text of [
      "http://localhost:8080/:D",
      "See https://a.example/x_:)",
      "At 10:30, or 10:0",
      "A) this B) that",
      "std::D and C:/temp and note:D",
      "if 5 <3 then",
      "| Name :| Value |",
      "| :-| :- | :-: |",
      "*Attention :*",
      "`:)` and ``x :) y``",
      "```\na :) b\n:fire:\n```",
      "```js\nnot closed :) ",
      "12:100:30",
      "¯\\_(ツ)_/¯",
      ":unknown:",
      "<!doctype html><html><body>:) </body></html>",
    ]) {
      expect(withEmojis(text)).toBe(text);
    }
  });

  it("stay as they are if someone wants that", () => {
    expect(withEmojis(":) :D", new Set([":)"]))).toBe(":) 😄");
  });
});

describe("while typing", () => {
  /** Types letter by letter, as the box does it. "<" is Backspace. */
  const type = (keys: string) => {
    const box = new Emoticons();
    let now = { text: "", caret: 0 };
    for (const key of keys) {
      const { text, caret } = now;
      const next =
        key === "⌫"
          ? {
              text: text.slice(0, caret - 1) + text.slice(caret),
              caret: caret - 1,
            }
          : {
              text: text.slice(0, caret) + key + text.slice(caret),
              caret: caret + key.length,
            };
      now = box.change(text, next) ?? next;
    }
    return { ...now, box };
  };

  it("one is made by the blank after it", () => {
    expect(type("Hi :)").text).toBe("Hi :)");
    expect(type("Hi :) ")).toMatchObject({ text: "Hi 🙂 ", caret: 6 });
    expect(type("Hi :)\nyou").text).toBe("Hi 🙂\nyou");
    expect(type("`a :) b` :) ").text).toBe("`a :) b` 🙂 ");
  });

  it("only the one before the caret is made", () => {
    expect(justTyped("a :) b ", 7)).toBeNull();
    expect(justTyped(":) b", 3)).toMatchObject({ start: 0, typed: ":)" });
  });

  it("goes back with Backspace, and stays so when it is sent", () => {
    const { text, box } = type("Hi :) ⌫");
    expect(text).toBe("Hi :)");
    expect(box.finish(text)).toBe("Hi :)");
    expect(type("Hi :) ⌫ :) ok :D ").text).toBe("Hi :) :) ok 😄 ");
    // Later, Backspace only takes away.
    expect(type("Hi :) a⌫⌫").text).toBe("Hi 🙂");
    box.done();
    expect(box.finish(text)).toBe("Hi 🙂");
  });

  it("goes back with Ctrl+Z", () => {
    const { text, box } = type("Hi :) ");
    expect(box.undo("something else")).toBeNull();
    expect(box.undo(text)).toEqual({ text: "Hi :)", caret: 5 });
    expect(box.finish("Hi :)")).toBe("Hi :)");
  });

  it("the last one is made when it is sent", () => {
    const { text, box } = type("Bye :D");
    expect(box.finish(text)).toBe("Bye 😄");
  });

  it("a message that is edited keeps what it had", () => {
    const box = new Emoticons();
    box.keep("Old :)");
    expect(box.finish("Old :) and new :D")).toBe("Old :) and new 😄");
  });
});
