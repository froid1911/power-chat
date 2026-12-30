/**
 * Forwarding a message to a channel, a direct conversation, a person or a bot:
 * choosing valid destinations, warning when a private message reaches new
 * readers, formatting the quoted message without re-triggering mentions, and
 * reusing attachments when the Switchboard accepts them.
 */
import { generateId } from "document-model";
import { webhookCardIn } from "./webhook-card.js";
import { MAX_MESSAGE_LENGTH } from "../../../document-models/message-bucket/v1/modules/messages.js";
import type {
  Attachment,
  BotFace,
  ChatFeatures,
  ChatMessage,
  Talk,
} from "./api.js";
import { isBot } from "./bot-ids.js";
import { isCallNote } from "./call-note.js";
import { extensionOf } from "./files.js";
import {
  forCopying,
  isWholePage,
  mentionsIn,
  titleOf,
} from "./message-text.js";
import {
  canPostIn,
  channelLevel,
  shortId,
  visibleChannels,
  type Channel,
  type Member,
  type ServerState,
} from "./server.js";
import { crowdOf, otherIn, talkTitle } from "./talks.js";
import { isWebhook } from "./webhooks.js";

/** Takes no room, and an @ in front of it mentions nobody. */
const NOTHING = "\u200b";
/** An @ that could begin a mention, and not the one in ann@example.com. */
const AT = /(?<![\p{L}\p{N}])@(?=[\p{L}\p{N}_.-])/gu;
const ATTACHMENT_REF = /^attachment:\/\/v1:[0-9a-f]{64}$/;
/**
 * Matches the header of a forwarded quote so re-forwarding names the first writer.
 * It always has a link: "**Status** · done" is somebody's own words.
 */
const FORWARD_HEADER =
  /^\*\*(.+?)\*\* · \[([^\]]+)\]\(<(\?(?:channel|dm)=[\w.:~%-]+&message=[\w.:~%-]+)>\)$/;

export type ForwardSource =
  | { kind: "channel"; id: string; channel: Channel }
  | { kind: "dm"; id: string; talk: Talk };

export type ForwardTarget =
  | {
      key: string;
      kind: "channel";
      id: string;
      label: string;
      subtitle: string;
      channel: Channel;
    }
  | {
      key: string;
      kind: "talk";
      id: string;
      label: string;
      subtitle: string;
      talk: Talk;
    }
  | {
      key: string;
      kind: "person";
      id: string;
      label: string;
      subtitle: string;
      member: Member;
    };

export type ForwardedOrigin = {
  author: string;
  when: string;
  link: string;
  body: string;
};

/**
 * Whether a message can be forwarded. Deleted, unsent and system lines (such
 * as call notes) can't.
 */
export function isForwardable(
  message: Pick<
    ChatMessage,
    "id" | "deleted" | "pending" | "failed" | "content" | "attachments"
  >,
): boolean {
  if (message.deleted || message.pending || message.failed) return false;
  if (isCallNote(message.id)) return false;
  return message.content.trim().length > 0 || message.attachments.length > 0;
}

/**
 * Neutralizes every @mention in `text` so forwarding notifies nobody again and
 * starts no bot, while leaving code spans, email addresses and scoped packages
 * untouched.
 */
export function defuseMentions(text: string): string {
  if (!text.includes("@") || mentionsIn(text).length === 0) return text;
  let count = 0;
  const numbered = text.replace(AT, () => `@q${count++}q`);
  const meant = new Set<number>();
  for (const handle of mentionsIn(numbered)) {
    const [, number] = /^q(\d+)q/s.exec(handle) ?? [];
    if (number) meant.add(Number(number));
  }
  count = 0;
  const made = text.replace(AT, () =>
    meant.has(count++) ? `@${NOTHING}` : "@",
  );
  if (mentionsIn(made).length === 0) return made;
  // Fallback if numbering shifted parsing: defuse every candidate @.
  return text.replace(AT, `@${NOTHING}`);
}

const escapeHeaderText = (text: string): string =>
  defuseMentions(
    text
      .replace(/[\r\n\p{C}]+/gu, " ")
      .trim()
      .replace(/[*_~`[\]<>|\\]/g, "\\$&"),
  );

const unescapeHeaderText = (text: string): string =>
  text.replace(/\u200b/g, "").replace(/\\([*_~`[\]<>|\\])/g, "$1");

/**
 * Reads the original writer, time, link and body from an already-forwarded
 * message, so forwarding it again names the first writer without double-quoting.
 * Null when something is written above the quote: that would be lost.
 */
export function parseForwarded(content: string): ForwardedOrigin | null {
  const lines = content.trimEnd().split(/\r?\n/);
  // Walk back over the trailing blockquote, if there is one.
  let end = lines.length - 1;
  while (end >= 0 && lines[end].trim() === "") end--;
  if (end < 0 || !lines[end].startsWith(">")) return null;
  let start = end;
  while (start > 0 && lines[start - 1].startsWith(">")) start--;
  if (lines.slice(0, start).some((line) => line.trim())) return null;
  const unquoted = lines
    .slice(start, end + 1)
    .map((line) => line.replace(/^>[ \t]?/, ""));
  const header = FORWARD_HEADER.exec(unquoted[0] ?? "");
  if (!header) return null;
  const [, rawAuthor, when, link] = header;
  return {
    author: unescapeHeaderText(rawAuthor),
    when: unescapeHeaderText(when),
    link,
    body: unquoted.slice(1).join("\n").trim(),
  };
}

/**
 * Splits a message's files into those that can be re-used as attachment refs
 * on the target message without copying bytes, and those that can't.
 */
export function partitionAttachments(
  attachments: readonly Attachment[],
  features: ChatFeatures | null,
): { sendable: Attachment[]; skipped: Attachment[] } {
  if (attachments.length === 0) return { sendable: [], skipped: [] };
  if (features && !features.files) {
    return { sendable: [], skipped: [...attachments] };
  }
  const limit = features?.maxFileBytes ?? Infinity;
  const blocked = new Set(
    (features?.blockedFileTypes ?? []).map((ext) => ext.toLowerCase()),
  );
  const maxFiles = features?.maxFiles ?? 10;
  const sendable: Attachment[] = [];
  const skipped: Attachment[] = [];
  for (const file of attachments) {
    const ext = extensionOf(file.fileName);
    const ok =
      sendable.length < maxFiles &&
      ATTACHMENT_REF.test(file.ref) &&
      file.sizeBytes <= limit &&
      (!ext || !blocked.has(ext));
    if (ok) sendable.push(file);
    else skipped.push(file);
  }
  return { sendable, skipped };
}

/** Prepares text to live safely inside a Markdown blockquote. */
function quoteSafeBody(content: string): string {
  const raw = isWholePage(content)
    ? titleOf(content) || "Web page"
    : webhookCardIn(content)
      ? content.split("\n", 1)[0]
      : forCopying(content);
  // Prevent fenced code blocks from splitting `partsOf()` outside the quote.
  return defuseMentions(raw.replace(/```/g, "``\u200b`")).trim();
}

function asQuoteLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => (line.length > 0 ? `> ${line}` : ">"));
}

/**
 * Builds the text of a forwarded message: the forwarder's own words first
 * (with their own mentions intact), then the original as a quote naming who
 * wrote it, when, and a chat link to the original.
 */
export function formatForwardedMessage(args: {
  message: Pick<ChatMessage, "content">;
  authorName: string;
  /** Formatted absolute date and time of the original message. */
  when: string;
  /** Relative chat link, e.g. `?channel=c1&message=m1` or `?dm=t1&message=m1`. */
  sourceLink: string | null;
  note: string;
  skippedFilesCount?: number;
}): string {
  const existing = parseForwarded(args.message.content);
  const author = escapeHeaderText(existing ? existing.author : args.authorName);
  const when = escapeHeaderText(existing ? existing.when : args.when);
  const link = existing ? existing.link : args.sourceLink;
  const body = existing
    ? defuseMentions(existing.body.replace(/```/g, "``\u200b`"))
    : quoteSafeBody(args.message.content);

  const headerLine = link
    ? `> **${author}** · [${when}](<${link}>)`
    : `> **${author}** · ${when}`;

  const skipped = args.skippedFilesCount ?? 0;
  const skippedLine =
    skipped > 0
      ? `> *${skipped === 1 ? "1 file couldn't be forwarded — open the original message to see it." : `${skipped} files couldn't be forwarded — open the original message to see them.`}*`
      : null;

  const note = args.note.trim();
  const prefix = note ? `${note}\n\n` : "";
  const suffix = skippedLine ? `\n${skippedLine}` : "";

  if (!body) {
    return `${prefix}${headerLine}${suffix}`.slice(0, MAX_MESSAGE_LENGTH);
  }

  const quotedBody = asQuoteLines(body).join("\n");
  const full = `${prefix}${headerLine}\n${quotedBody}${suffix}`;
  if (full.length <= MAX_MESSAGE_LENGTH) return full;

  // Trim the quoted body so the message stays within MAX_MESSAGE_LENGTH.
  const overhead = prefix.length + headerLine.length + 1 + suffix.length + 1; // +1 for \n and +1 for …
  const room = Math.max(0, MAX_MESSAGE_LENGTH - overhead);
  if (room === 0) {
    return `${prefix}${headerLine}${suffix}`.slice(0, MAX_MESSAGE_LENGTH);
  }
  let taken = room;
  let clipped: string;
  do {
    // Cut inside code, an @ in it would mention somebody after all.
    clipped = defuseMentions(quotedBody.slice(0, taken).replace(/\s+$/, ""));
    taken -= clipped.length - room;
  } while (clipped.length > room);
  return `${prefix}${headerLine}\n${clipped}…${suffix}`;
}

export type IdFor = (channelId: string, content: string) => string;

/**
 * The ids of what one dialog sends. The server may have stored a message
 * though its answer got lost: under the same id it isn't posted twice. Other
 * words need another id, or the server would keep the first ones.
 */
export function idsForTries(): IdFor {
  const ids = new Map<string, string>();
  return (channelId, content) => {
    const key = `${channelId}\n${content}`;
    const id = ids.get(key) ?? generateId();
    ids.set(key, id);
    return id;
  };
}

/** Whether a talk can receive a message from `meId`. */
function isWritableTalk(
  talk: Talk,
  meId: string,
  botFaces: ReadonlyMap<string, BotFace>,
): boolean {
  if (talk.participants.length < 2) return false;
  const other = otherIn(talk, meId);
  if (other?.banned || other?.blocked) return false;
  if (other && isBot(other.userId)) {
    const face = botFaces.get(other.userId);
    if (face && !face.directMessages) return false;
  }
  return true;
}

/**
 * Lists every channel, direct message, person and bot the user may forward to,
 * filtered by `query`.
 */
export function forwardTargets(args: {
  server: ServerState;
  talks: readonly Talk[];
  meId: string;
  canTalk: boolean;
  checksIdentity: boolean;
  botFaces: ReadonlyMap<string, BotFace>;
  query: string;
}): ForwardTarget[] {
  const { server, talks, meId, canTalk, checksIdentity, botFaces } = args;
  const q = args.query.trim().toLowerCase();
  const targets: ForwardTarget[] = [];

  for (const channel of visibleChannels(server, meId, false)) {
    if (!canPostIn(server, meId, channel)) continue;
    targets.push({
      key: `channel:${channel.id}`,
      kind: "channel",
      id: channel.id,
      label: `#${channel.name}`,
      subtitle: channel.private ? "Private channel" : "Channel",
      channel,
    });
  }

  const directWithIds = new Set<string>();
  if (canTalk) {
    for (const talk of talks) {
      const other = otherIn(talk, meId);
      if (other) directWithIds.add(other.userId);
      if (!isWritableTalk(talk, meId, botFaces)) continue;
      const title = talkTitle(talk, meId);
      targets.push({
        key: `talk:${talk.id}`,
        kind: "talk",
        id: talk.id,
        label: title,
        subtitle:
          talk.kind === "GROUP"
            ? `Group · ${crowdOf(talk)}`
            : other && isBot(other.userId)
              ? "Direct message · Bot"
              : "Direct message",
        talk,
      });
    }

    for (const member of server.members) {
      if (member.id === meId || directWithIds.has(member.id)) continue;
      if (isWebhook(member.id)) continue;
      if (isBot(member.id)) {
        if (!botFaces.get(member.id)?.directMessages) continue;
        targets.push({
          key: `person:${member.id}`,
          kind: "person",
          id: member.id,
          label: member.name,
          subtitle: "Bot · Direct message",
          member,
        });
        continue;
      }
      if (checksIdentity && shortId(member.id) === "guest") continue;
      targets.push({
        key: `person:${member.id}`,
        kind: "person",
        id: member.id,
        label: member.name,
        subtitle: "Person · Direct message",
        member,
      });
    }
  }

  if (!q) return targets;
  return targets.filter(
    (target) =>
      target.label.toLowerCase().includes(q) ||
      target.subtitle.toLowerCase().includes(q),
  );
}

/** "Alice", "Alice and Bob", "Alice, Bob and 2 others". */
function nameList(names: readonly string[]): string {
  if (names.length === 0) return "";
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  if (names.length === 3) return `${names[0]}, ${names[1]} and ${names[2]}`;
  return `${names[0]}, ${names[1]} and ${names.length - 2} others`;
}

/**
 * Plain-language warning when forwarding from a private channel or a direct
 * conversation into a place where others can read it. Null when the source is
 * public or no new readers are added.
 */
export function privacyWarning(args: {
  source: ForwardSource;
  target: ForwardTarget;
  server: ServerState;
  meId: string;
  botFaces: ReadonlyMap<string, BotFace>;
}): string | null {
  const { source, target, server, meId, botFaces } = args;
  if (source.kind === "channel" && !source.channel.private) return null;

  const sourceLabel =
    source.kind === "channel"
      ? `the private channel #${source.channel.name}`
      : source.talk.kind === "GROUP"
        ? "a private group"
        : "a direct message";

  const sourceReaders = new Set<string>(
    source.kind === "channel"
      ? server.members
          .filter((m) => channelLevel(server, m.id, source.channel) !== "NONE")
          .map((m) => m.id)
      : source.talk.participants.map((p) => p.userId),
  );

  if (target.kind === "channel") {
    if (!target.channel.private) {
      const n = server.members.length;
      const people = n === 1 ? "1 member" : `${n} members`;
      return `This message is from ${sourceLabel}. Everyone in #${target.channel.name} (${people}) will be able to read it.`;
    }
    const outsiders = server.members.filter(
      (m) =>
        !sourceReaders.has(m.id) &&
        channelLevel(server, m.id, target.channel) !== "NONE",
    );
    if (outsiders.length === 0) return null;
    return `This message is from ${sourceLabel}. In #${target.channel.name}, ${nameList(outsiders.map((m) => m.name))} will be able to read it.`;
  }

  if (target.kind === "talk") {
    if (target.talk.kind === "DIRECT") {
      const other = otherIn(target.talk, meId);
      if (!other || sourceReaders.has(other.userId)) return null;
      if (isBot(other.userId)) {
        const goesTo = botFaces.get(other.userId)?.textsGoTo;
        return `This message is from ${sourceLabel}. ${other.userName} (a bot) will be able to read it, and its text will go to ${goesTo ?? "its AI provider"}.`;
      }
      return `This message is from ${sourceLabel}. ${other.userName} will be able to read it.`;
    }
    const outsiders = target.talk.participants.filter(
      (p) => !sourceReaders.has(p.userId),
    );
    if (outsiders.length === 0) return null;
    return `This message is from ${sourceLabel}. In ${talkTitle(target.talk, meId)}, ${nameList(outsiders.map((p) => p.userName))} will be able to read it.`;
  }

  // target.kind === "person"
  if (sourceReaders.has(target.member.id)) return null;
  if (isBot(target.member.id)) {
    const goesTo = botFaces.get(target.member.id)?.textsGoTo;
    return `This message is from ${sourceLabel}. ${target.member.name} (a bot) will be able to read it, and its text will go to ${goesTo ?? "its AI provider"}.`;
  }
  return `This message is from ${sourceLabel}. ${target.member.name} will be able to read it.`;
}
