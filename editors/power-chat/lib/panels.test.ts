/** What the panels beside the chat go by, which can't be opened in a test. */
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const read = (file: string) =>
  readFileSync(new URL(`../components/${file}`, import.meta.url), "utf-8");
const SERVER = read("ServerScreen.tsx");
const TALKS = read("Talks.tsx");

it("closes what a search found over the chat before it jumps to a message", () => {
  expect(SERVER).toMatch(
    /const openMessage = [^{]*\{[^}]*if \(narrow\) closeDrawers\(\);/,
  );
  // The members too: they would take the place of the results.
  expect(/const closeDrawers = [^;]*;[^}]*/.exec(SERVER)?.[0]).toMatch(
    /setMobileMembers\(false\);\s*setSearchQuery\(null\);/,
  );
  expect(TALKS).toMatch(
    /onJump=\{\(_channelId, messageId\) => \{[^}]*if \(narrow\) setQuery\(null\);\s*onJump\(messageId\);/,
  );
});

it("asks for a channel's numbers only where the strip over it can show", () => {
  const asked = /useStats\([^;]*;/.exec(SERVER)?.[0];
  expect(asked).toContain('channel.kind !== "VOICE"');
});

it("shows or hides the members as their button says", () => {
  expect(SERVER).toContain("membersOpen={membersInSight}");
  expect(SERVER).toContain("setMembersOpen(!membersInSight)");
});

it("searches again for the same words, in a channel and a conversation", () => {
  for (const file of [SERVER, TALKS]) {
    expect(file).toMatch(/onSearch=\{[^}]*setSearchRound\(\(n\) => n \+ 1\);/);
    expect(file).toContain("round={searchRound}");
  }
});
