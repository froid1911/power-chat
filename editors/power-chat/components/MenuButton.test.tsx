/** ☰ on a phone, by what waits in the list behind it. */
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import type { Talk, Unread } from "../lib/api.js";
import type { Channel } from "../lib/server.js";
import { SidebarClosed } from "../lib/sidebar.js";
import { WaitingElsewhere, waitingElsewhere } from "../lib/waiting.js";
import { MenuButton } from "./MenuButton.js";

const channel = (id: string) => ({ id, name: id, kind: "TEXT" }) as Channel;
const listed = ["general", "random", "quiet"].map(channel);
type Count = Unread["channels"][number];
const count = (channelId: string, unread: number, mentions = 0): Count => ({
  ...{ channelId, unread, mentions, muted: false },
});
const talk = (id: string, unread: number, muted = false) =>
  ({ id, unread, muted }) as Talk;

/** In #general, unless a conversation is open. */
const drawn = (
  channels: Count[],
  talks: Talk[] = [],
  talkId?: string,
  /** On a computer: whether the sidebar is closed. */
  closed: boolean | null = null,
) => {
  const waiting = waitingElsewhere(
    { serverId: "s", channels, unread: 0, mentions: 0 } as Unread,
    talks,
    listed,
    { channelId: talkId ? null : "general", talkId: talkId ?? null },
  );
  const html = renderToStaticMarkup(
    <WaitingElsewhere.Provider value={waiting}>
      <SidebarClosed.Provider value={closed}>
        <MenuButton onClick={() => undefined} />
      </SidebarClosed.Provider>
    </WaitingElsewhere.Provider>,
  );
  return {
    html,
    label: /aria-label="([^"]*)"/.exec(html)?.[1],
    mark: /<span[^>]*>([^<]*)<\/span>/.exec(html)?.[1],
  };
};

it("has no mark while nothing waits, or only in what is open", () => {
  const nothing = { label: "Channels", mark: undefined };
  expect(drawn([])).toMatchObject(nothing);
  expect(drawn([count("general", 3, 2)])).toMatchObject(nothing);
  expect(drawn([], [talk("ann", 4)], "ann")).toMatchObject(nothing);
});

it("counts mentions and direct messages, and says both", () => {
  expect(drawn([count("random", 5, 2)])).toMatchObject({
    label: "Channels, 2 mentions",
    mark: "2",
  });
  expect(drawn([count("random", 1, 1)], [talk("ann", 1)])).toMatchObject({
    label: "Channels, 1 mention, 1 direct message",
    mark: "2",
  });
});

it("counts the channel behind an open conversation", () => {
  const { label } = drawn([count("general", 1, 1)], [talk("ann", 2)], "ann");
  expect(label).toBe("Channels, 1 mention");
});

it("has a dot without a number for messages that are only unread", () => {
  expect(drawn([count("random", 5)])).toMatchObject({
    label: "Channels, unread messages",
    mark: "",
  });
});

it("shows of a muted channel its mentions only, and of a muted conversation nothing", () => {
  const muted = (unread: number, mentions: number) => ({
    ...count("quiet", unread, mentions),
    muted: true,
  });
  expect(drawn([muted(3, 0)], [talk("ann", 2, true)]).label).toBe("Channels");
  expect(drawn([muted(3, 1)]).label).toBe("Channels, 1 mention");
});

it("says nothing of a channel that isn't in the list any more", () => {
  expect(drawn([count("secret", 5, 2)]).label).toBe("Channels");
});

it("stops at 99+, and moves nothing in the header", () => {
  const { html, label, mark } = drawn([count("random", 200, 120)]);
  expect(mark).toBe("99+");
  expect(label).toBe("Channels, 120 mentions");
  expect(html).toMatch(/<span[^>]*class="absolute /);
});

it("closes the sidebar on a computer, and says what waits once it is closed", () => {
  const some = [count("random", 5, 2)];
  const open = drawn(some, [], undefined, false);
  expect(open).toMatchObject({ label: "Close the sidebar", mark: undefined });
  expect(open.html).toContain('aria-expanded="true"');
  const closed = drawn(some, [], undefined, true);
  expect(closed).toMatchObject({
    label: "Open the sidebar, 2 mentions",
    mark: "2",
  });
  expect(closed.html).toContain('aria-expanded="false"');
  // On a computer it shows, where ☰ doesn't.
  expect(open.html + closed.html).not.toContain("md:hidden!");
  expect(drawn(some).html).toContain("md:hidden!");
});
