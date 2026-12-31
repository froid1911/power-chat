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

it("forgets a jump once another channel or conversation is opened", () => {
  // Else that one looks for a message it doesn't have.
  for (const name of ["openTalk", "selectChannel"]) {
    const body = new RegExp(`const ${name} = .*?\\n  (?:\\};|\\);)`, "s");
    expect(body.exec(SERVER)?.[0]).toContain("setJumpRequest(null);");
  }
  // The channel first, which forgets the jump, and then the new one.
  expect(SERVER).toMatch(
    /const openMessage = .{0,150}selectChannel\(target\);.{0,150}setJumpRequest\(messageId\);/s,
  );
});

it("searches again for the same words, in a channel and a conversation", () => {
  for (const file of [SERVER, TALKS]) {
    expect(file).toMatch(/onSearch=\{[^}]*setSearchRound\(\(n\) => n \+ 1\);/);
    expect(file).toContain("round={searchRound}");
  }
});

it("forwards under the id that the dialog keeps for a second try", () => {
  // Made once, before the first try: the app may try again by itself.
  expect(SERVER).toMatch(
    /const id = idFor\(targetChannelId, content\);\s*await whenThereIsRoom\(\(\) =>\s*api\.post\(\{[^}]*\bid,/,
  );
});

it("counts on ☰ what the list has, without what the list shows as open", () => {
  expect(SERVER).toMatch(
    /waitingElsewhere\(counts, talks, shown, \{\s*channelId: listOpenId,\s*talkId,/,
  );
  expect(SERVER).toContain("channelId={listOpenId}");
  expect(SERVER).toContain("openId={talkId}");
  expect(SERVER).toContain("<WaitingElsewhere.Provider value={elsewhere}>");
});

it("keeps the page from being pulled only where the profile can be opened", () => {
  // Kept out, or without a channel, there is no way to its Reload. The other
  // screens of App.tsx don't have this mark at all.
  expect(SERVER).toMatch(
    /usePageMark\(\s*"data-power-chat-reload",\s*!refused && \(navOpen \|\| !!\(talk \|\| waiting \|\| channel\)\),/,
  );
  for (const file of ["App.tsx", "Shell.tsx"])
    expect(read(file)).not.toContain("data-power-chat-reload");
});
