import { expect, it } from "vitest";
import { isWebPage, pageFile, runsOf } from "./code-block.js";
import { blockIn } from "./message-text.js";

it("takes the word after ``` as the language, alone on its line", () => {
  expect(blockIn("ts\nlet a;\n")).toEqual({ language: "ts", code: "let a;" });
  expect(blockIn("C++ \nint a;")).toEqual({ language: "c++", code: "int a;" });
  expect(blockIn("\nplain\n")).toEqual({ language: "", code: "plain" });
  expect(blockIn("one line")).toEqual({ language: "", code: "one line" });
  // The first line of the code, not a language.
  expect(blockIn("let a;\nb")).toEqual({ language: "", code: "let a;\nb" });
  expect(blockIn("<p>\n</p>").code).toBe("<p>\n</p>");
});

it("knows a web page by its language, or by how it begins", () => {
  expect(isWebPage("<h1>Hi</h1>", "html")).toBe(true);
  expect(isWebPage(" \n<!DOCTYPE html><p>", "")).toBe(true);
  expect(isWebPage('<html lang="en">', "")).toBe(true);
  expect(isWebPage("<h1>Hi</h1>", "")).toBe(false);
  expect(isWebPage("<!doctype html>", "text")).toBe(false);
  expect(isWebPage("<htmlx>", "")).toBe(false);
  expect(isWebPage(" ", "html")).toBe(false);
});

it("names a page after its title, as a file can be called", async () => {
  const nameOf = (title: string) =>
    pageFile(`<title>${title}</title>`).file.fileName;
  expect(nameOf("My  game")).toBe("My game.html");
  expect(nameOf("../../a:b?\u202Egpj.exe")).toBe("a b gpj.exe.html");
  expect(nameOf("Cats &amp; dogs")).toBe("Cats & dogs.html");
  expect(nameOf("")).toBe("page.html");
  // The cut falls into an emoji, which goes as a whole.
  expect(nameOf(`${"a".repeat(59)}🎉 party`)).toBe(`${"a".repeat(59)}.html`);
  const { file, bytes } = pageFile("<p>ü</p>");
  expect(file).toMatchObject({ fileName: "page.html", mimeType: "text/html" });
  expect([file.sizeBytes, await bytes.text()]).toEqual([9, "<p>ü</p>"]);
});

it("tells the lines of a drawn table from words", () => {
  const code = "Stored:\n\n┌──┬──┐\n│a │b │\n└──┴──┘\nThat is | all";
  expect(runsOf(code)).toEqual([
    { drawn: false, lines: ["Stored:", ""] },
    { drawn: true, lines: ["┌──┬──┐", "│a │b │", "└──┴──┘"] },
    { drawn: false, lines: ["That is | all"] },
  ]);
  expect(runsOf("| a | b |\n+---+---+").map(({ drawn }) => drawn)).toEqual([
    true,
  ]);
});
