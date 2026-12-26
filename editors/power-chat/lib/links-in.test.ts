import { expect, it } from "vitest";
import { chatLinkIn, linksIn } from "./links-in.js";

it("finds the links of a text, without what follows them", () => {
  expect(linksIn("see https://a.example/x, https://b.example.")).toEqual([
    "https://a.example/x",
    "https://b.example",
  ]);
  expect(linksIn('(https://a.example/x) "https://b.example/y"')).toEqual([
    "https://a.example/x",
    "https://b.example/y",
  ]);
  expect(linksIn("https://a.example https://a.example")).toHaveLength(1);
  expect(linksIn("no link: http:// or https://.")).toEqual([]);
});

it("keeps brackets that belong to a link", () => {
  const planet = "https://en.wikipedia.org/wiki/Mercury_(planet)";
  expect(linksIn(planet)).toEqual([planet]);
  expect(linksIn(`(as in ${planet}).`)).toEqual([planet]);
  expect(linksIn(`${planet}#Orbit_(tilt)_now!`)).toEqual([
    `${planet}#Orbit_(tilt)_now`,
  ]);
});

it("leaves out code, links in angle brackets, and too many", () => {
  expect(linksIn("`https://a.example` ```\nhttps://b.example\n```")).toEqual(
    [],
  );
  expect(linksIn("<https://a.example/x> https://b.example")).toEqual([
    "https://b.example",
  ]);
  expect(
    linksIn("[one](<https://a.example/x>) [two](https://b.example)"),
  ).toEqual(["https://b.example"]);
  const many = Array.from({ length: 9 }, (_, i) => `https://a.example/${i}`);
  expect(linksIn(many.join(" "))).toHaveLength(4);
});

it("isn't slowed down by odd texts", () => {
  const start = performance.now();
  for (const odd of ["https://(((", "https://.", "https://a(", "(https://"]) {
    linksIn(odd.repeat(4000));
    linksIn(odd + "(".repeat(20_000));
    linksIn(odd + ".".repeat(20_000));
  }
  expect(performance.now() - start).toBeLessThan(1500);
});

it("knows a link into a chat", () => {
  const chat = "https://workos.example/d/powerchat?channel=c&message=m";
  expect(chatLinkIn(chat)).toEqual({ messageId: "m" });
  expect(chatLinkIn("https://x.example/base/d/chat?dm=t")).toEqual({
    messageId: null,
  });
  expect(chatLinkIn("https://x.example/d/other")).toBeNull();
  expect(chatLinkIn("https://x.example/watch?channel=c&message=m")).toBeNull();
});
