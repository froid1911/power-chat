/** What the bots need from the rest of the API, so that tests can stand in for it. */
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import type { ConversationState } from "../conversations.js";
import type { ServerState } from "../permissions.js";
import type {
  AskOptions,
  AskResult,
  BotModel,
  KeyCheck,
  KeyProvider,
  LoginEnd,
  LoginOptions,
  LoginStart,
  PictureOptions,
  PictureResult,
} from "../bot-ai/types.js";
import type { AppsDeps } from "./apps.js";
import type { AttachmentDto } from "../attachments.js";
import type { Gathering } from "../events/gathering.js";
import type { HookFacts } from "../webhooks.js";
import type { JobEnd, Task, Work } from "./kinds.js";
import type { ReadFile, ReadMessage } from "./message.js";
import type { BotsDB } from "./store.js";
import type { Named } from "./text.js";
import type { MadeFile, TurnDeps } from "./turn.js";

/** The part that talks to the AI companies: see bot-ai/. */
export type BotAi = {
  askBot(options: AskOptions): Promise<AskResult>;
  checkKey(provider: KeyProvider, key: string): Promise<KeyCheck>;
  listModels(provider: KeyProvider, key: string | null): Promise<BotModel[]>;
  beginLogin(options: LoginOptions): LoginStart;
  finishLogin(given: { code: string; verifier: string }): Promise<LoginEnd>;
  makePicture(options: PictureOptions): Promise<PictureResult>;
};

export type Keys = {
  seal(value: string, boundTo: string): string;
  open(sealed: string, boundTo: string): string;
};

export type BotMessage = {
  id: string;
  serverId: string;
  channelId: string;
  channelName: string;
  authorId: string;
  authorName: string;
  authorColor: string | null;
  content: string;
  /** Null for what nobody asked for. */
  replyTo: ReadMessage | null;
  /** Nobody is notified of it. */
  isQuiet?: boolean;
  files: readonly StoredFile[];
};
/** A file whose bytes are stored already. */
export type StoredFile = {
  id: string;
  ref: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  width?: number;
  height?: number;
};

/** What is changed about a bot in the chat's own document. */
export type MemberChange =
  | { is: "join"; id: string; name: string; color: string | null }
  | { is: "rename"; id: string; name: string; color: string | null }
  | { is: "leave"; id: string }
  | {
      is: "access";
      id: string;
      channelId: string;
      /** Null takes it off the channel's list. */
      level: "READ" | "WRITE" | null;
    };

export type BotDeps = Pick<TurnDeps, "find" | "page" | "search" | "times"> & {
  /** Everything else on this Switchboard that bots can be let into. */
  apps: AppsDeps;
  db(): Promise<IRelationalDb<BotsDB>>;
  now(): number;
  ai: BotAi;
  /** A chat as it is right now; null once it is deleted. */
  chat(serverId: string): Promise<ServerState | null>;
  /** The same for a conversation. */
  conversation(id: string): Promise<ConversationState | null>;
  /** As it was a few seconds ago at most: for showing, not for rights. */
  glance(id: string): Promise<ConversationState | null>;
  /** Whether a chat is certainly gone, and not only out of reach. */
  isGone(serverId: string): Promise<boolean>;
  /** Whether someone can't use a chat or a conversation, whatever its members say. */
  isShutOut(placeId: string, userId: string): Promise<boolean>;
  /** Whether a chat bans someone. */
  isBanned(serverId: string, userId: string): Promise<boolean>;
  /** Whether nothing gets from one to the other in a direct conversation. */
  isBlocked(conversation: ConversationState, userId: string): Promise<boolean>;
  /** The members, with the names they had before. */
  people(serverId: string, state: ServerState): Promise<Named[]>;
  /** Names that members had before and nobody has now, by whose they were. */
  formerNames(
    serverId: string,
    state: ServerState,
  ): Promise<ReadonlyMap<string, readonly string[]>>;
  /**
   * The words that outgoing webhooks listen for: all of a chat's, or those
   * that mean one in a channel right now. There, such a word is no bot's name.
   */
  wordsIn(
    serverId: string,
    hearing?: { channelId: string; state: ServerState },
  ): Promise<readonly string[]>;
  /** Puts a bot into a group, or takes it out, in the name of someone in it. */
  changeGroup(
    groupId: string,
    actor: string,
    change: Extract<MemberChange, { is: "join" | "leave" }>,
  ): Promise<void>;
  /** Changes the chat's document. */
  change(serverId: string, changes: readonly MemberChange[]): Promise<void>;
  /** Whether messages can be written without anyone asking. */
  canPost(): boolean;
  /** Refuses a file that is stored with more bytes than `most`. */
  bytesOf(
    message: ReadMessage,
    file: ReadFile,
    most?: number,
  ): Promise<Uint8Array>;
  /** Stores the bytes of a file for a message to come. */
  store(serverId: string, file: MadeFile): Promise<StoredFile>;
  /** Stores a message and tells everyone, unless its id is there already. */
  post(message: BotMessage): Promise<void>;
  react(message: ReadMessage, emoji: string, memberId: string): Promise<void>;
  /** Other words for a message of a bot; it notifies nobody. */
  edit(messageId: string, content: string): Promise<void>;
  /** The bytes of a file that `store` stored. */
  bytesOfStored(placeId: string, file: AttachmentDto): Promise<Uint8Array>;
  /** Tells open apps how a task stands. */
  tellTask(task: Task): void;
  /** Notifies whoever a task asks something, unless they use the chat. */
  needs(task: Task, botName: string): void;
  /** A standing job is done, however it went. Once for each run. */
  jobEnded(ended: JobEnd): void;
  /** Tells open apps that the standing jobs of a place are other ones now. */
  jobsChanged(placeId: string, channelId: string): void;
  /** Tells open apps that a change a bot proposed is further than it was. */
  changeTold(
    placeId: string,
    channelId: string,
    messageId: string,
    id: string,
  ): void;
  /** Whether it is checked here who is writing, by a sign-in. */
  provesPeople(): boolean;
  /** Whether services can write into channels here. */
  hasWebhooks(): boolean;
  /** An incoming webhook as it is right now; null once it is deleted. */
  hook(webhookId: string): Promise<HookFacts | null>;
  /** What came in through those. */
  events(): Pick<
    Gathering,
    "batch" | "drop" | "forget" | "lately" | "listenerOf"
  >;
  /** Tells open apps what a bot is doing. */
  tell(work: Work): void;
  changed(serverId: string): void;
  lock<T>(key: string, task: () => Promise<T>): Promise<T>;
  warn(text: string): void;
};

/** The first line of what went wrong, for the log. */
export const reasonOf = (error: unknown) =>
  (error instanceof Error ? error.message : String(error))
    .split("\n")[0]
    .slice(0, 200);
