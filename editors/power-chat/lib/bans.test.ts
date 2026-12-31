import { afterEach, describe, expect, it, vi } from "vitest";
import { ChatApi } from "./api.js";
import {
  backAsGuest,
  type BanEffect,
  banLines,
  type ListedBan,
  banNotes,
  closesAll,
  leftOpen,
  refusals,
} from "./bans.js";

const effect = (more: Partial<BanEffect> = {}): BanEffect => ({
  drive: "TAKEN",
  level: "WRITE",
  refused: null,
  driveOpen: false,
  guest: false,
  guestsAllowed: true,
  checksIdentity: true,
  otherChats: 0,
  ...more,
});
const said = (more: Partial<BanEffect> | null) =>
  banLines("Cat", more && effect(more)).join("\n");

describe("what the dialog says a ban does", () => {
  it("says it closes everything, the drive too, and that it can be undone", () => {
    const text = said({});
    expect(text).toMatch(/out at once, in every window and on every device/);
    expect(text).toMatch(
      /no direct messages, no groups and no calls with anyone here, no notifications/,
    );
    expect(text).toMatch(/access to the whole drive goes as well.*can edit/);
    expect(text).toMatch(/gives them everything back/);
    expect(text).not.toMatch(/guest|other ways/);
  });
  it("says what stays open, and why", () => {
    expect(said({ drive: "STAYS_SWITCHBOARD" })).toMatch(
      /run your workspace.*still read/,
    );
    expect(said({ drive: "STAYS_OWNER" })).toMatch(/own this chat's drive/);
    expect(said({ drive: "NONE", level: null, driveOpen: true })).toMatch(
      /Anyone can open this chat's drive, so they can too/,
    );
    expect(said({ drive: "NO_LISTS", checksIdentity: false })).toMatch(
      /come back under another name/,
    );
  });
  it("says that a guest can come back, and offers to prevent it only where that helps", () => {
    const guest = { guest: true, drive: "NONE", level: null } as const;
    expect(said(guest)).toMatch(/with a new browser they can come back/);
    expect(said(guest)).not.toMatch(/[Ss]igning in|every device/);
    expect(said({ driveOpen: true })).toMatch(/come back as one/);
    expect(backAsGuest(effect(guest))).toBe(true);
    expect(backAsGuest(effect({ driveOpen: true }))).toBe(true);
    expect(backAsGuest(effect())).toBe(false);
    expect(backAsGuest(effect({ ...guest, guestsAllowed: false }))).toBe(false);
    // Nobody can be told apart there, so there is no such switch.
    expect(backAsGuest(effect({ ...guest, checksIdentity: false }))).toBe(
      false,
    );
  });
  it("promises nothing about other chats that have them", () => {
    expect(said({ otherChats: 1 })).toMatch(/stay in another chat/);
    expect(said({ otherChats: 2 })).toMatch(/stay in 2 other chats/);
    expect(said({ otherChats: 1 })).not.toMatch(/no direct messages/);
    // The server's rule, see lockout.ts.
    expect(said({ otherChats: 1 })).toMatch(
      /people who have been in it, unless they were together in another chat before/,
    );
  });
  it("says what an older Switchboard doesn't do", () => {
    expect(said(null)).toMatch(/direct messages and their access.*stay/);
  });
});

describe("what the list says about a ban", () => {
  const ban = (more: Partial<ListedBan> = {}): ListedBan => ({
    userId: "0x1",
    userName: "Cat",
    reason: null,
    bannedBy: "0x2",
    bannedAt: "2026-12-22T10:00:00.000Z",
    ...more,
  });
  it("offers to take away access they still have", () => {
    expect(banNotes(ban({ driveAccess: "READ" }))).toEqual([
      { text: "Can still read the chat's drive, past Power Chat.", open: true },
    ]);
  });
  it("says what stays, and what they get back", () => {
    expect(banNotes(ban({ driveStays: "STAYS_SWITCHBOARD" }))).toEqual([
      {
        text: "Runs your workspace, so can still read what is stored in it.",
        open: false,
      },
    ]);
    expect(banNotes(ban({ givesBack: "ADMIN" }))).toEqual([
      {
        text: "Unbanning gives back their access to the drive (can manage).",
        open: false,
      },
    ]);
  });
  it("says that they can open the chat's document by another way, which can't be helped here", () => {
    const [note] = banNotes(ban({ otherWay: true }));
    expect(note).toMatchObject({ open: false, warns: true });
    expect(note.text).toMatch(
      /still open what is stored of this chat.*another drive/,
    );
    expect(banNotes(ban({ otherWay: false }))).toEqual([]);
    expect(banNotes(ban({ otherWay: null }))).toEqual([]);
  });
  it("tells whoever banned them only of what isn't closed", () => {
    expect(leftOpen(ban({ driveAccess: "READ", givesBack: "READ" }))).toEqual(
      banNotes(ban({ driveAccess: "READ" })),
    );
    expect(leftOpen(ban({ otherWay: true }))).toHaveLength(1);
    // Said beforehand, in the dialog.
    expect(leftOpen(ban({ driveStays: "STAYS_OWNER" }))).toEqual([]);
    expect(leftOpen(ban({ givesBack: "READ" }))).toEqual([]);
    expect(leftOpen(undefined)).toEqual([]);
  });
  it("says nothing more on an older Switchboard, and promises less", () => {
    expect(banNotes(ban())).toEqual([]);
    expect(closesAll([ban()])).toBe(false);
    expect(closesAll([ban({ givesBack: null })])).toBe(true);
  });
});

describe("asking the server", () => {
  afterEach(() => vi.unstubAllGlobals());
  const answers = (...list: unknown[]) => {
    const asked: string[] = [];
    vi.stubGlobal("localStorage", undefined);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: { body: string }) => {
        asked.push((JSON.parse(init.body) as { query: string }).query);
        return Response.json(list.shift());
      }),
    );
    return asked;
  };
  const lacks = (field: string) => ({
    errors: [{ message: `Cannot query field "${field}" on type "X".` }],
  });

  it("tells the page when a chat refuses the person looking, whatever was asked", async () => {
    answers({
      errors: [{ message: "Banned.", extensions: { code: "BANNED" } }],
    });
    const told = vi.fn();
    const stop = refusals.subscribe(told);
    const api = new ChatApi("http://told/graphql", "me");
    await expect(api.unread("team")).rejects.toMatchObject({ code: "BANNED" });
    expect(told).toHaveBeenCalledWith("team");
    // Not about one chat, and not about a ban: nothing to close.
    refusals.tell("BANNED", { viewerId: "me" });
    refusals.tell("FORBIDDEN", { serverId: "team" });
    expect(told).toHaveBeenCalledTimes(1);
    stop();
  });
  it("tells it as well when a live line is refused", async () => {
    vi.stubGlobal("localStorage", undefined);
    vi.stubGlobal("window", new EventTarget());
    vi.stubGlobal("document", new EventTarget());
    const said = { errors: [{ extensions: { code: "BANNED" } }] };
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(`event: next\ndata: ${JSON.stringify(said)}\n\n`, {
            headers: { "content-type": "text/event-stream" },
          }),
      ),
    );
    const told = vi.fn();
    const stop = refusals.subscribe(told);
    const leave = new ChatApi("http://line/graphql", "me").events(
      "team",
      () => undefined,
    );
    await vi.waitFor(() => expect(told).toHaveBeenCalledWith("team"));
    leave();
    stop();
  });
  it("lists conversations of an older Switchboard, and asks it once for what is new", async () => {
    const old = { data: { powerChatConversations: [] } };
    const asked = answers(lacks("banned"), old, old);
    const api = new ChatApi("http://older-1/graphql", "me");
    expect(await api.talks()).toEqual([]);
    expect(await api.talks()).toEqual([]);
    expect(asked.map((query) => query.includes(" banned"))).toEqual([
      true,
      false,
      false,
    ]);
  });
  it("lists the bans of an older Switchboard, and doesn't know what one does", async () => {
    const rules = { guests: true, checksIdentity: true, bans: [] };
    answers(
      lacks("driveAccess"),
      { data: { powerChatModeration: rules } },
      lacks("powerChatBanEffect"),
    );
    const api = new ChatApi("http://older-2/graphql", "me");
    expect(await api.moderation("team", "me")).toEqual(rules);
    expect(await api.banEffect("team", "me", "cat")).toBeNull();
  });
  it("names the new argument only where it was chosen", async () => {
    const done = { data: { powerChatBan: true } };
    const asked = answers(done, done);
    const api = new ChatApi("http://sb/graphql", "me");
    await api.ban("team", "me", "cat", "");
    await api.ban("team", "me", "cat", "", true);
    expect(asked.map((query) => query.includes("keepGuestsOut"))).toEqual([
      false,
      true,
    ]);
  });
});
