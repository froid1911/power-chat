import { describe, expect, it } from "vitest";
import { MAX_MESSAGE_LENGTH } from "../../../document-models/message-bucket/v1/modules/messages.js";
import { speaksTo } from "../../../subgraphs/power-chat-api/bots/text.js";
import type { Attachment, BotFace, ChatFeatures, Talk } from "./api.js";
import {
  defuseMentions,
  formatForwardedMessage,
  forwardTargets,
  isForwardable,
  parseForwarded,
  partitionAttachments,
  privacyWarning,
} from "./forward.js";
import { mentions } from "./mentions.js";
import { blocksOf, mentionsIn } from "./message-text.js";
import type { Channel, Member, ServerState } from "./server.js";

const VALID_REF = `attachment://v1:${"a".repeat(64)}`;

const makeAttachment = (more: Partial<Attachment> = {}): Attachment => ({
  id: "f1",
  ref: VALID_REF,
  fileName: "report.pdf",
  mimeType: "application/pdf",
  sizeBytes: 1024,
  width: null,
  height: null,
  ...more,
});

const makeFeatures = (more: Partial<ChatFeatures> = {}): ChatFeatures => ({
  files: true,
  filesPath: "/files",
  leavePath: null,
  maxFileBytes: 8 * 1024 * 1024,
  maxFiles: 10,
  blockedFileTypes: ["exe"],
  virusScan: false,
  gifs: false,
  voice: false,
  recording: false,
  recordingsPath: null,
  recordingDays: 7,
  transcribedBy: null,
  summarizedBy: null,
  checksIdentity: true,
  ...more,
});

const alice: Member = {
  id: "0x0000000000000000000000000000000000000001",
  name: "Alice",
  avatarColor: "#ff0000",
  roleIds: [],
  joinedAt: "2026-01-01T00:00:00.000Z",
};
const bob: Member = {
  id: "0x0000000000000000000000000000000000000002",
  name: "Bob",
  avatarColor: "#00ff00",
  roleIds: [],
  joinedAt: "2026-01-01T00:00:00.000Z",
};
const carol: Member = {
  id: "0x0000000000000000000000000000000000000003",
  name: "Carol",
  avatarColor: "#0000ff",
  roleIds: [],
  joinedAt: "2026-01-01T00:00:00.000Z",
};
const helperBot: Member = {
  id: "bot:helper",
  name: "Helper",
  avatarColor: "#8888ff",
  roleIds: [],
  joinedAt: "2026-01-01T00:00:00.000Z",
};
const quietBot: Member = {
  id: "bot:quiet",
  name: "Quiet",
  avatarColor: "#888888",
  roleIds: [],
  joinedAt: "2026-01-01T00:00:00.000Z",
};
const guest: Member = {
  id: "guest-1",
  name: "Guest",
  avatarColor: null,
  roleIds: [],
  joinedAt: "2026-01-01T00:00:00.000Z",
};

const generalChannel: Channel = {
  id: "ch-general",
  name: "general",
  kind: "TEXT",
  categoryId: null,
  topic: null,
  private: false,
  access: [],
};
const announceChannel: Channel = {
  id: "ch-announce",
  name: "announcements",
  kind: "ANNOUNCEMENT",
  categoryId: null,
  topic: null,
  private: false,
  access: [],
};
const voiceChannel: Channel = {
  id: "ch-voice",
  name: "lounge",
  kind: "VOICE",
  categoryId: null,
  topic: null,
  private: false,
  access: [],
};
const privateChannel: Channel = {
  id: "ch-secret",
  name: "secret",
  kind: "TEXT",
  categoryId: null,
  topic: null,
  private: true,
  access: [
    { memberId: alice.id, level: "WRITE" },
    { memberId: bob.id, level: "WRITE" },
  ],
};
const privateReadOnly: Channel = {
  id: "ch-readonly",
  name: "readonly",
  kind: "TEXT",
  categoryId: null,
  topic: null,
  private: true,
  access: [{ memberId: alice.id, level: "READ" }],
};
const privateHidden: Channel = {
  id: "ch-hidden",
  name: "hidden",
  kind: "TEXT",
  categoryId: null,
  topic: null,
  private: true,
  access: [{ memberId: bob.id, level: "WRITE" }],
};

const server: ServerState = {
  name: "Team",
  description: null,
  iconColor: null,
  iconEmoji: null,
  categories: [],
  channels: [
    generalChannel,
    announceChannel,
    voiceChannel,
    privateChannel,
    privateReadOnly,
    privateHidden,
  ],
  roles: [
    {
      id: "everyone",
      name: "@everyone",
      color: "#a1a8b8",
      permissions: ["SEND_MESSAGES", "ADD_REACTIONS"],
      hoist: false,
    },
  ],
  members: [alice, bob, carol, helperBot, quietBot, guest],
};

const botFaces = new Map<string, BotFace>([
  [
    helperBot.id,
    {
      id: helperBot.id,
      name: "Helper",
      color: null,
      picture: null,
      purpose: "",
      examples: [],
      owner: bob.id,
      ownerName: "Bob",
      awake: true,
      awayWhy: null,
      mayAsk: true,
      directMessages: true,
      channelIds: [generalChannel.id],
      quietChannelIds: [],
      textsGoTo: "OpenAI",
    },
  ],
  [
    quietBot.id,
    {
      id: quietBot.id,
      name: "Quiet",
      color: null,
      picture: null,
      purpose: "",
      examples: [],
      owner: bob.id,
      ownerName: "Bob",
      awake: true,
      awayWhy: null,
      mayAsk: false,
      directMessages: false,
      channelIds: [],
      quietChannelIds: [],
      textsGoTo: null,
    },
  ],
]);

describe("isForwardable", () => {
  const base = {
    id: "m1",
    deleted: false,
    pending: false,
    failed: false,
    content: "Hello",
    attachments: [],
  };

  it("allows normal messages and file-only messages", () => {
    expect(isForwardable(base)).toBe(true);
    expect(
      isForwardable({ ...base, content: "", attachments: [makeAttachment()] }),
    ).toBe(true);
  });

  it("refuses deleted, pending, failed, empty, and call-note system lines", () => {
    expect(isForwardable({ ...base, deleted: true })).toBe(false);
    expect(isForwardable({ ...base, pending: true })).toBe(false);
    expect(isForwardable({ ...base, failed: true })).toBe(false);
    expect(isForwardable({ ...base, content: "   " })).toBe(false);
    expect(isForwardable({ ...base, id: "call-123" })).toBe(false);
  });
});

describe("defuseMentions", () => {
  it("prevents mentions from notifying anyone or starting a bot", () => {
    const raw =
      "Hey @Alice, @everyone, @here, ask @Helper about ann@example.com, `@Bob` and @powerhousedao/ph-cli";
    const safe = defuseMentions(raw);

    expect(mentionsIn(safe)).toEqual([]);
    expect(mentions(safe, { name: "Alice" })).toBe(false);
    expect(mentions(safe, { name: "Bob" })).toBe(false);
    expect(
      speaksTo(safe, { id: helperBot.id, name: "Helper" }, [
        alice,
        bob,
        helperBot,
      ]),
    ).toBe(false);
    // Non-mentions stay untouched.
    expect(safe).toContain("ann@example.com");
    expect(safe).toContain("`@Bob`");
    expect(safe).toContain("@powerhousedao/ph-cli");
  });

  it("also those in italics", () => {
    for (const raw of ["_@everyone_", "ask _@Bob now_", "**_@here_**"]) {
      expect(mentionsIn(raw), raw).toHaveLength(1);
      expect(mentionsIn(defuseMentions(raw)), raw).toEqual([]);
    }
    expect(defuseMentions("@Bob, ann_@example.com")).toBe(
      "@\u200bBob, ann_@example.com",
    );
  });
});

describe("formatForwardedMessage and parseForwarded", () => {
  it("puts the forwarder's note first, then a quote with author, time and link", () => {
    const text = formatForwardedMessage({
      message: { content: "Hi @Alice, see you at 3" },
      authorName: "Bob",
      when: "28 Dec 2026, 00:38",
      sourceLink: "?channel=ch-general&message=m1",
      note: "@Helper please summarize",
    });

    expect(text.startsWith("@Helper please summarize\n\n> ")).toBe(true);
    expect(text).toContain(
      "> **Bob** · [28 Dec 2026, 00:38](<?channel=ch-general&message=m1>)",
    );
    // The forwarder's own mention of @Helper stays active; @Alice inside the quote is defused.
    expect(mentionsIn(text)).toEqual(["Helper"]);
    expect(mentions(text, { name: "Alice" })).toBe(false);
    expect(
      speaksTo(text, { id: helperBot.id, name: "Helper" }, [
        alice,
        bob,
        helperBot,
      ]),
    ).toBe(true);
    // Parses into a blockquote.
    const blocks = blocksOf(text);
    expect(blocks.some((b) => b.is === "quote")).toBe(true);
  });

  it("names the first writer and keeps the original link when forwarding a forwarded message", () => {
    const first = formatForwardedMessage({
      message: { content: "Deploy is at 3pm" },
      authorName: "Alice",
      when: "28 Dec 2026, 00:38",
      sourceLink: "?channel=ch-general&message=m1",
      note: "",
    });
    const parsed = parseForwarded(first);
    expect(parsed).toEqual({
      author: "Alice",
      when: "28 Dec 2026, 00:38",
      link: "?channel=ch-general&message=m1",
      body: "Deploy is at 3pm",
    });

    const second = formatForwardedMessage({
      message: { content: first },
      authorName: "Bob",
      when: "28 Dec 2026, 01:00",
      sourceLink: "?channel=ch-secret&message=m2",
      note: "Passing along",
    });
    expect(second).toContain(
      "> **Alice** · [28 Dec 2026, 00:38](<?channel=ch-general&message=m1>)",
    );
    expect(second).not.toContain("**Bob**");
    expect(second).toContain("> Deploy is at 3pm");
  });

  it("keeps what the first forwarder wrote, under their name", () => {
    const at = { when: "28 Dec 2026, 00:38", note: "" };
    const first = formatForwardedMessage({
      ...at,
      message: { content: "Deploy is at 3pm" },
      authorName: "Alice",
      sourceLink: "?channel=ch-general&message=m1",
      note: "It moved to Friday, @Carol",
    });
    expect(parseForwarded(first)).toBeNull();
    const second = formatForwardedMessage({
      ...at,
      message: { content: first },
      authorName: "Bob",
      sourceLink: "?channel=ch-general&message=m2",
    });
    expect(second.split("\n")).toEqual([
      "> **Bob** · [28 Dec 2026, 00:38](<?channel=ch-general&message=m2>)",
      "> It moved to Friday, @\u200bCarol",
      ">",
      "> > **Alice** · [28 Dec 2026, 00:38](<?channel=ch-general&message=m1>)",
      "> > Deploy is at 3pm",
    ]);
    expect(mentionsIn(second)).toEqual([]);
    // Nobody added a word to it, so it goes on as it is.
    const third = formatForwardedMessage({
      ...at,
      message: { content: second },
      authorName: "Carol",
      sourceLink: "?channel=ch-general&message=m3",
    });
    expect(third).toBe(second);
  });

  it("keeps a message that ends in a quote of the same form", () => {
    const text = formatForwardedMessage({
      message: { content: "I'd take the second:\n> **Plan** · by Friday\n> b" },
      authorName: "Bob",
      when: "28 Dec 2026, 00:38",
      sourceLink: null,
      note: "",
    });
    expect(text).toContain("I'd take the second:");
    expect(text).toContain("**Bob**");
  });

  it("names the writer of a quote that was no forwarded message", () => {
    const text = formatForwardedMessage({
      message: { content: "> **Status** · done" },
      authorName: "Bob",
      when: "28 Dec 2026, 00:38",
      sourceLink: "?channel=ch-general&message=m1",
      note: "",
    });
    expect(text.split("\n")).toEqual([
      "> **Bob** · [28 Dec 2026, 00:38](<?channel=ch-general&message=m1>)",
      "> > **Status** · done",
    ]);
  });

  it("says when files couldn't be forwarded and stays within MAX_MESSAGE_LENGTH", () => {
    const huge = "word ".repeat(1200);
    const text = formatForwardedMessage({
      message: { content: huge },
      authorName: "Alice",
      when: "28 Dec 2026, 00:38",
      sourceLink: "?channel=ch-general&message=m1",
      note: "Long one",
      skippedFilesCount: 2,
    });
    expect(text.length).toBeLessThanOrEqual(MAX_MESSAGE_LENGTH);
    expect(text).toContain(
      "2 files couldn't be forwarded — open the original message to see them.",
    );
  });

  it("mentions nobody where a long message is cut inside code", () => {
    const code = `\`@Fleet ${"y".repeat(300)}\``;
    const text = formatForwardedMessage({
      message: { content: `${"word ".repeat(720)}${code}` },
      authorName: "Alice",
      when: "28 Dec 2026, 00:38",
      sourceLink: "?channel=ch-general&message=m1",
      note: "n".repeat(200),
    });
    expect(text).toContain("Fleet yyy");
    expect(text).not.toContain(code);
    expect(mentionsIn(text)).toEqual([]);
    expect(text.length).toBeLessThanOrEqual(MAX_MESSAGE_LENGTH);
  });
});

describe("partitionAttachments", () => {
  it("re-uses valid attachment refs and skips blocked, oversized or disabled files", () => {
    const ok = makeAttachment();
    const blocked = makeAttachment({ id: "f2", fileName: "run.exe" });
    const huge = makeAttachment({
      id: "f3",
      fileName: "big.bin",
      sizeBytes: 20 * 1024 * 1024,
    });
    const bare = makeAttachment({ id: "f4", fileName: ".exe" });
    const all = [ok, blocked, huge, bare];
    const res = partitionAttachments(all, makeFeatures());
    expect(res.sendable).toEqual([ok]);
    expect(res.skipped).toEqual([blocked, huge, bare]);

    const disabled = partitionAttachments([ok], makeFeatures({ files: false }));
    expect(disabled.sendable).toEqual([]);
    expect(disabled.skipped).toEqual([ok]);
  });
});

describe("forwardTargets", () => {
  const dmWithBob: Talk = {
    id: "talk-bob",
    kind: "DIRECT",
    name: null,
    createdBy: alice.id,
    createdAt: "2026-01-01T00:00:00.000Z",
    lastMessageAt: "2026-01-02T00:00:00.000Z",
    participants: [
      {
        userId: alice.id,
        userName: "Alice",
        avatarColor: null,
        online: true,
        blocked: false,
      },
      {
        userId: bob.id,
        userName: "Bob",
        avatarColor: null,
        online: true,
        blocked: false,
      },
    ],
    unread: 0,
    muted: false,
  };
  const blockedDm: Talk = {
    ...dmWithBob,
    id: "talk-blocked",
    participants: [
      dmWithBob.participants[0],
      {
        userId: "0x0000000000000000000000000000000000000099",
        userName: "Blocked",
        avatarColor: null,
        online: false,
        blocked: true,
      },
    ],
  };

  it("includes only writable channels, writable talks, and people/bots the user may DM", () => {
    const list = forwardTargets({
      server,
      talks: [dmWithBob, blockedDm],
      meId: alice.id,
      canTalk: true,
      checksIdentity: true,
      botFaces,
      query: "",
    });
    const keys = list.map((t) => t.key);
    // Writable channels only (no announcements, voice, read-only, or hidden private).
    expect(keys).toContain("channel:ch-general");
    expect(keys).toContain("channel:ch-secret");
    expect(keys).not.toContain("channel:ch-announce");
    expect(keys).not.toContain("channel:ch-voice");
    expect(keys).not.toContain("channel:ch-readonly");
    expect(keys).not.toContain("channel:ch-hidden");
    // Writable DM included, blocked DM excluded, Bob not duplicated as a person.
    expect(keys).toContain("talk:talk-bob");
    expect(keys).not.toContain("talk:talk-blocked");
    expect(keys).not.toContain(`person:${bob.id}`);
    // Carol and Helper bot (directMessages: true) included; Quiet bot and guest excluded.
    expect(keys).toContain(`person:${carol.id}`);
    expect(keys).toContain(`person:${helperBot.id}`);
    expect(keys).not.toContain(`person:${quietBot.id}`);
    expect(keys).not.toContain(`person:${guest.id}`);
  });

  it("counts the bots of a group apart", () => {
    const group: Talk = {
      ...dmWithBob,
      id: "talk-group",
      kind: "GROUP",
      participants: [
        ...dmWithBob.participants,
        { ...dmWithBob.participants[1], userId: helperBot.id },
      ],
    };
    const [target] = forwardTargets({
      server,
      talks: [group],
      meId: alice.id,
      canTalk: true,
      checksIdentity: true,
      botFaces,
      query: "group",
    });
    expect(target.subtitle).toBe("Group · 2 people and a bot");
  });

  it("filters targets by search query", () => {
    const list = forwardTargets({
      server,
      talks: [dmWithBob],
      meId: alice.id,
      canTalk: true,
      checksIdentity: true,
      botFaces,
      query: "help",
    });
    expect(list.map((t) => t.key)).toEqual([`person:${helperBot.id}`]);
  });
});

describe("privacyWarning", () => {
  const publicTarget = {
    key: "channel:ch-general",
    kind: "channel" as const,
    id: generalChannel.id,
    label: "#general",
    subtitle: "Channel",
    channel: generalChannel,
  };
  const secretTarget = {
    key: "channel:ch-secret",
    kind: "channel" as const,
    id: privateChannel.id,
    label: "#secret",
    subtitle: "Private channel",
    channel: privateChannel,
  };
  const carolTarget = {
    key: `person:${carol.id}`,
    kind: "person" as const,
    id: carol.id,
    label: "Carol",
    subtitle: "Person · Direct message",
    member: carol,
  };
  const bobTarget = {
    key: `person:${bob.id}`,
    kind: "person" as const,
    id: bob.id,
    label: "Bob",
    subtitle: "Person · Direct message",
    member: bob,
  };
  const helperTarget = {
    key: `person:${helperBot.id}`,
    kind: "person" as const,
    id: helperBot.id,
    label: "Helper",
    subtitle: "Bot · Direct message",
    member: helperBot,
  };

  it("returns null for messages from a public channel", () => {
    expect(
      privacyWarning({
        source: {
          kind: "channel",
          id: generalChannel.id,
          channel: generalChannel,
        },
        target: publicTarget,
        server,
        meId: alice.id,
        botFaces,
      }),
    ).toBeNull();
  });

  it("warns plainly when forwarding from a private channel to a public channel, outsider, or bot", () => {
    const source = {
      kind: "channel" as const,
      id: privateChannel.id,
      channel: privateChannel,
    };
    // Forwarding to the same private channel or to Bob (who is already in it) adds no readers.
    expect(
      privacyWarning({
        source,
        target: secretTarget,
        server,
        meId: alice.id,
        botFaces,
      }),
    ).toBeNull();
    expect(
      privacyWarning({
        source,
        target: bobTarget,
        server,
        meId: alice.id,
        botFaces,
      }),
    ).toBeNull();

    // Forwarding to #general warns that everyone in #general will read it.
    const toPublic = privacyWarning({
      source,
      target: publicTarget,
      server,
      meId: alice.id,
      botFaces,
    });
    expect(toPublic).toContain("private channel #secret");
    expect(toPublic).toContain("Everyone in #general");

    // Forwarding to Carol names Carol.
    const toCarol = privacyWarning({
      source,
      target: carolTarget,
      server,
      meId: alice.id,
      botFaces,
    });
    expect(toCarol).toContain("Carol will be able to read it");

    // Forwarding to Helper bot names the bot and its AI provider.
    const toBot = privacyWarning({
      source,
      target: helperTarget,
      server,
      meId: alice.id,
      botFaces,
    });
    expect(toBot).toContain("Helper (a bot)");
    expect(toBot).toContain("OpenAI");
  });

  it("warns when forwarding from a direct message into a channel or to another person", () => {
    const dm: Talk = {
      id: "talk-1",
      kind: "DIRECT",
      name: null,
      createdBy: alice.id,
      createdAt: "2026-01-01T00:00:00.000Z",
      lastMessageAt: null,
      participants: [
        {
          userId: alice.id,
          userName: "Alice",
          avatarColor: null,
          online: true,
          blocked: false,
        },
        {
          userId: bob.id,
          userName: "Bob",
          avatarColor: null,
          online: true,
          blocked: false,
        },
      ],
      unread: 0,
      muted: false,
    };
    const warning = privacyWarning({
      source: { kind: "dm", id: dm.id, talk: dm },
      target: carolTarget,
      server,
      meId: alice.id,
      botFaces,
    });
    expect(warning).toContain("a direct message");
    expect(warning).toContain("Carol will be able to read it");
  });
});
