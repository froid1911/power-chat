/** How forwarding controls and message links render, drawn without a browser. */
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { ChatMessage } from "../lib/api.js";
import { ChatLinks } from "../lib/links.js";
import type { ServerState } from "../lib/server.js";

vi.mock("react", async (real) => ({
  ...(await real<object>()),
  useSyncExternalStore: (_watch: unknown, now: () => unknown) => now(),
}));
vi.mock("@powerhousedao/reactor-browser", async (real) => ({
  ...(await real<object>()),
  useRenown: () => null,
  useRenownUrl: () => undefined,
}));
vi.mock("../lib/back.js", () => ({
  useBack: () => undefined,
  useBackInHand: () => undefined,
}));
vi.stubGlobal("window", {
  location: {
    origin: "https://chat.example",
    pathname: "/d/team",
  },
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
});
vi.stubGlobal("document", { activeElement: null });
vi.stubGlobal("localStorage", {
  getItem: () => null,
  setItem: () => undefined,
});

const { MessageMenu } = await import("./MessageMenu.js");
const { MessageToolbar } = await import("./MessageToolbar.js");
const { ForwardDialog } = await import("./ForwardDialog.js");
const { renderMessage } = await import("../lib/format.js");

const draw = (what: ReactNode) => renderToStaticMarkup(what);
const nothing = () => undefined;

const sampleMessage: ChatMessage = {
  id: "m1",
  serverId: "s1",
  channelId: "ch-general",
  bucketId: "b1",
  authorId: "0x0000000000000000000000000000000000000001",
  authorName: "Alice",
  authorColor: "#ff0000",
  content: "Meet at noon",
  createdAt: "2026-12-28T00:38:00.000Z",
  editedAt: null,
  deleted: false,
  replyToId: null,
  reply: null,
  reactions: [],
  attachments: [],
};

const server: ServerState = {
  name: "Team",
  description: null,
  iconColor: null,
  iconEmoji: null,
  categories: [],
  channels: [
    {
      id: "ch-general",
      name: "general",
      kind: "TEXT",
      categoryId: null,
      topic: null,
      private: false,
      access: [],
    },
  ],
  roles: [
    {
      id: "everyone",
      name: "@everyone",
      color: "#a1a8b8",
      permissions: ["SEND_MESSAGES"],
      hoist: false,
    },
  ],
  members: [
    {
      id: "0x0000000000000000000000000000000000000001",
      name: "Alice",
      avatarColor: null,
      roleIds: [],
      joinedAt: "2026-01-01T00:00:00.000Z",
    },
    {
      id: "0x0000000000000000000000000000000000000002",
      name: "Bob",
      avatarColor: null,
      roleIds: [],
      joinedAt: "2026-01-01T00:00:00.000Z",
    },
  ],
};

describe("Forward in message menu and hover toolbar", () => {
  it("shows Forward in MessageMenu when onForward is provided and hides it otherwise", () => {
    const withForward = draw(
      <MessageMenu
        at={{ x: 0, y: 0 }}
        onReact={nothing}
        onAddReaction={nothing}
        onReply={nothing}
        onForward={nothing}
        onCopyHtml={nothing}
        onCopyLink={nothing}
        onClose={nothing}
      />,
    );
    expect(withForward).toContain(">Forward<");

    const withoutForward = draw(
      <MessageMenu
        at={{ x: 0, y: 0 }}
        onReact={nothing}
        onAddReaction={nothing}
        onReply={nothing}
        onCopyHtml={nothing}
        onCopyLink={nothing}
        onClose={nothing}
      />,
    );
    expect(withoutForward).not.toContain(">Forward<");
  });

  it("lets Tab into the toolbar, which takes no click until it shows", () => {
    const html = renderToStaticMarkup(
      <MessageToolbar
        pinned={false}
        onReact={() => undefined}
        onAddReaction={() => undefined}
        onReply={() => undefined}
        onMore={() => undefined}
      />,
    );
    const bar = /role="toolbar"[^>]*class="([^"]*)"/.exec(html)?.[1].split(" ");
    // A browser gives the focus to nothing that isn't displayed.
    expect(bar).toContain("flex");
    expect(bar).not.toContain("hidden");
    expect(bar).toContain("opacity-0");
    expect(bar).toContain("pointer-events-none");
    for (const when of ["group-hover", "group-has-[:focus-visible]"])
      for (const what of ["opacity-100!", "pointer-events-auto!"])
        expect(bar).toContain(`${when}:${what}`);
    // A button clicked with the mouse loses the focus once the mouse is gone.
    expect(bar).toContain(
      "group-[:not(:hover)]:has-[:focus:not(:focus-visible)]:hidden!",
    );
  });

  it("shows Forward in MessageToolbar when onForward is provided and hides it otherwise", () => {
    const withForward = draw(
      <MessageToolbar
        pinned
        onReact={nothing}
        onAddReaction={nothing}
        onReply={nothing}
        onForward={nothing}
        onMore={nothing}
      />,
    );
    expect(withForward).toContain('aria-label="Forward"');

    const withoutForward = draw(
      <MessageToolbar
        pinned
        onReact={nothing}
        onAddReaction={nothing}
        onReply={nothing}
        onMore={nothing}
      />,
    );
    expect(withoutForward).not.toContain('aria-label="Forward"');
  });
});

describe("ForwardDialog", () => {
  it("renders search, destinations, preview, note field, and disabled Send before picking", () => {
    const html = draw(
      <ForwardDialog
        message={sampleMessage}
        source={{
          kind: "channel",
          id: "ch-general",
          channel: server.channels[0],
        }}
        server={server}
        talks={[]}
        meId="0x0000000000000000000000000000000000000001"
        canTalk
        checksIdentity
        features={null}
        botFaces={new Map()}
        onSend={async () => undefined}
        onClose={nothing}
      />,
    );
    expect(html).toContain("Forward message");
    expect(html).toContain("#general");
    expect(html).toContain("Bob");
    expect(html).toContain("From Alice");
    expect(html).toContain("Meet at noon");
    expect(html).toContain("Add a note (optional)");
    expect(html).toContain("Send");
  });
});

describe("forwarded message link visibility", () => {
  const quote =
    "> **Alice** · [28 Dec 2026, 00:38](<?channel=ch-secret&message=m1>)\n> Hello";

  it("renders a clickable link for someone who may open the original", () => {
    const html = draw(
      <ChatLinks.Provider
        value={{
          nameOf: () => "#secret",
          open: nothing,
          canOpen: () => true,
        }}
      >
        <div>{renderMessage(quote)}</div>
      </ChatLinks.Provider>,
    );
    expect(html).toContain("<a ");
    expect(html).toContain("28 Dec 2026, 00:38");
  });

  it("renders plain text instead of a link for someone who may not open the original", () => {
    const html = draw(
      <ChatLinks.Provider
        value={{
          nameOf: () => "A channel you can't see",
          open: nothing,
          canOpen: () => false,
        }}
      >
        <div>{renderMessage(quote)}</div>
      </ChatLinks.Provider>,
    );
    expect(html).not.toContain("<a ");
    expect(html).toContain("28 Dec 2026, 00:38");
  });
});
