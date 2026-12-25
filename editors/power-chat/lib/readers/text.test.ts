import { describe, expect, it } from "vitest";
import { spreadJson } from "./json.js";
import { decodeText, MOST_CHARS, tidyText } from "./text.js";

const utf8 = (text: string) => new TextEncoder().encode(text);
const utf16 = (text: string, big = false) => {
  const bytes = new Uint8Array(text.length * 2);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < text.length; i++)
    view.setUint16(i * 2, text.charCodeAt(i), !big);
  return bytes;
};

describe("the letters of a text file", () => {
  it("reads UTF-8, with and without a mark", () => {
    expect(decodeText(utf8("Grüße 👋"))).toBe("Grüße 👋");
    expect(decodeText(Uint8Array.from([0xef, 0xbb, 0xbf, 65]))).toBe("A");
  });

  it("reads UTF-16, with and without a mark", () => {
    const text = "Name;Größe\r\nAda;12";
    expect(decodeText(utf16(text))).toBe(text);
    expect(decodeText(utf16(text, true))).toBe(text);
    expect(decodeText(utf16(`\ufeff${text}`))).toBe(text);
    expect(decodeText(utf16(`\ufeff${text}`, true))).toBe(text);
  });

  it("reads what older programs of Windows wrote", () => {
    const old = Uint8Array.from([0x47, 0x72, 0xfc, 0xdf, 0x65, 0x20, 0x80]);
    expect(decodeText(old)).toBe("Grüße €");
  });

  it("isn't bothered by an end in the middle of a letter", () => {
    const bytes = utf8("Grüße");
    expect(decodeText(bytes.subarray(0, 3))).toBe("Gr");
  });

  it("says when it isn't a text", () => {
    const picture = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0]);
    expect(() => decodeText(picture)).toThrow(/isn't a text/);
    const noise = Uint8Array.from({ length: 5000 }, (_, i) => (i * 7919) % 256);
    expect(() => decodeText(noise)).toThrow(/isn't a text/);
  });
});

describe("a text made fit to show", () => {
  it("knows every kind of line break", () => {
    expect(tidyText("a\r\nb\rc\nd").text).toBe("a\nb\nc\nd");
  });

  it("leaves out the colours of a terminal", () => {
    expect(tidyText("\x1b[1;31mError\x1b[0m: no").text).toBe("Error: no");
  });

  it("ends a long text at a line", () => {
    const line = `${"x".repeat(99)}\n`;
    const { text, cut } = tidyText(line.repeat(5000));
    expect(cut).toBe(true);
    expect(text.length).toBeLessThanOrEqual(MOST_CHARS);
    expect(text.endsWith("x")).toBe(true);
    expect(tidyText(line).cut).toBe(false);
  });

  it("cuts a line that has no end", () => {
    const { text } = tidyText(`short\n${"y".repeat(300_000)}\nshort`);
    const [first, long, last] = text.split("\n");
    expect([first, last]).toEqual(["short", "short"]);
    expect(long).toMatch(/^y{5000} … \(295,000 more characters\)$/);
  });
});

describe("JSON on one line", () => {
  it("gets a line for every value", () => {
    const dense = JSON.stringify({
      name: "a: b, {c}",
      list: [1, 2, { deep: null }],
      none: {},
      nothing: [],
      quote: 'say "hi" \\',
    });
    const spread = spreadJson(dense, 10_000);
    expect(spread).toBe(JSON.stringify(JSON.parse(dense), null, 2));
  });

  it("keeps numbers as they are written", () => {
    const dense = `{"id":12345678901234567890,"price":1.10,"text":"${"x".repeat(50)}"}`;
    expect(spreadJson(dense, 10_000)).toContain('"id": 12345678901234567890,');
    expect(spreadJson(dense, 10_000)).toContain('"price": 1.10,');
  });

  it("leaves alone what has lines already, or is broken", () => {
    expect(spreadJson('{\n  "a": 1\n}', 10_000)).toBeNull();
    expect(spreadJson(`{"a": ${"[".repeat(100)}`, 10_000)).toBeNull();
    expect(spreadJson('{"a":1}', 10_000)).toBeNull();
  });

  it("stops where it gets too long", () => {
    const dense = JSON.stringify(Array.from({ length: 100_000 }, (_, i) => i));
    expect(spreadJson(dense, 5_000)!.length).toBeLessThan(5_100);
  });

  it("isn't thrown off by depth", () => {
    const deep = `${"[".repeat(3_000)}${"]".repeat(3_000)}`;
    expect(spreadJson(deep, 100_000)!.length).toBeLessThan(110_000);
  });
});

it("reads a text with a single broken byte as what it is", () => {
  const log = new TextEncoder().encode(
    "Grüße aus Köln, schöne Straße: ✓\n".repeat(20),
  );
  log[200] = 0xff;
  const text = decodeText(log);
  expect(text).toContain("Grüße aus Köln, schöne Straße: ✓");
  expect(text.match(/\ufffd/g)?.length).toBeLessThan(3);
});
