/** How changes in other apps look, drawn without a browser. */
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Bot, BotApp, BotChange } from "../lib/api.js";
import { NEW_BOT } from "../lib/bots.js";
import { SourceDoor } from "../lib/open-source.js";
import type { BotPageProps } from "./bot-parts.js";

vi.mock("react", async (real) => ({
  ...(await real<object>()),
  useSyncExternalStore: (_watch: unknown, now: () => unknown) => now(),
}));
vi.mock("@powerhousedao/reactor-browser", async (real) => ({
  ...(await real<object>()),
  useRenown: () => renown,
  useRenownUrl: () => undefined,
  useDrives: () => [{ header: { id: "vault1" } }],
  useLinkProps: ({ driveSlug, nodeSlug }: Record<string, string>) => ({
    href: `/d/${driveSlug}/${nodeSlug}`,
  }),
}));
vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });

let known: BotChange | null | undefined | false;
let renown: object | null = null;
const api = { botChangeToSign: vi.fn(), decideBotChange: vi.fn() };
const changes = { take: vi.fn(), look: vi.fn() };
vi.mock("../lib/chat.js", async (real) => ({
  ...(await real<object>()),
  useChat: () => ({ api, changes, me: { id: "0xme" } }),
  useChatEvents: () => undefined,
  useBotChange: () => known,
}));

const clicks = new Map<string, () => void>();
vi.mock("./ui.js", async (real) => {
  const ui = await real<typeof import("./ui.js")>();
  const watch =
    (Button: typeof ui.PrimaryButton) =>
    (props: ButtonHTMLAttributes<HTMLButtonElement>) => {
      if (typeof props.children === "string")
        clicks.set(props.children, props.onClick as () => void);
      return <Button {...props} />;
    };
  return {
    ...ui,
    PrimaryButton: watch(ui.PrimaryButton),
    GhostButton: watch(ui.GhostButton),
  };
});

vi.mock("../lib/bot-jobs.js", async (real) => ({
  ...(await real<object>()),
  zoneHere: () => "Europe/Lisbon",
}));
const { clock } = await import("../lib/clock.js");
const { renderMessage } = await import("../lib/format.js");
const { Folded } = await import("./BotMessage.js");
const { JobCards } = await import("../lib/job-cards.js");
const { AppList } = await import("./BotApps.js");
const { BotAppChanges } = await import("./BotAppChanges.js");

const nothing = () => undefined;
const door = { open: nothing, driveUrl: (id: string) => id };
const draw = (what: ReactNode) =>
  renderToStaticMarkup(<SourceDoor value={door}>{what}</SourceDoor>)
    .replaceAll("&#x27;", "'")
    .replaceAll("&quot;", '"');

const change = (more: Partial<BotChange> = {}): BotChange => ({
  id: "c1",
  botId: "bot:1",
  serverId: "s1",
  channelId: "general",
  messageId: "m1",
  askerId: "0x1",
  askerName: "Tom",
  driveId: "vault1",
  appName: "Team vault",
  label: "Add a source",
  title: "Add the source “Three talks”",
  lines: [
    { label: "Kind", before: null, after: "Transcript" },
    { label: "Stage", before: "Pilot", after: "Review" },
  ],
  careful: false,
  state: "PROPOSED",
  at: "2026-12-26T10:00:00.000Z",
  endsAt: "2099-01-02T10:00:00.000Z",
  mayDecide: true,
  whyNot: null,
  decidedBy: null,
  decidedByName: null,
  decidedAt: null,
  result: null,
  documents: [],
  ...more,
});
const decided = {
  ...{ decidedBy: "0x2", decidedByName: "Ann" },
  decidedAt: "2026-12-26T10:00:00.000Z",
};

describe("the card", () => {
  const content = "I can do that.\n\n[Add the source](<?change=c1>)";
  const card = (now: typeof known, by: string | null = "bot:1") => {
    known = now;
    return draw(<JobCards value={by}>{renderMessage(content)}</JobCards>);
  };

  it("shows a proposed change on both clocks", () => {
    clock.set("24h");
    const after = "Monday 2027-01-11 10:00 (Europe/Berlin)";
    expect(
      card(change({ lines: [{ label: "Post", before: null, after }] })),
    ).toContain(after + " · 09:00 for you");
    clock.set("auto");
  });
  it("folds only finished details and keeps the outcome and links", () => {
    const folded = (state: BotChange["state"]) => {
      known = change({
        state,
        result: "Result here",
        documents: [
          {
            id: "?meet=room-1",
            title: "Join the call",
            driveId: "vault1",
            kind: "",
          },
          {
            id: "n1",
            title: "Open the meeting",
            driveId: "vault1",
            kind: "bai/source",
          },
        ],
      });
      return draw(
        <Folded value="preview">
          <JobCards value="bot:1">
            {renderMessage(content, undefined, undefined, true)}
          </JobCards>
        </Folded>,
      );
    };
    for (const state of ["PROPOSED", "RUNNING", "FAILED", "UNKNOWN"] as const) {
      const html = folded(state);
      expect(html).toContain('data-fold-limit="92" inert');
      expect(html).not.toContain('data-fold-limit="0"');
      expect(html).toContain("Transcript");
      if (state === "PROPOSED") {
        expect(html).toContain(">Do it<");
        expect(html).toContain(">Not now<");
      } else expect(html).toContain("Result here");
    }
    for (const state of ["DONE", "DECLINED", "EXPIRED"] as const) {
      const html = folded(state);
      expect(html).toMatch(/data-fold-limit="0" inert[^>]*>.*Transcript/);
      expect(html).toContain('data-fold-limit="40"');
      expect(html).toContain("Team vault · Add a source");
      expect(html).toContain("Add the source “Three talks”");
      if (state === "DONE") {
        expect(html).toContain("Result here");
        expect(html).toContain("Join the call");
        expect(html).toContain("Open the meeting");
      }
    }
  });

  it("shows where, what, before and after, and who asked", () => {
    const html = card(change());
    for (const words of [
      ...["Team vault · Add a source", "Add the source “Three talks”"],
      ...["Kind", "Transcript", "Before", "Pilot", "After", "Review"],
      ...["Tom asked for this.", "Open until", ">Do it<", ">Not now<"],
    ])
      expect(html).toContain(words);
    expect(html).not.toContain("can't be undone");
    expect(card(change({ askerId: "0xme" }))).toContain("You asked for this.");
  });

  it("says plainly what can't be undone", () => {
    expect(card(change({ careful: true }))).toContain(
      "Look closely: this can't simply be undone.",
    );
    // Afterwards there is nothing left to look at before saying yes.
    expect(
      card(change({ ...decided, careful: true, state: "DONE" })),
    ).not.toContain("Look closely");
  });

  it("explains signing without the extra warning and folds long comparisons", () => {
    const words = "Your browser signs this in your name.";
    const start = "a".repeat(19_990);
    const lines = [
      { label: "Body", before: start + "old", after: start + "new" },
    ];
    const html = card(change({ needsSignature: true, lines }));
    expect(html).toContain(words);
    expect(html.indexOf(words)).toBeLessThan(html.indexOf(">Do it<"));
    expect(html).toContain(">Not now<");
    expect(html).not.toMatch(/Look closely|border-l-2/);
    expect(html).toContain("Show all: Body, before");
    expect(html).toContain("Show all: Body, after");
    expect(html).toMatch(/old.*new/);
    expect(html).not.toContain(start);
    expect(card(change())).not.toContain(words);
    expect(card(change({ needsSignature: true, state: "DONE" }))).not.toContain(
      words,
    );
  });

  it("tells the others who can decide", () => {
    const whyNot = "Only Ann may write in Team vault.";
    const html = card(change({ mayDecide: false, whyNot }));
    expect(html).toContain(whyNot);
    expect(html).not.toContain("Do it");
    expect(card(change({ mayDecide: false }))).toContain(
      "Somebody who may change Team vault can decide.",
    );
  });

  it("only asks for and signs actions on the final yes", async () => {
    const sign = vi.fn(async () => new Uint8Array(64));
    renown = {
      user: { address: "0xme", networkId: "eip155", chainId: 1 },
      signer: { sign },
      did: "did:key:here",
    };
    const action = {
      id: "a",
      type: "EDIT_BRIEF",
      scope: "global",
      timestampUtcMs: "123",
      input: { brief: "Review", by: { id: "0xme" }, at: "123" },
    };
    api.botChangeToSign.mockResolvedValue([
      { documentId: "note", actions: [action] },
    ]);
    try {
      card(change({ needsSignature: true, careful: true }));
      clicks.get("Do it")!();
      card(change({ needsSignature: true }));
      clicks.get("Not now")!();
      expect(api.decideBotChange).toHaveBeenCalledWith("c1", false, undefined);
      expect(api.botChangeToSign).not.toHaveBeenCalled();
      expect(sign).not.toHaveBeenCalled();
      clicks.get("Do it")!();
      await vi.waitFor(() =>
        expect(api.decideBotChange).toHaveBeenCalledTimes(2),
      );
      expect(api.botChangeToSign).toHaveBeenCalledExactlyOnceWith("c1");
      expect(sign).toHaveBeenCalledOnce();
      expect(api.decideBotChange.mock.calls[1]).toMatchObject([
        "c1",
        true,
        [
          {
            documentId: "note",
            actions: [
              { ...action, context: { signer: { user: { address: "0xme" } } } },
            ],
          },
        ],
      ]);
    } finally {
      renown = null;
    }
  });

  it("has no buttons once it is under way or over", () => {
    const after = (more: Partial<BotChange>) => {
      const html = card(change({ ...decided, ...more }));
      expect(html).not.toContain(">Do it<");
      expect(html).not.toContain(">Not now<");
      return html;
    };
    expect(after({ state: "RUNNING" })).toContain("It is being done…");
    // The app goes on by itself, and says how far it is.
    expect(
      after({ state: "RUNNING", result: "AI is reading the call." }),
    ).toContain("AI is reading the call.");
    const documents = [
      { id: "n1", title: "Three talks", driveId: "vault1", kind: "bai/source" },
    ];
    const done = after({ state: "DONE", result: "It is there.", documents });
    expect(done).toContain("It is there.");
    expect(done).toMatch(/<a href="\/d\/vault1\/n1"[^>]*>.*Three talks/);
    expect(done).toContain("Allowed by Ann");
    expect(after({ state: "DONE", decidedBy: "0xme" })).toContain(
      "Allowed by you",
    );
    const no = after({ state: "DECLINED" });
    expect(no).toContain("Nothing was changed.");
    expect(no).toContain("Declined by Ann");
    const why = "The note was changed meanwhile, so nothing happened.";
    const failed = after({ state: "FAILED", result: why });
    expect(failed).toContain(why);
    expect(failed).not.toContain(">!</span>");
    // Done, but the app couldn't go on: a sign of its own.
    expect(after({ state: "FAILED", result: why, documents })).toContain(
      ">!</span>",
    );
    expect(after({ state: "UNKNOWN" })).toContain("nobody knows whether");
    expect(after({ state: "EXPIRED" })).toContain("Nobody decided in time");
    // Its time is over, and the server hasn't said so yet.
    expect(after({ endsAt: "2026-01-01T10:00:00.000Z" })).toContain(
      "Nobody decided in time",
    );
  });

  it("leads into a call that came of it, before the documents", () => {
    const documents = [
      {
        id: "?meet=room-1",
        title: "Join the call",
        driveId: "vault1",
        kind: "",
      },
      { id: "n1", title: "Three talks", driveId: "vault1", kind: "bai/source" },
    ];
    const html = card(change({ ...decided, state: "DONE", documents }));
    expect(html).toMatch(
      /<a href="\/d\/vault1[^"]*\?meet=room-1"[^>]*>Join the call<\/a>/,
    );
    expect(html).toMatch(/<a href="\/d\/vault1\/n1"[^>]*>.*Three talks/);
  });

  it("shows six of many, and says how many more there are", () => {
    const lines = Array.from({ length: 10 }, (_, i) => ({
      ...{ label: `Field ${i}`, before: null, after: "x" },
    }));
    const html = card(change({ lines }));
    expect(html).toContain("Field 5");
    expect(html).not.toContain("Field 6");
    expect(html).toContain("Show 4 more");
    // A few more aren't worth a click.
    const few = card(change({ lines: lines.slice(1) }));
    expect(few).toContain("Field 9");
    expect(few).not.toContain("more</button>");
  });

  it("waits, is gone, or is only words", () => {
    expect(card(undefined)).toContain('aria-label="Loading"');
    expect(card(null)).toContain("can't be shown any more");
    for (const html of [card(false), card(change(), null)]) {
      expect(html).toContain("<p>Add the source</p>");
      expect(html).not.toContain("<section");
    }
  });
});

const [CONNECT, STRANGER] = ["Connect an app", "ada"];
describe("what a bot may change", () => {
  const offered = { name: "add", label: "Add a source", about: "Puts it in." };
  const vault: BotApp = {
    ...{ driveId: "v", name: "Team vault", appName: "Knowledge vault" },
    ...{ kind: "VAULT", open: true, topics: null, types: [], known: true },
    ...{ closedIn: [], addedAt: "", addedByName: "Tom" },
    changes: [
      { ...offered, careful: false, mode: "OFF" },
      { ...offered, name: "del", label: "Delete", careful: true, mode: "OFF" },
    ],
  };
  const bot = {
    ...NEW_BOT,
    ...{ id: "1", memberId: "bot:1", name: "Ada" },
    ...{ owner: "tom", ownerName: "Tom" },
  } as unknown as Bot;
  const list = (app: BotApp, viewer = "tom") =>
    draw(
      <AppList
        {...({ bot, busy: false, me: { id: viewer } } as BotPageProps)}
        apps={[app]}
        failed={false}
        rows={new Set([app.driveId])}
        last={null}
        onToggle={nothing}
        onOpen={nothing}
        onRemove={nothing}
        onAgain={nothing}
        onChannels={nothing}
      />,
    );

  it("is nothing at first, in each app that offers something", () => {
    const html = list(vault);
    expect(html).toMatch(/What it may change<\/p><p[^>]*>Nothing</);
    expect(html).toContain("changes nothing in them.");
    // An app without changes, and an older server.
    for (const changes of [[], undefined])
      expect(list({ ...vault, changes })).not.toContain("What it may change");
    const [add, del] = vault.changes!;
    const some = list({ ...vault, changes: [{ ...add, mode: "ASK" }, del] });
    expect(some).toContain("Ask first: Add a source");
    expect(some).toContain("only what you let it");
  });

  it("is chosen for each kind, and never at once what can't be undone", () => {
    const html = draw(
      <BotAppChanges
        app={vault}
        bot={bot}
        isMine
        busy={false}
        onSave={nothing}
        onCancel={nothing}
      />,
    );
    expect(html).toContain("Ada acts with the rights of Tom");
    expect(html).toContain("nobody gets more through it than they have");
    const [, add, del] = html.split("<fieldset");
    expect(add.match(/type="radio"/g)).toHaveLength(3);
    expect(add).toMatch(/checked=""\/>Off</);
    expect(add).toContain("Right away");
    expect(del.match(/type="radio"/g)).toHaveLength(2);
    expect(del).toContain("Never right away: it can't be undone, or");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Save</);
  });

  it("lets only whoever runs the bot connect an app", () => {
    expect(list(vault)).toContain(CONNECT);
    const html = list(vault, STRANGER);
    expect(html).not.toContain(CONNECT);
    expect(html).toContain("only they can let it do more there");
    expect(html).toContain("Disconnect");
  });

  it("is given only by whoever runs the bot", () => {
    const [add, del] = vault.changes!;
    const changes = [{ ...add, mode: "ASK" as const }, del];
    const html = draw(
      <BotAppChanges
        app={{ ...vault, changes }}
        bot={bot}
        isMine={false}
        busy={false}
        onSave={nothing}
        onCancel={nothing}
      />,
    );
    expect(html).toContain("only Tom can let it do more here");
    const [, first, second] = html.split("<fieldset");
    // Off and Ask first are open for the one, and only Off for the other.
    expect(first.match(/<input[^>]*disabled=""/g)).toHaveLength(1);
    expect(second.match(/<input[^>]*disabled=""/g)).toHaveLength(1);
    expect(second.match(/type="radio"/g)).toHaveLength(2);
  });
});

it("draws times as words with a keyboard and screen reader explanation, including in tables", () => {
  const link =
    "[10:00 (Berlin)](<?time=2027-01-11T09:00Z&zone=Europe%2FBerlin&show=time>)";
  const message = () =>
    draw(renderMessage(`Out ${link}\n\n|When|\n|---|\n|${link}|`));
  clock.set("24h");
  const html = message();
  expect(html).toContain('title="10:00 in Berlin"');
  expect(html).toContain('aria-label="09:00, 10:00 in Berlin"');
  expect(html).toMatch(/tabindex="0"/i);
  expect(html).not.toContain("href=");
  expect(html.match(/09:00<\/time>/g)).toHaveLength(2);
  expect(html.match(/Times are on your clock/g)).toHaveLength(1);
  clock.set("12h");
  expect(message()).toMatch(/9:00\sAM<\/time>/);
  clock.set("auto");
  const typed = "Monday 2027-01-11 10:00 (Europe/Berlin) {{2027-01-11T09:00Z}}";
  expect(draw(renderMessage(typed))).toBe(`<span>${typed}</span>`);
});
