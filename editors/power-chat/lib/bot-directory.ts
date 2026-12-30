/**
 * Which bots are here, as the person looking may know it. For people there is
 * one kind of thing, the bot, whoever does its thinking: an AI, or somebody's
 * own service. The server has two stores for them, and nobody but this file
 * and the settings has to know that.
 */
import type { BotFace, ChatApi } from "./api.js";
import { isBot } from "./bot-ids.js";
import { mentionHandle } from "./mentions.js";
import type {
  OutgoingHere,
  OutgoingWebhook,
  OutgoingWho,
} from "./services-api.js";
import { authorIdOf, hasArrived, isWebhook } from "./webhooks.js";

/** What everybody may know of a bot, whoever answers for it. */
type AnyBot = {
  /** As messages name their author. */
  id: string;
  name: string;
  color: string | null;
  /** A data URL. */
  picture: string | null;
  /** What calls it, without the @; null where that isn't known. */
  handle: string | null;
  /** What it is for, in a line; empty where nobody has said. */
  purpose: string;
  /** The member who runs it, and what they are called; null where not told. */
  owner: string | null;
  ownerName: string | null;
  /** Whether it answers now, and if not, why. */
  awake: boolean;
  awayWhy: string | null;
  /** Whether the person looking may ask it, in its channels. */
  mayAsk: boolean;
  /** Where it listens: only those that the person looking can see. */
  channelIds: string[];
  /**
   * Who gets to read what is written to it: "Anthropic, through OpenRouter",
   * or the host of a service. Null where the person looking isn't told.
   */
  textsGoTo: string | null;
};
export type AiBot = BotFace & { kind: "AI"; handle: string };
export type ServiceBot = AnyBot & {
  kind: "SERVICE";
  /** Whom it takes messages of; null where that isn't known. */
  who: OutgoingWho | null;
  /** Its owner's program fetches its messages; undefined from an older server. */
  isPulled?: boolean;
  /** Where it was told to be quiet. */
  quietChannelIds?: string[];
  /** Those that became private: closed until its owner allows them. */
  turnedPrivateIds?: string[];
  /** Where it gets all that people write, and not only what is meant for it. */
  readsAlongIn?: string[];
  /** Where what others send to its own address appears as its message. */
  arrivesIn?: string[];
  /** Those of them from which that also goes to its service. */
  passesOnIn?: string[];
  /** The chat doesn't list it for the person looking: only its messages do. */
  isUnlisted?: true;
  /** As above, and which services listen couldn't be read yet: this one may. */
  isUnread?: true;
};
export type KnownBot = AiBot | ServiceBot;

/** What the asking came to. */
export type Directory = {
  bots: KnownBot[];
  /** The kinds that couldn't be read, or not all of them: ask again. */
  unread: ReadonlyArray<KnownBot["kind"]>;
};

/** What the asking needs to know of whoever looks. */
export type Seeing = {
  /** The channels they can see. */
  channelIds: readonly string[];
  isAdmin: boolean;
  /** Which kinds of bots this Switchboard has. */
  hasAi: boolean;
  hasServices: boolean;
};

// ── asking ────────────────────────────────────────────────────────────────

/**
 * All bots of a chat. Where one of the two kinds can't be read, what was known
 * of it stays, and the answer says so; it fails when neither can.
 */
export async function askDirectory(
  api: ChatApi,
  serverId: string,
  seeing: Seeing,
  before: readonly KnownBot[] = [],
): Promise<Directory> {
  if (!seeing.hasAi && !seeing.hasServices) return { bots: [], unread: [] };
  const told = await api.services.directory(serverId);
  if (!told) return putTogether(api, serverId, seeing, before);
  const of = (kind: KnownBot["kind"]) =>
    (told.unread.includes(kind) ? before : told.bots).filter(
      (bot) => bot.kind === kind,
    );
  return { bots: [...of("AI"), ...of("SERVICE")], unread: told.unread };
}

/** The same from the calls of an older server, which can't tell it at once. */
async function putTogether(
  api: ChatApi,
  serverId: string,
  seeing: Seeing,
  before: readonly KnownBot[],
): Promise<Directory> {
  const [ai, services] = await Promise.allSettled([
    seeing.hasAi ? aiBots(api, serverId) : [],
    seeing.hasServices ? serviceBots(api, serverId, seeing) : NO_SERVICES,
  ]);
  if (ai.status === "rejected" && services.status === "rejected")
    throw ai.reason;
  const kept = (kind: KnownBot["kind"]) =>
    before.filter((bot) => bot.kind === kind);
  const hasRead = services.status === "fulfilled";
  return {
    bots: [
      ...(ai.status === "fulfilled" ? ai.value : kept("AI")),
      ...(hasRead ? services.value.bots : kept("SERVICE")),
    ],
    unread: [
      ...(ai.status === "fulfilled" ? [] : ["AI" as const]),
      ...(hasRead && services.value.isWhole ? [] : ["SERVICE" as const]),
    ],
  };
}

async function aiBots(api: ChatApi, serverId: string): Promise<AiBot[]> {
  const faces = await api.botFaces(serverId);
  return faces.map((face) => ({
    ...face,
    kind: "AI",
    handle: mentionHandle(face.name),
  }));
}

type Services = {
  bots: ServiceBot[];
  /** Whether those that are asleep are in it, for whoever is told of them. */
  isWhole: boolean;
};
const NO_SERVICES: Services = { bots: [], isWhole: true };

async function serviceBots(
  api: ChatApi,
  serverId: string,
  { channelIds, isAdmin }: Seeing,
): Promise<Services> {
  // Most chats have none, and are spared the question for each channel.
  const faces = await api.webhookFaces(serverId);
  if (faces.length === 0) return NO_SERVICES;
  const [here, all] = await Promise.all([
    api.services.hereIn(serverId, channelIds),
    // Members aren't told of one that is asleep; administrators are.
    isAdmin
      ? api.services
          .settings(serverId, api.viewerId ?? "")
          .then((settings) => settings?.webhooks ?? [])
          .catch(() => null)
      : [],
  ]);
  const found = listening(here);
  for (const service of all ?? []) {
    const id = authorIdOf(service.id);
    found.set(id, inSettings(service, found.get(id)));
  }
  return { bots: [...found.values()], isWhole: all !== null };
}

/** What members see of those that listen, put together over the channels. */
function listening(
  here: ReadonlyMap<string, readonly OutgoingHere[]>,
): Map<string, ServiceBot> {
  const found = new Map<string, ServiceBot>();
  for (const [channelId, services] of here) {
    for (const service of services) {
      const id = authorIdOf(service.id);
      const known = found.get(id);
      if (known) {
        known.channelIds.push(channelId);
        known.mayAsk ||= service.mayUse;
        continue;
      }
      found.set(id, {
        kind: "SERVICE",
        id,
        name: service.name,
        color: service.color,
        picture: service.picture,
        handle: service.word,
        purpose: service.purpose ?? "",
        owner: null,
        ownerName: service.ownerName,
        // The server lists only those that listen now.
        awake: true,
        awayWhy: null,
        mayAsk: service.mayUse,
        channelIds: [channelId],
        textsGoTo: service.host,
        who: service.who,
      });
    }
  }
  return found;
}

const ASLEEP: Record<OutgoingWebhook["standing"], string | null> = {
  ON: null,
  PAUSED: "It is paused.",
  MAKER_GONE:
    "Whoever runs it is no longer an administrator, or can't open this chat any more.",
  CHANNEL_GONE: "It has no channel any more.",
};

const inSettings = (
  service: OutgoingWebhook,
  seen: ServiceBot | undefined,
): ServiceBot => ({
  kind: "SERVICE",
  id: authorIdOf(service.id),
  name: service.name,
  color: service.color,
  picture: service.picture,
  handle: service.word,
  purpose: service.purpose ?? "",
  owner: service.madeBy,
  ownerName: service.madeByName,
  awake: service.standing === "ON",
  // A newer server may have a reason that isn't known here.
  awayWhy: ASLEEP[service.standing] ?? null,
  mayAsk: seen?.mayAsk ?? (service.isMine || service.who === "EVERYONE"),
  channelIds: service.channelIds,
  textsGoTo: service.host,
  who: service.who,
  readsAlongIn: service.standing === "ON" ? service.readsAlongIn : [],
  arrivesIn:
    service.standing === "ON" && service.ownAddress
      ? [service.ownAddress.channelId]
      : [],
  passesOnIn:
    service.standing === "ON" && service.ownAddress?.passesOn
      ? [service.ownAddress.channelId]
      : [],
});

// ── finding one ───────────────────────────────────────────────────────────

/** Whether it takes messages in a channel, as far as that goes for all. */
export const listensIn = (bot: ServiceBot, channelId: string): boolean =>
  bot.awake &&
  bot.channelIds.includes(channelId) &&
  !bot.quietChannelIds?.includes(channelId) &&
  !bot.turnedPrivateIds?.includes(channelId);

/** The bots that somebody's own service answers for, in one channel. */
export const servicesIn = (
  bots: readonly KnownBot[],
  channelId: string,
): ServiceBot[] =>
  bots.filter(
    (bot): bot is ServiceBot =>
      bot.kind === "SERVICE" && listensIn(bot, channelId),
  );

/** Someone who wrote or reacted, with what gives a service away. */
type Said = {
  authorId: string;
  authorName: string;
  authorColor: string | null;
  reply?: { id: string; authorId: string } | null;
  reactions?: ReadonlyArray<{ userIds: readonly string[] }>;
};

/**
 * The services among those who wrote these. A member isn't told of one that
 * is paused, or listens where they can't look, and it still is a bot: only a
 * service answers a message or reacts to one. What just comes in from a
 * webhook does neither.
 */
export function servicesAmong(
  messages: readonly Said[],
): Array<{ id: string; name: string | null; color: string | null }> {
  return messages.flatMap((message) => [
    ...(message.reply && isWebhook(message.authorId)
      ? [
          {
            id: message.authorId,
            name: message.authorName,
            color: message.authorColor,
          },
        ]
      : []),
    ...(message.reactions ?? [])
      .flatMap(({ userIds }) => userIds.filter(isWebhook))
      .map((id) => ({ id, name: null, color: null })),
  ]);
}

/** One that is known only by what it wrote. */
export const unlisted = (
  id: string,
  name: string,
  color: string | null,
): ServiceBot => ({
  kind: "SERVICE",
  id,
  name,
  color,
  picture: null,
  handle: null,
  purpose: "",
  owner: null,
  ownerName: null,
  awake: false,
  awayWhy: null,
  mayAsk: false,
  channelIds: [],
  textsGoTo: null,
  who: null,
  isUnlisted: true,
});

// ── in words ──────────────────────────────────────────────────────────────

/** "which Ana runs", "which you run"; empty where that isn't told. */
const runBy = (bot: ServiceBot, meId: string): string =>
  bot.owner === meId
    ? ", which you run"
    : bot.ownerName
      ? `, which ${bot.ownerName} runs`
      : "";

/** "fleet.example.com, which Ana runs" */
export const placeOf = (bot: ServiceBot, meId: string): string =>
  bot.isPulled
    ? `a program${runBy(bot, meId).replace(", which", " that")}`
    : `${bot.textsGoTo || "a service outside this chat"}${runBy(bot, meId)}`;

/** Whether it gets all that people write in a channel. */
export const readsAlongIn = (bot: KnownBot, channelId: string): boolean =>
  bot.kind === "SERVICE" && !!bot.readsAlongIn?.includes(channelId);

/** What everyone in a channel has to know before they write; null for no one. */
export function readsAlongHint(
  bots: readonly KnownBot[],
  channelId: string,
  meId: string,
  /** The last question for them failed: more may read along than are known. */
  isUnsure = false,
): string | null {
  const known = whoReadsAlong(bots, channelId, meId);
  if (!isUnsure) return known;
  const unsure = "It can't be checked right now which bots read along here.";
  return known ? `${known} ${unsure}` : unsure;
}

function whoReadsAlong(
  bots: readonly KnownBot[],
  channelId: string,
  meId: string,
): string | null {
  const reading = bots.filter(
    (bot): bot is ServiceBot =>
      bot.kind === "SERVICE" && readsAlongIn(bot, channelId),
  );
  if (reading.length === 0) return null;
  const [bot] = reading;
  if (reading.length === 1)
    return `${bot.name} reads along: what people write here goes to ${placeOf(bot, meId)}.`;
  const all = reading.map((one) => `${one.name} (${placeOf(one, meId)})`);
  return `${reading.length} bots read along, and get what people write here: ${all.join("; ")}.`;
}

/** Whom it takes messages of, for somebody it doesn't take any of. */
export function onlyFor({ who, name, ownerName }: ServiceBot): string {
  const owner = ownerName ?? "whoever runs it";
  return who === "CHOSEN"
    ? `Only ${owner} and people they chose may ask ${name}.`
    : who === "OWNER"
      ? `Only ${owner} may ask ${name}.`
      : `You can't ask ${name} here.`;
}

const FIRST_WORD = /^\s*@([a-z0-9-]+)/i;
/** The word that a message starts with, as the server reads it. */
const wordAtStart = (text: string): string | null =>
  /^\s*@([a-z0-9-]+)(?=\s|$)/i.exec(text)?.[1].toLowerCase() ?? null;

/** A message that somebody replies to, with what tells whose talk it is in. */
type RepliedTo = Said & {
  id: string;
  content: string;
  replyToId: string | null;
};
/** What that one replies to itself, where it is at hand. */
type Quoted = Pick<RepliedTo, "replyToId">;

/**
 * The server's own notes, under a service's name, are no part of a talk, nor is
 * what others sent to its address.
 */
const isNoAnswer = (messageId: string): boolean =>
  messageId.startsWith("out-") || hasArrived(messageId);

/**
 * The service that a reply goes to without its word: to what it answered, or
 * to the message that the talk with it began with.
 */
function talksWith(
  message: RepliedTo,
  services: readonly ServiceBot[],
  quoted?: Quoted,
): ServiceBot | undefined {
  if (isNoAnswer(message.id)) return undefined;
  const { reply } = message;
  // Under an answer the talk goes on. Under anything else a new one begins.
  const answer =
    reply && !isNoAnswer(reply.id) && quoted?.replyToId !== null
      ? reply.authorId
      : null;
  const word = wordAtStart(message.content);
  return services.find(
    ({ id, handle }) =>
      // An answer replies to something. What it says by itself opens no talk.
      (message.authorId === id && message.replyToId !== null) ||
      (handle !== null &&
        handle === word &&
        // The word alone asks for nothing.
        message.content.trim().length > word.length + 1 &&
        // Whether the service took it yet makes no difference to the server.
        answer !== id &&
        !isBot(message.authorId) &&
        !isWebhook(message.authorId)),
  );
}

/** Something to know while one writes. */
export type ServiceHint = {
  text: string;
  /** The message leaves this chat; otherwise it doesn't get to the service. */
  leaves: boolean;
  /** The bot that is quiet here, which administrators can change. */
  quiet?: ServiceBot;
};

/**
 * What to tell whoever writes this in a channel, where a service gets it, or
 * won't although it looks like that. Null where no service is meant.
 */
export function serviceHint(
  text: string,
  replyTo: RepliedTo | null,
  bots: readonly KnownBot[],
  channelId: string,
  meId: string,
  quoted?: Quoted,
): ServiceHint | null {
  const services = bots.filter((bot) => bot.kind === "SERVICE");
  if (services.length === 0) return null;
  const stays = (text: string) => ({ text, leaves: false });
  const word = wordAtStart(text);
  const meant =
    services.find(({ handle }) => handle !== null && handle === word) ??
    (replyTo ? talksWith(replyTo, services, quoted) : undefined);
  if (meant) {
    const { name, awake, awayWhy, channelIds, mayAsk } = meant;
    if (meant.quietChannelIds?.includes(channelId))
      return { ...stays(`${name} is quiet in this channel.`), quiet: meant };
    if (meant.turnedPrivateIds?.includes(channelId)) {
      const owner =
        meant.owner === meId
          ? "until you allow it on its page in the settings"
          : `until ${meant.ownerName ?? "whoever runs it"} allows it`;
      return stays(
        `This channel became private, and ${name} gets nothing here ${owner}.`,
      );
    }
    if (awake && !channelIds.includes(channelId))
      return stays(`${name} doesn't listen in this channel.`);
    if (!awake)
      return stays(
        [`${name} can't answer now.`, awayWhy].filter(Boolean).join(" "),
      );
    if (!mayAsk) return stays(onlyFor(meant));
    const along =
      replyTo && replyTo.authorId !== meant.id
        ? " So does the message you reply to."
        : "";
    return {
      text: `This goes to ${placeOf(meant, meId)}.${along}`,
      leaves: true,
    };
  }
  const inside = new Set(
    [...text.matchAll(/(?<=^|\s)@([a-z0-9-]+)(?=[\s.,!?;:]|$)/gi)].map((m) =>
      m[1].toLowerCase(),
    ),
  );
  const named = servicesIn(services, channelId).find(
    ({ handle, mayAsk }) => mayAsk && handle !== null && inside.has(handle),
  );
  // It does get this one, too, as the line about reading along says.
  if (!named || readsAlongIn(named, channelId)) return null;
  const { name, handle } = named;
  return stays(
    FIRST_WORD.exec(text)?.[1].toLowerCase() === handle
      ? `${name} only gets this with a space after @${handle}.`
      : `${name} only gets messages that begin with @${handle}.`,
  );
}

/** Those that an @word at the start of a message could mean. */
export function suggestServices(
  here: readonly ServiceBot[],
  query: string,
): ServiceBot[] {
  const q = query.toLowerCase();
  return here.filter(
    ({ mayAsk, handle, name }) =>
      mayAsk && (handle?.startsWith(q) || name.toLowerCase().startsWith(q)),
  );
}
