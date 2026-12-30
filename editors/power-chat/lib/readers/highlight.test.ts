import { describe, expect, it } from "vitest";
import { highlight, MOST_COLOURED, type Piece } from "./highlight.js";
import { languageOf, languageOfFile } from "./languages.js";

const whole = (pieces: Piece[]) =>
  pieces
    .map((piece) => (typeof piece === "string" ? piece : piece[1]))
    .join("");
/** The pieces of one tone. */
const toned = (pieces: Piece[], tone: string) =>
  pieces.flatMap((piece) =>
    typeof piece !== "string" && piece[0] === tone ? [piece[1]] : [],
  );

describe("colours for code", () => {
  it("says what the pieces are", () => {
    const code = `import { a } from "x";\n// greet\nexport const hi = (n: number) => "<b>" + n;`;
    const pieces = highlight(code, languageOf("ts"));
    expect(whole(pieces)).toBe(code);
    expect(toned(pieces, "keyword")).toContain("import");
    expect(toned(pieces, "string")).toEqual(['"x"', '"<b>"']);
    expect(toned(pieces, "comment")).toEqual(["// greet"]);
  });

  it("colours a language within another", () => {
    const code = `<p class="x">Hi</p><script>let a = "b"</script>`;
    const pieces = highlight(code, languageOf("html"));
    expect(whole(pieces)).toBe(code);
    expect(toned(pieces, "keyword")).toEqual(["let"]);
  });

  it("shows what a change adds and removes", () => {
    const pieces = highlight("@@ -1 +1 @@\n-old\n+new\n", languageOf("diff"));
    expect(toned(pieces, "added")).toEqual(["+new"]);
    expect(toned(pieces, "removed")).toEqual(["-old"]);
  });

  it("knows contracts", () => {
    const code = `contract Bank {\n  mapping(address => uint256) balances;\n  function pay() external payable {}\n}`;
    const pieces = highlight(code, languageOf("sol"));
    expect(whole(pieces)).toBe(code);
    expect(toned(pieces, "type")).toEqual(["Bank", "address", "uint256"]);
    expect(toned(pieces, "name")).toEqual(["pay"]);
  });

  it("keeps every letter in every language", () => {
    const odd = `it's "a \`b\` <c> ' \${d} /* e\n# f -- g\n\\ {{ h }} =begin <<EOF\n`;
    for (const name of "sh c clj cmake cpp cs css dart diff dockerfile ex go graphql hs http ini java js json kt tex lua mk md nginx nix pl php ps1 proto py r rb rs scala scss sol sql swift ts xml yaml".split(
      " ",
    )) {
      const language = languageOf(name);
      expect(language, name).not.toBeNull();
      expect(whole(highlight(odd, language)), name).toBe(odd);
    }
  });

  it("knows a file by its whole name", () => {
    expect(
      ["Gemfile", "docs/Rakefile", "Gemfile.lock", "Dockerfile", "notes"].map(
        languageOfFile,
      ),
    ).toEqual(["ruby", "ruby", "yaml", "dockerfile", null]);
  });

  it("leaves the end of a long file plain, and what it doesn't know", () => {
    const code = "const a = 1;\n".repeat(20_000);
    const pieces = highlight(code, "javascript");
    expect(whole(pieces)).toBe(code);
    expect(pieces.at(-1)!.length).toBeGreaterThan(
      code.length - MOST_COLOURED - 20,
    );
    expect(highlight("a b", languageOf("txt"))).toEqual(["a b"]);
  });
});
