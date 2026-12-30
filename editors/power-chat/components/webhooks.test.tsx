/** How webhooks look in the chat and in the settings, drawn without a browser. */
import { shortTime } from "../lib/format.js";
import { packCard } from "../lib/webhook-card.js";
import { markInk } from "./WebhookMark.js";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { ChatApi, ChatMessage, Webhook } from "../lib/api.js";
import type { ServerState } from "../lib/server.js";
import type { MessageActions } from "./MessageItem.js";

/** The effects that run, counted from the next one. */
const effects = vi.hoisted(() => ({ left: 0 }));
// Drawn once, as on a server: a store is what it is now.
vi.mock("react", async (real) => ({
  ...(await real<object>()),
  useEffect: (work: () => void) => {
    if (effects.left > 0) {
      effects.left--;
      work();
    }
  },
  useSyncExternalStore: (_watch: unknown, now: () => unknown) => now(),
}));
vi.mock("@powerhousedao/reactor-browser", async (real) => ({
  ...(await real<object>()),
  useRenown: () => null,
  useRenownUrl: () => undefined,
}));
vi.mock("./LinkPreviews.js", () => ({ LinkPreviews: () => null }));
vi.mock("./MessageFiles.js", () => ({
  MessageFiles: () => null,
  useSeen: () => [null, false],
  GifEmbed: () => null,
}));
const kept = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (key: string) => kept.get(key) ?? null,
  setItem: (key: string, value: string) => void kept.set(key, value),
});

vi.mock("../lib/bot-jobs.js", async (real) => ({
  ...(await real<object>()),
  zoneHere: () => "Europe/Lisbon",
}));
const { clock } = await import("../lib/clock.js");
const { MessageItem } = await import("./MessageItem.js");
const { ShowProfile } = await import("./ProfileCard.js");
const { isSameSender } = await import("../lib/webhooks.js");
const { WebhookForm } = await import("./WebhookForm.js");
const { WebhookSettings } = await import("./WebhookSettings.js");
const { WebhookGuide } = await import("./WebhookGuide.js");
const { WebhookDetails } = await import("./WebhookDetails.js");

const draw = (what: ReactNode) => renderToStaticMarkup(what);
const nothing = () => undefined;

const message = (more: Partial<ChatMessage>): ChatMessage => ({
  id: "m1",
  serverId: "s1",
  channelId: "general",
  bucketId: "b1",
  authorId: "0x1",
  authorName: "GitHub",
  authorColor: null,
  content: "Hello",
  createdAt: "2026-12-26T10:00:00.000Z",
  editedAt: null,
  deleted: false,
  replyToId: null,
  reply: null,
  reactions: [],
  attachments: [],
  ...more,
});
const inChat = (
  shown: ChatMessage,
  at: {
    grouped?: boolean;
    wide?: boolean;
    newest?: boolean;
    highlighted?: boolean;
  } = {},
) =>
  draw(
    <ShowProfile.Provider value={nothing}>
      <MessageItem
        message={shown}
        grouped={at.grouped ?? false}
        meId="0x2"
        who={{ name: "Ada" }}
        canModerate={false}
        highlighted={at.highlighted ?? false}
        newest={at.newest}
        is24h
        wide={at.wide ?? false}
        actions={{} as MessageActions}
      />
    </ShowProfile.Provider>,
  );

describe("a message from a webhook", () => {
  it("offers a text preview only to bot and webhook authors", () => {
    for (const authorId of ["bot:1", "webhook:w", "webhook:service"])
      expect(inChat(message({ authorId }))).toContain('data-fold-limit="92"');
    expect(inChat(message({}))).not.toContain("data-fold-limit");
  });
  it("opens details only for a webhook, with a native keyboard button", () => {
    const content = packCard({
      line: ["Backup done"],
      facts: [{ name: "Files", value: ["42 files"] }],
      quotes: [],
    })!;
    const html = inChat(message({ authorId: "webhook:w", content }));
    expect(html).toMatch(
      /<button[^>]+aria-expanded="false"[^>]+aria-label="See more about Backup done"/,
    );
    expect(html).toContain(
      'id="' + /aria-controls="([^"]+)"/.exec(html)?.[1] + '"',
    );
    expect(html).not.toContain("42 files");
    for (const at of [{ newest: true }, { highlighted: true }]) {
      const open = inChat(message({ authorId: "webhook:w", content }), at);
      expect(open).toMatch(/42 files.*aria-expanded="true".*See less/);
    }
    const typed = inChat(message({ content }));
    expect(typed).not.toContain("See more");
    expect(typed).toContain("42 files");
    const alone = packCard({ line: ["Done"], facts: [], quotes: [] })!;
    expect(
      inChat(message({ authorId: "webhook:w", content: alone })),
    ).not.toContain("See more");
  });
  it("offers its link also when it has nothing else to show", () => {
    const content = packCard({
      line: ["Backup done"],
      ...{ facts: [], quotes: [] },
      open: { name: "Open the backup", url: "https://x.io/b" },
    })!;
    const shown = message({ authorId: "webhook:w", content });
    expect(inChat(shown)).toContain("See more");
    expect(inChat(shown, { newest: true })).toMatch(
      /href="https:\/\/x\.io\/b"[^>]*>Open the backup</,
    );
  });
  it("looks like the app that it leads to, with how it stands on top", () => {
    const card = (name: string) =>
      inChat(
        message({
          authorId: "webhook:w",
          content: packCard({
            line: ["Moved"],
            facts: [
              { name: "Project", value: ["Website"] },
              { name: "Priority", value: [{ mark: "High", icon: "HIGH" }] },
              { name: "Status", value: [{ mark: "Done", icon: "COMPLETED" }] },
            ],
            quotes: [
              { name: "Description", text: "A page about us" },
              { name: "New comment", text: "Works now" },
            ],
            open: { name, url: "https://x.io/a" },
          })!,
        }),
        { newest: true },
      );
    const ours = card("Open in Issueyard");
    expect(ours).toContain("data:image/webp;base64,");
    expect(ours).toMatch(
      /Issueyard<.*Done.*High.*Works now.*Website.*A page about us.*Open in Issueyard</s,
    );
    // This one says itself when the work was, and once is enough.
    const time = inChat(
      message({
        authorId: "webhook:w",
        content: packCard({
          line: ["Worked"],
          facts: [
            { name: "Project", value: [{ mark: "Website", color: "#e57cd8" }] },
            { name: "When", value: ["Tue 29 Dec, 09:00 to 10:30"] },
          ],
          quotes: [],
          open: { name: "Open Time Tracking", url: "https://x.io/t" },
        })!,
      }),
      { newest: true },
    );
    expect(time).toMatch(/Time Tracking<.*Website.*09:00 to 10:30/s);
    expect(time.match(/>When</g)).toHaveLength(1);
    // Another service has no looks here, and keeps those of the chat.
    const other = card("Open the shop");
    expect(other).not.toContain("--card-title");
    expect(other).toMatch(/Done.*High.*Works now.*Website.*A page about us/s);
  });
  it("says when, also under another post of the same service", () => {
    const content = packCard({ line: ["Done"], facts: [], quotes: [] })!;
    const shown = message({ authorId: "webhook:w", content });
    const time = shortTime(shown.createdAt, true);
    const beside = inChat(shown, { grouped: true });
    expect(beside).toMatch(new RegExp(`[" ]visible"[^>]*>${time}<`));
    const inLine = inChat(shown, { grouped: true, wide: true });
    expect(inLine).toContain(`>${time}<`);
  });
  it("keeps bright colors and lifts dark marks off the chat", () => {
    expect(markInk("#22c55e")).toBe("#22c55e");
    expect(markInk("#6b7280")).not.toBe("#6b7280");
    expect(markInk("#000")).toBe(markInk("#000000"));
  });
  it("shows marks on the title area of an app, also on a light one", () => {
    const html = inChat(
      message({
        authorId: "webhook:w",
        content: packCard({
          line: ["Moved"],
          facts: [
            {
              name: "Status",
              value: [{ mark: "Done", icon: "COMPLETED", color: "#22c55e" }],
            },
            { name: "Priority", value: [{ mark: "High", icon: "HIGH" }] },
            { name: "Project", value: [{ mark: "Site", color: "#14532d" }] },
          ],
          quotes: [],
          open: { name: "Open Masthead", url: "https://x.io/m" },
        })!,
      }),
      { newest: true },
    );
    const light = (color: string) => {
      const [r, g, b] = (
        color.startsWith("#")
          ? [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16))
          : color.match(/\d+/g)!.map(Number)
      ).map((n) => ((n / 255 + 0.055) / 1.055) ** 2.4);
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const inks = [...html.matchAll(/<svg[^>]*style="color:([^"]+)"/g)];
    const [done, high, site] = inks.map(([, ink]) => ink);
    // Both ends of its light blue.
    for (const ground of ["#8cd3f7", "#6cc3ef"])
      expect(
        (light(ground) + 0.05) / (light(done) + 0.05),
      ).toBeGreaterThanOrEqual(3);
    expect(site).toBe("#14532d");
    // Without a color of its own it is as the words there, and the tick in
    // a dark mark is light.
    expect(high).toBe("var(--pc-text-2)");
    expect(html).toMatch(/--pc-text-2:#000000;--pc-chat:#8cd3f7/);
  });
  it("has a badge, and opens no profile from the name or the picture", () => {
    const html = inChat(message({ authorId: "webhook:w1" }));
    expect(html).toContain(">Webhook</span>");
    expect(html).not.toContain("Profile of");
    expect(html).not.toContain("<button");
  });
  it("is told from one of a person with the same name", () => {
    const html = inChat(message({}));
    expect(html).not.toContain(">Webhook</span>");
    expect(html).toContain("Profile of GitHub");
  });
  it("has the badge where it is quoted, too", () => {
    const reply = {
      id: "m0",
      authorId: "webhook:w1",
      authorName: "GitHub",
      authorColor: null,
      content: "2 commits",
      deleted: false,
      attachmentCount: 0,
    };
    const html = inChat(message({ replyToId: "m0", reply }));
    expect(html).toContain(">Webhook</span>");
  });
});

describe("what others sent to a bot's own address", () => {
  const arrived = {
    id: "wh-bot-1",
    authorId: "webhook:o1",
    authorName: "Fleet",
  };
  it("is told from what the bot wrote, also where it is quoted", () => {
    expect(inChat(message(arrived))).toContain(">Incoming</span>");
    const wrote = inChat(message({ ...arrived, id: "m2" }));
    expect(wrote).not.toContain(">Incoming</span>");
    const reply = {
      ...{ ...arrived, authorColor: null, content: "The disk is full" },
      ...{ deleted: false, attachmentCount: 0 },
    };
    const quoted = inChat(message({ replyToId: reply.id, reply }));
    expect(quoted).toContain(">Incoming</span>");
  });
  it("never stands under the name above what the bot wrote", () => {
    const own = { ...arrived, id: "m2" };
    expect(isSameSender(own, arrived)).toBe(false);
    expect(isSameSender(arrived, own)).toBe(false);
    expect(isSameSender(arrived, { ...arrived, id: "wh-bot-2" })).toBe(true);
    expect(isSameSender(own, { ...own, authorName: "Ship" })).toBe(false);
  });
});

const state = {
  members: [{ id: "0x2", name: "Ada" }],
  categories: [],
  channels: [
    { id: "general", name: "general", kind: "TEXT", private: false },
    { id: "plans", name: "plans", kind: "TEXT", private: true },
    { id: "lounge", name: "lounge", kind: "VOICE", private: false },
  ],
} as unknown as ServerState;
const ADDRESS = "https://sb.example/hook/w1/very-secret";
const webhook = (more: Partial<Webhook> = {}): Webhook => ({
  id: "w1",
  name: "GitHub",
  color: null,
  picture: null,
  channelId: "plans",
  url: ADDRESS,
  signature: "GITHUB",
  signatureHeader: null,
  hasSecret: true,
  mentions: false,
  standing: "ON",
  madeBy: "0x3",
  madeByName: "Bob",
  createdAt: "2026-12-20T10:00:00.000Z",
  lastAt: null,
  lastResult: null,
  ...more,
});

describe("the settings of a webhook", () => {
  const form = (of: Webhook | null) =>
    draw(
      <WebhookForm
        state={state}
        webhook={of}
        busy={false}
        onSave={nothing}
        onCancel={nothing}
      />,
    );
  const details = (of: Webhook, chat = state) =>
    draw(
      <WebhookDetails
        state={chat}
        me={{ id: "0x2", name: "Ada", color: "#fff", signedIn: true }}
        api={{ webhookUrl: () => ADDRESS } as unknown as ChatApi}
        serverId="s1"
        driveId={null}
        run={() => Promise.resolve(true)}
        manage={() => Promise.resolve()}
        busy={false}
        webhook={of}
        change={() => Promise.resolve(true)}
        onEdit={nothing}
        onDelete={nothing}
        onBack={nothing}
      />,
    );

  it("keep the secret that is set, and mark a private channel", () => {
    const html = form(webhook());
    expect(html).toContain("Leave this empty to keep it");
    expect(html).toContain("🔒 plans (private)");
    expect(html).not.toContain("lounge");
  });
  it("ask for another channel when the one it had is gone", () => {
    expect(form(webhook({ channelId: "gone" }))).toContain("Choose a channel");
    expect(form(null)).not.toContain("Choose a channel");
  });
  it("show no address before someone asks for it, nor in the guide", () => {
    expect(details(webhook())).not.toContain("very-secret");
    expect(details(webhook({ signature: "NONE" }))).not.toContain(
      "very-secret",
    );
    const guide = (shown: boolean) =>
      draw(
        <WebhookGuide
          webhook={webhook({ signature: "NONE" })}
          address={ADDRESS}
          shown={shown}
          first
        />,
      );
    expect(guide(false)).not.toContain("very-secret");
    expect(guide(false)).toContain("See more");
    expect(guide(true)).toContain("very-secret");
  });
  it("offer no other picture while the channel is gone", () => {
    expect(details(webhook())).toContain("Add a picture of GitHub");
    const html = details(
      webhook({
        ...{ channelId: "gone", standing: "CHANNEL_GONE" },
        picture: "data:image/png;base64,AA==",
      }),
    );
    expect(html).not.toMatch(/picture of GitHub/);
    expect(html).toContain(">Choose a channel<");
    expect(html).toContain('aria-label="Change GitHub"');
  });
  it("say that Stripe's own events aren't written", () => {
    const html = details(webhook({ signature: "STRIPE" }));
    expect(html).toContain("own events can&#x27;t be shown yet");
    expect(html).not.toContain("Choose the events");
  });
  it("offer to take it over only when its maker is gone", () => {
    expect(details(webhook())).toContain(">Pause<");
    expect(details(webhook({ standing: "PAUSED" }))).toContain(">Resume<");
    const html = details(webhook({ standing: "MAKER_GONE" }));
    expect(html).toContain(">Take over<");
    expect(html).toContain("name of Bob");
    expect(html).toContain("If a bot answers its messages, that job stands");
    expect(html).not.toContain(">Resume<");
  });
  it("say why its maker is gone: without the role, or without the chat", () => {
    const gone = webhook({ standing: "MAKER_GONE" });
    const without = details(gone);
    expect(without.match(/is no longer an administrator/g)).toHaveLength(2);
    const html = details(gone, {
      ...state,
      members: [...state.members, { id: "0x3", name: "Bob", roleIds: ["a"] }],
      roles: [{ id: "a", permissions: ["ADMINISTRATOR"] }],
    } as unknown as ServerState);
    expect(html).not.toContain("no longer an administrator");
    expect(html.match(/can&#x27;t open this chat any more/g)).toHaveLength(2);
  });
  it("say before someone resumes another one's that it becomes theirs", () => {
    const says = "it writes in your name from then on";
    const theirs = details(webhook({ standing: "PAUSED" }));
    expect(theirs).toContain(says);
    expect(theirs).toContain("If a bot answers its messages, that job stands");
    const id = /aria-describedby="([^"]+)"[^>]*>Resume</.exec(theirs)?.[1];
    expect(theirs).toContain(`<p id="${id}"`);
    for (const of of [
      webhook({ standing: "PAUSED", madeBy: "0x2" }),
      webhook({ standing: "ON" }),
    ])
      expect(details(of)).not.toContain(says);
  });
});

describe("the list of webhooks", () => {
  /** With `ok`, it has been asked for already, and came or didn't. */
  const list = (ok?: boolean) => {
    effects.left = ok === undefined ? 0 : 1;
    // Answers at once, while it is drawn.
    const run = () => ({ then: (next: (ok: boolean) => void) => next(ok!) });
    return draw(
      <WebhookSettings
        state={state}
        me={{ id: "0x2", name: "Ada", color: "#fff", signedIn: true }}
        api={{} as unknown as ChatApi}
        serverId="s1"
        driveId={null}
        run={run as unknown as () => Promise<boolean>}
        manage={() => Promise.resolve()}
        busy={false}
      />,
    );
  };
  it("is loading before anything was asked", () => {
    expect(list()).toContain("Loading…");
    expect(list()).not.toContain("Try again");
  });
  it("can be asked for again once it went wrong", () => {
    expect(list(false)).toContain("Try again");
    expect(list(false)).not.toContain("Loading…");
  });
});

it("keeps the posted time and adds the reader's on a webhook card", () => {
  clock.set("24h");
  const time = "Monday 2027-01-11 10:00 (Europe/Berlin)";
  const content = packCard({
    line: ["Out ", { strong: time }],
    facts: [{ name: "When", value: [time] }],
    quotes: [],
  })!;
  const html = inChat(message({ authorId: "webhook:w", content }), {
    newest: true,
  });
  expect(html.split(time + " · 09:00 for you")).toHaveLength(3);
  clock.set("auto");
});
