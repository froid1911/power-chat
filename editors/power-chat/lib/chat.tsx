/**
 * Chat state for one open server: the live event stream, channel history,
 * presence, typing and stats.
 */
import { useActive } from "./active.js";
import { pushDevice, pushKeeper } from "./push-browser.js";
import { thisWindow } from "./this-window.js";
import { useCanChime } from "./use-sound.js";
import { ProfilesProvider } from "./profiles.js";
import { createOutbox, OUTBOX_KEY, type Unsent } from "./outbox.js";
import { createPages } from "./pages.js";
import { type Attempt, catchUp, keepTrying } from "./retry.js";
import { CATCH_UP_MS } from "./talks.js";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { ReactNode } from "react";
import {
  type ChatApi,
  ChatApiError,
  type ChatEvent,
  type ChatFeatures,
  type ChatMessage,
  type BotChange,
  type BotTask,
  type ChatStats,
  type MessagePage,
  type PresenceUser,
} from "./api.js";
import { type BotBook, botBookFor } from "./bot-book.js";
import { type KnownBot, type ServiceBot, servicesIn } from "./bot-directory.js";
import { BotRooms, type Room } from "./bot-rooms.js";
import { BotChanges } from "./bot-changes.js";
import { BotTasks, type Tasks } from "./bot-tasks.js";
import { JobBook, zoneHere } from "./bot-jobs.js";
import { BotWorks, type Work } from "./bot-work.js";
import type { Me } from "./identity.js";
import { plainError } from "./plain-error.js";
import { can, type ServerState, visibleChannels } from "./server.js";
import { type Previews, previewsFor } from "./previews.js";
import { facesFor } from "./webhook-faces.js";

type Listener = (event: ChatEvent) => void;

class EventHub {
  private listeners = new Set<Listener>();
  on(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  emit(event: ChatEvent): void {
    for (const listener of this.listeners) listener(event);
  }
}

type ChatContextValue = {
  api: ChatApi;
  me: Me;
  serverId: string;
  hub: EventHub;
  connected: boolean;
  /** What the Switchboard offers; null until it has answered. */
  features: ChatFeatures | null;
  /** Whose messages in the outbox are theirs, here. */
  writer: string;
  /** What the links in messages lead to. */
  previews: Previews;
  /** What bots are doing here. */
  works: BotWorks;
  /** Their longer work, and what went on in it. */
  tasks: BotTasks;
  rooms: BotRooms;
  /** What they would change in other apps, or did. */
  changes: BotChanges;
  /** What they do by themselves here. */
  jobs: JobBook;
  /** Which bots there are, whoever answers for them. */
  bots: BotBook;
};

/** One outbox for the page: messages go out whichever channel is open. */
const outbox = createOutbox({
  getItem: (key) => localStorage.getItem(key),
  setItem: (key, value) => localStorage.setItem(key, value),
});
/** Whose box or outbox it is: that of a person, in a chat or a talk. */
export const writerOf = (api: ChatApi, serverId: string, userId: string) =>
  `${api.graphqlBase}|${serverId}|${userId}`;
/** Who hears of a message that went out: its chat, when it is open. */
const delivered = new Set<(writer: string, message: ChatMessage) => void>();

/** Sends what someone wrote, whichever chat it was in and whichever is open. */
export function useCourier(api: ChatApi, userId: string): void {
  useEffect(() => {
    const viewerApi = api.forViewer(userId);
    const [first, last] = writerOf(api, "\n", userId).split("\n");
    const stop = outbox.connectAll(
      (writer) => writer.startsWith(first) && writer.endsWith(last),
      (message) => viewerApi.post(message),
      (writer, message) => {
        for (const tell of delivered) tell(writer, message);
      },
    );
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === OUTBOX_KEY) outbox.sync();
    };
    const wake = () => outbox.wake();
    window.addEventListener("online", wake);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener("online", wake);
      window.removeEventListener("storage", onStorage);
      stop();
    };
  }, [api, userId]);
}

/** Channels someone was in lately: by whose chat it is, and the channel. */
const pages = createPages(12, 60);

/** What links lead to, as this person sees it, and what they close. */
function previewsOf(api: ChatApi, userId: string): Previews {
  return previewsFor(
    api.graphqlBase,
    userId,
    (messageIds) => api.forViewer(userId).previews(messageIds),
    (messageId, link, closed) =>
      api.forViewer(userId).closePreview(messageId, link, closed),
  );
}

/**
 * One's own events, whichever chat is open: they keep up to date what is
 * remembered of a conversation while it is closed, and the previews. That one
 * was closed or put back comes here for a conversation, and for a channel
 * when this person did it on another device.
 */
export function hearInTalk(
  api: ChatApi,
  userId: string,
  event: ChatEvent,
): void {
  const { serverId, channelId } = event;
  if (channelId) {
    pages.hear(`${writerOf(api, serverId, userId)}|${channelId}`, event);
  }
  previewsOf(api, userId).hear(event);
}

/** To be called when that stream comes or goes. */
export function missedInTalks(api: ChatApi, userId: string): void {
  const [first, last] = writerOf(api, "\n", userId).split("\n");
  // A conversation has one channel, with its own id.
  pages.missed((key) => {
    if (!key.startsWith(first)) return false;
    const [id, channelId] = key.slice(first.length).split(`${last}|`);
    return id === channelId;
  });
}

/** A shorter look elsewhere leaves the live stream as it was. */
const AWAY_MS = 5_000;
const ASK_AGAIN_MS = 15_000;

/** Asks until there is an answer, though not while nobody sees the page. */
export function askUntilTold<T>(
  ask: () => Promise<T>,
  tell: (answer: T) => void,
): () => void {
  let live = true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const later = () => {
    timer = setTimeout(() => {
      if (globalThis.document?.hidden) later();
      else run();
    }, ASK_AGAIN_MS);
  };
  const run = () =>
    void ask().then(
      (answer) => {
        if (live) tell(answer);
      },
      () => {
        if (live) later();
      },
    );
  run();
  return () => {
    live = false;
    clearTimeout(timer);
  };
}

/** What each Switchboard offered when last asked. */
const offered = new Map<string, ChatFeatures>();

const ChatContext = createContext<ChatContextValue | null>(null);

export function ChatProvider({
  api,
  me,
  serverId,
  events,
  isUp = false,
  children,
}: {
  api: ChatApi;
  me: Me;
  serverId: string;
  /** Where live events come from, unless from the server's own stream. */
  events?: (
    onEvent: (event: ChatEvent) => void,
    onStatus: (connected: boolean) => void,
  ) => () => void;
  /** Whether they come already as it opens, so that none is missed. */
  isUp?: boolean;
  children: ReactNode;
}) {
  // The provider is keyed by server, so one hub per mount is one per server.
  const hub = useMemo(() => new EventHub(), []);
  // Every read and the live stream say who is looking, for private channels.
  const viewerApi = useMemo(() => api.forViewer(me.id), [api, me.id]);
  const [connected, setConnected] = useState(isUp);
  const [features, setFeatures] = useState<ChatFeatures | null>(
    () => offered.get(api.graphqlBase) ?? null,
  );
  useEffect(() => {
    const stop = events
      ? events((event) => hub.emit(event), setConnected)
      : viewerApi.events(serverId, (event) => hub.emit(event), setConnected);
    return () => {
      stop();
      setConnected(false);
    };
  }, [viewerApi, serverId, hub, events]);
  useEffect(() => {
    // Asked again with each new connection: Switchboard may have restarted
    // with something switched on.
    return askUntilTold(
      () =>
        api.features().then((f) => {
          offered.set(api.graphqlBase, f);
          return f;
        }),
      setFeatures,
    );
  }, [api, connected]);
  const writer = writerOf(api, serverId, me.id);
  useEffect(() => {
    const tell = (from: string, message: ChatMessage) => {
      if (from !== writer) return;
      // As if it came over the live stream, which may be down.
      hub.emit({
        kind: "MESSAGE_CREATED",
        serverId,
        channelId: message.channelId,
        messageId: message.id,
        message,
        at: message.createdAt,
      } as ChatEvent);
    };
    delivered.add(tell);
    return () => {
      delivered.delete(tell);
    };
  }, [serverId, hub, writer]);
  useEffect(() => {
    if (!connected) return;
    outbox.wake();
    pushKeeper.wake();
  }, [connected]);
  const previews = useMemo(() => previewsOf(api, me.id), [api, me.id]);
  const wasUp = useRef(false);
  useEffect(() => {
    // The stream is up, for a chat that was opened or after a break: what
    // was closed meanwhile wasn't heard of, so the previews are asked for.
    if (!connected) return;
    previews.catchUp(wasUp.current);
    wasUp.current = true;
  }, [connected, previews]);
  // A conversation's events are heard already: see hearInTalk.
  const hearsPreviews = !events;
  useEffect(() => {
    if (!events) pages.missed((key) => key.startsWith(`${writer}|`));
  }, [events, writer, connected]);
  useEffect(
    () =>
      hub.on((event) => {
        if (event.channelId) pages.hear(`${writer}|${event.channelId}`, event);
        if (hearsPreviews) previews.hear(event);
      }),
    [hub, writer, previews, hearsPreviews],
  );
  const faces = useMemo(() => facesFor(viewerApi), [viewerApi]);
  // No webhook writes into a conversation, and an older Switchboard has none.
  const hasWebhooks = !events && features?.webhooks !== undefined;
  useEffect(() => {
    if (!hasWebhooks) return;
    void faces.look(serverId);
    return hub.on((event) => {
      if (event.kind === "SERVER_UPDATED") {
        // Not everyone at the same moment.
        faces.lookSoon(serverId, Math.random() * 1500);
      } else if (event.message) {
        const { authorId, reactions } = event.message;
        for (const id of [authorId, ...reactions.flatMap((r) => r.userIds)])
          faces.heard(serverId, id);
      }
    });
  }, [faces, hasWebhooks, serverId, hub]);
  const bots = useMemo(() => botBookFor(viewerApi), [viewerApi]);
  const hasBots = !!features?.bots;
  // One per mount, as the hub.
  const works = useMemo(() => new BotWorks(), []);
  useEffect(() => hub.on((event) => works.hear(event)), [hub, works]);
  useEffect(() => {
    // Once as it opens, and after a break, when an end may have been missed.
    if (!hasBots || !connected) return;
    let live = true;
    const askedAt = Date.now();
    void viewerApi
      .botWork(serverId)
      .then((now) => {
        if (live) works.begin(now, askedAt);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [viewerApi, hasBots, connected, serverId, works]);
  const { tasks, rooms } = useMemo(() => {
    const tasks = new BotTasks((of) => viewerApi.botTasks(serverId, of));
    const rooms = new BotRooms(
      (taskId) => viewerApi.botRoom(taskId),
      (task) => tasks.take([task]),
    );
    return { tasks, rooms };
  }, [viewerApi, serverId]);
  useEffect(() => {
    const off = hub.on((event) => {
      tasks.hear(event);
      if (event.kind === "BOT_TASK" && event.botTask) rooms.hear(event.botTask);
    });
    return () => {
      off();
      tasks.stop();
    };
  }, [hub, tasks, rooms]);
  const changes = useMemo(
    () => new BotChanges((ids) => viewerApi.botChanges(ids)),
    [viewerApi],
  );
  useEffect(() => {
    const off = hub.on((event) => changes.hear(event));
    return () => {
      off();
      changes.stop();
    };
  }, [hub, changes]);
  const jobs = useMemo(
    () =>
      new JobBook({
        all: () => viewerApi.botJobs(serverId, zoneHere()),
        one: (id) => viewerApi.botJob(id, zoneHere()),
      }),
    [viewerApi, serverId],
  );
  const hasJobs = !!features?.botJobs;
  useEffect(() => {
    // As it opens, and after a break, when something may have been missed.
    if (hasJobs && connected) void jobs.refresh();
  }, [jobs, hasJobs, connected]);
  useEffect(() => {
    if (!hasJobs) return;
    const stop = hub.on((event) => jobs.hear(event));
    return () => {
      stop();
      jobs.close();
    };
  }, [hub, jobs, hasJobs]);
  const broke = useRef(false);
  useEffect(
    () => (connected ? () => void (broke.current = true) : undefined),
    [connected],
  );
  useEffect(() => {
    // After a break in the stream, what changed meanwhile wasn't heard of.
    if (!connected || !broke.current) return;
    broke.current = false;
    if (hasWebhooks) faces.lookSoon(serverId);
    // A conversation has none of its own: those of its chat are known.
    if (!events) bots.lookSoon(serverId);
    tasks.refresh();
    changes.refresh();
    rooms.refresh();
  }, [
    connected,
    faces,
    hasWebhooks,
    bots,
    events,
    serverId,
    tasks,
    changes,
    rooms,
  ]);
  const value = useMemo(
    () => ({
      api: viewerApi,
      me,
      serverId,
      hub,
      connected,
      features,
      writer,
      previews,
      works,
      tasks,
      rooms,
      changes,
      jobs,
      bots,
    }),
    [
      viewerApi,
      me,
      serverId,
      hub,
      connected,
      features,
      writer,
      previews,
      works,
      tasks,
      rooms,
      changes,
      jobs,
      bots,
    ],
  );
  const onServerChange = useCallback(
    (listener: () => void) =>
      hub.on((event) => {
        if (event.kind === "SERVER_UPDATED") listener();
      }),
    [hub],
  );
  return (
    <ChatContext.Provider value={value}>
      <ProfilesProvider
        api={viewerApi}
        serverId={serverId}
        fromRenown={features?.checksIdentity ?? false}
        myId={me.id}
        signedIn={me.signedIn}
        onServerChange={onServerChange}
        faces={faces}
        bots={bots}
      >
        {children}
      </ProfilesProvider>
    </ChatContext.Provider>
  );
}

export function useChat(): ChatContextValue {
  const value = useContext(ChatContext);
  if (!value) throw new Error("useChat needs a ChatProvider.");
  return value;
}

export function useChatEvents(listener: Listener): void {
  const { hub } = useChat();
  const ref = useRef(listener);
  useLayoutEffect(() => {
    ref.current = listener;
  });
  useEffect(() => hub.on((event) => ref.current(event)), [hub]);
}

/** This person's messages that aren't delivered yet, in every channel. */
function useUnsent(): Unsent[] {
  const { writer } = useChat();
  return useSyncExternalStore(outbox.subscribe, () => outbox.list(writer));
}

/** Sending, and what to do about a message that wasn't taken. */
export function useOutbox() {
  const { writer } = useChat();
  return useMemo(
    () => ({
      send: (message: ChatMessage) => outbox.add(writer, message),
      retry: (id: string) => outbox.retry(writer, id),
      discard: (id: string) => outbox.discard(writer, id),
    }),
    [writer],
  );
}

// ── channel history ───────────────────────────────────────────────────────

/** At most this many messages stay in memory; scrolling pages the rest. */
const WINDOW = 360;
const PAGE = 60;

export type ChannelState = {
  messages: ChatMessage[];
  hasMore: boolean;
  hasNewer: boolean;
  loading: boolean;
  loadingOlder: boolean;
  loadingNewer: boolean;
  total: number;
  tookMs: number | null;
  error: string | null;
  /** The Switchboard can't be reached; loading goes on by itself. */
  retrying: boolean;
  /** Newer messages are stored, and the server can't list them yet. */
  catchingUp: boolean;
  highlightId: string | null;
  unseen: number;
};

const EMPTY: ChannelState = {
  messages: [],
  hasMore: false,
  hasNewer: false,
  loading: true,
  loadingOlder: false,
  loadingNewer: false,
  total: 0,
  tookMs: null,
  error: null,
  retrying: false,
  catchingUp: false,
  highlightId: null,
  unseen: 0,
};

const GONE = "That message isn't here any more.";

const cursorOf = (m: ChatMessage) => `${m.createdAt}|${m.id}`;

/**
 * Adds messages that arrived live but aren't in a fetched page yet, because
 * the index lags the write by a moment: a page never hides a fresh message.
 */
function withLive(
  messages: ChatMessage[],
  live: Map<string, ChatMessage>,
): ChatMessage[] {
  if (live.size === 0) return messages;
  const known = new Set(messages.map((m) => m.id));
  const tail = messages.at(-1)?.createdAt ?? "";
  const extra = [...live.values()].filter(
    (m) => !known.has(m.id) && m.createdAt >= tail,
  );
  if (extra.length === 0) return messages;
  return [
    ...messages,
    ...extra.sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
  ];
}

function upsert(list: ChatMessage[], message: ChatMessage): ChatMessage[] {
  const index = list.findIndex((m) => m.id === message.id);
  if (index === -1) return [...list, message];
  const next = list.slice();
  next[index] = { ...message, pending: false, failed: false };
  return next;
}

/** What is on screen, with a message that was written just now. */
export function withArrived(
  shown: ChannelState,
  message: ChatMessage,
  /** It comes below what the reader is looking at. */
  below: boolean,
): ChannelState {
  const known = shown.messages.some((m) => m.id === message.id);
  const unseen = below && !known ? shown.unseen + 1 : shown.unseen;
  if (shown.hasNewer && !known) {
    return { ...shown, unseen, total: shown.total + 1 };
  }
  const messages = upsert(shown.messages, message);
  const cut = messages.length > WINDOW;
  return {
    ...shown,
    messages: cut ? messages.slice(-WINDOW) : messages,
    hasMore: shown.hasMore || cut,
    total: known ? shown.total : shown.total + 1,
    unseen,
  };
}

/** What is on screen, with the page that follows it. */
export function withNewer(
  shown: ChannelState,
  page: MessagePage,
  live: Map<string, ChatMessage>,
): ChannelState {
  let messages = [...shown.messages, ...page.messages];
  if (!page.hasNewer) messages = withLive(messages, live);
  const cut = messages.length > WINDOW;
  return {
    ...shown,
    messages: cut ? messages.slice(-WINDOW) : messages,
    hasMore: shown.hasMore || cut,
    hasNewer: page.hasNewer,
    loadingNewer: false,
    tookMs: page.tookMs,
  };
}

/** What is on screen, brought up to date with the channel's latest page. */
export function upToDate(
  shown: ChannelState,
  page: MessagePage,
  /** Who reads further up, and doesn't see what comes below; else null. */
  readerAbove: string | null,
  /**
   * What shows was remembered. Only then is the count compared: while the
   * server catches up it is off for a moment, and the list would start over.
   */
  isRemembered = false,
): ChannelState {
  const catchingUp = page.catchingUp ?? false;
  if (shown.hasNewer) return { ...shown, catchingUp };
  const { messages, gap } = catchUp(
    shown.messages,
    page.messages,
    isRemembered ? page.totalInChannel - shown.total : 0,
  );
  const cut = messages.length > WINDOW;
  let unseen = shown.unseen;
  const oldest = shown.messages.find((m) => !m.pending && !m.failed);
  if (readerAbove && oldest) {
    const known = new Set(shown.messages.map((m) => m.id));
    const came = page.messages.filter(
      (m) =>
        !known.has(m.id) &&
        !m.deleted &&
        m.createdAt >= oldest.createdAt &&
        m.authorId !== readerAbove,
    ).length;
    // With a gap, more came than one page lists.
    unseen += gap ? Math.max(came, page.totalInChannel - shown.total) : came;
  }
  return {
    ...shown,
    messages: cut ? messages.slice(-WINDOW) : messages,
    unseen,
    hasMore:
      gap || shown.messages.length === 0 || shown.error
        ? page.hasMore
        : shown.hasMore || cut,
    total: page.totalInChannel,
    error: null,
    catchingUp,
  };
}

export function useChannel(
  channelId: string | null,
  /** Whether the list follows its newest message. */
  follows: { readonly current: boolean },
) {
  const { api, serverId, connected, writer, me } = useChat();
  const key = `${writer}|${channelId}`;
  const [state, setState] = useState<ChannelState>(() => {
    const page = pages.get(key);
    return page ? { ...EMPTY, ...page, loading: false } : EMPTY;
  });
  const stateRef = useRef(state);
  useLayoutEffect(() => {
    stateRef.current = state;
  }, [state]);
  const generation = useRef(0);
  const live = useRef(new Map<string, ChatMessage>());

  const loading = useRef<Attempt<MessagePage> | null>(null);
  const loadingOlder = useRef<Attempt<MessagePage> | null>(null);
  /** For each page that is on its way, what changed since it was asked for. */
  const asking = useRef(new Set<Map<string, ChatMessage>>());

  /** Gets a page. What changed live meanwhile is newer than what it says. */
  const ask = useCallback(async (job: () => Promise<MessagePage>) => {
    const changed = new Map<string, ChatMessage>();
    asking.current.add(changed);
    try {
      const page = await job();
      const messages = page.messages.map((m) => changed.get(m.id) ?? m);
      return { ...page, messages };
    } finally {
      asking.current.delete(changed);
    }
  }, []);

  /**
   * Loads the latest page, trying until the Switchboard answers. Messages
   * that show already, remembered from before, are brought up to date.
   */
  const start = useCallback(() => {
    if (!channelId) return;
    const gen = ++generation.current;
    loading.current?.stop();
    loadingOlder.current?.stop();
    const attempt = keepTrying(
      () => ask(() => api.messages({ serverId, channelId, limit: PAGE })),
      (failures) => {
        // One failure is often over by the second try: say nothing yet.
        if (failures < 2 || gen !== generation.current) return;
        setState((s) => ({ ...s, retrying: true }));
      },
    );
    loading.current = attempt;
    attempt.done
      .then((page) => {
        if (gen !== generation.current) return;
        const { tookMs } = page;
        const messages = withLive(page.messages, live.current);
        const above = follows.current ? null : me.id;
        setState((shown) => ({
          ...upToDate(
            shown.loading ? EMPTY : shown,
            { ...page, messages },
            above,
            true,
          ),
          loading: false,
          retrying: false,
          tookMs,
        }));
      })
      .catch((error: Error) => {
        if (gen !== generation.current) return;
        pages.drop(key);
        setState({
          ...EMPTY,
          loading: false,
          error: plainError(error, "load your messages"),
        });
      })
      .finally(() => {
        if (loading.current === attempt) loading.current = null;
      });
  }, [api, ask, serverId, channelId, key, follows, me.id]);

  const loadLatest = useCallback(() => {
    setState((s) => ({ ...EMPTY, loading: true, total: s.total }));
    start();
  }, [start]);

  // The view mounts once per channel, with what is remembered of it.
  useEffect(() => {
    start();
    const wake = () => {
      loading.current?.wake();
      loadingOlder.current?.wake();
    };
    window.addEventListener("online", wake);
    return () => {
      window.removeEventListener("online", wake);
      loading.current?.stop();
      loading.current = null;
      loadingOlder.current?.stop();
      const { messages, hasMore, hasNewer, total, ...last } = stateRef.current;
      if (last.loading || last.error || hasNewer) return;
      const missedAfter =
        last.tookMs === null ? pages.get(key)?.missedAfter : undefined;
      pages.keep(key, { messages, hasMore, total, missedAfter });
    };
  }, [start, key]);

  /** Brings the channel up to date with what the server lists by now. */
  const refresh = useCallback(async () => {
    if (!channelId) return;
    const gen = generation.current;
    const page = await ask(() =>
      api.messages({ serverId, channelId, limit: PAGE }),
    );
    if (gen !== generation.current) return;
    const above = follows.current ? null : me.id;
    setState((shown) => upToDate(shown, page, above));
  }, [api, ask, serverId, channelId, follows, me.id]);

  // The server is catching up: ask again until it has, and stop saying so
  // when it can't be asked.
  useEffect(() => {
    if (!state.catchingUp) return;
    let failures = 0;
    const timer = setInterval(() => {
      refresh().then(
        () => (failures = 0),
        () => {
          if (++failures >= 3) setState((s) => ({ ...s, catchingUp: false }));
        },
      );
    }, CATCH_UP_MS);
    return () => clearInterval(timer);
  }, [state.catchingUp, refresh]);

  // Refused, it may be let in again: nobody has to come back for that.
  useEffect(() => {
    if (!state.error) return;
    const timer = setInterval(() => {
      if (!document.hidden) refresh().catch(() => undefined);
    }, CATCH_UP_MS);
    return () => clearInterval(timer);
  }, [state.error, refresh]);

  // The live stream is there, for the first time or after a break: load now
  // what was still waiting, and bring the channel up to date with what
  // happened before. A page on its way may have been read before that too.
  const mayMiss = useRef(false);
  useEffect(() => {
    if (!connected) {
      mayMiss.current = true;
      return;
    }
    loadingOlder.current?.wake();
    const missed = mayMiss.current;
    mayMiss.current = false;
    const catchUpNow = () => {
      refresh().catch(() => {
        // Gone again: the next return tries once more.
      });
    };
    if (loading.current) {
      loading.current.wake();
      if (missed) loading.current.done.then(catchUpNow, catchUpNow);
      return;
    }
    if (missed && !stateRef.current.hasNewer) catchUpNow();
  }, [connected, refresh]);

  // Who comes back reads the newest messages: they are asked for at once, and
  // not only when the live stream is up again. On a phone that had stopped the
  // page this is the longer wait, and a notification has just told of one.
  useEffect(() => {
    let leftAt = 0;
    const look = () => {
      if (document.hidden) {
        leftAt = Date.now();
        return;
      }
      const wasAway = leftAt > 0 && Date.now() - leftAt > AWAY_MS;
      leftAt = 0;
      if (!wasAway || loading.current || stateRef.current.hasNewer) return;
      refresh().catch(() => {
        // The stream's return asks once more.
      });
    };
    document.addEventListener("visibilitychange", look);
    return () => document.removeEventListener("visibilitychange", look);
  }, [refresh]);

  const loadOlder = useCallback(async () => {
    const s = stateRef.current;
    if (!channelId || s.loadingOlder || !s.hasMore) return;
    const oldest = s.messages.find((m) => !m.pending);
    if (!oldest) return;
    const gen = generation.current;
    setState((prev) => ({ ...prev, loadingOlder: true }));
    try {
      const before = cursorOf(oldest);
      // The place held for them stays meanwhile: its going moves the list,
      // which would ask again at once.
      const attempt = keepTrying(
        () =>
          ask(() => api.messages({ serverId, channelId, before, limit: PAGE })),
        () => undefined,
      );
      loadingOlder.current = attempt;
      const page = await attempt.done;
      if (gen !== generation.current) return;
      setState((prev) => {
        // What shows was replaced meanwhile: this page doesn't join on.
        if (prev.messages.find((m) => !m.pending)?.id !== oldest.id) {
          return { ...prev, loadingOlder: false };
        }
        let messages = [...page.messages, ...prev.messages];
        let hasNewer = prev.hasNewer;
        if (messages.length > WINDOW) {
          messages = messages.slice(0, WINDOW);
          hasNewer = true;
        }
        return {
          ...prev,
          messages,
          hasMore: page.hasMore,
          hasNewer,
          loadingOlder: false,
          tookMs: page.tookMs,
          total: page.totalInChannel,
        };
      });
    } catch {
      if (gen !== generation.current) return;
      setState((prev) => ({ ...prev, loadingOlder: false }));
    }
  }, [api, ask, serverId, channelId]);

  const loadNewer = useCallback(async () => {
    const s = stateRef.current;
    if (!channelId || s.loadingNewer || !s.hasNewer) return;
    const newest = s.messages.findLast((m) => !m.pending);
    if (!newest) return;
    const gen = generation.current;
    setState((prev) => ({ ...prev, loadingNewer: true }));
    try {
      const after = cursorOf(newest);
      const page = await ask(() =>
        api.messages({ serverId, channelId, after, limit: PAGE }),
      );
      if (gen !== generation.current) return;
      setState((prev) => {
        if (prev.messages.findLast((m) => !m.pending)?.id !== newest.id) {
          return { ...prev, loadingNewer: false };
        }
        return withNewer(prev, page, live.current);
      });
    } catch {
      if (gen !== generation.current) return;
      setState((prev) => ({ ...prev, loadingNewer: false }));
    }
  }, [api, ask, serverId, channelId]);

  /**
   * Shows a message with what was written around it. Resolves to the reason
   * when it can't be shown; what was on screen then stays.
   */
  const jumpTo = useCallback(
    async (
      messageId: string,
      /** Whether it lights up, in the middle; else it only shows. */
      lights = true,
    ): Promise<string | null> => {
      const gen = ++generation.current;
      loading.current?.stop();
      loadingOlder.current?.stop();
      setState((s) => ({ ...s, loading: true }));
      const attempt = keepTrying(
        () => ask(() => api.around(serverId, messageId)),
        (failures) => {
          if (failures < 2 || gen !== generation.current) return;
          setState((s) => ({ ...s, retrying: true }));
        },
      );
      loading.current = attempt;
      try {
        const page = await attempt.done;
        if (gen !== generation.current) return null;
        if (!page.messages.some((m) => m.channelId === channelId)) {
          throw new ChatApiError(GONE, "MESSAGE_NOT_FOUND");
        }
        setState({
          ...EMPTY,
          loading: false,
          messages: page.hasNewer
            ? page.messages
            : withLive(page.messages, live.current),
          hasMore: page.hasMore,
          hasNewer: page.hasNewer,
          total: page.totalInChannel,
          tookMs: page.tookMs,
          catchingUp: page.catchingUp ?? false,
          highlightId: lights ? messageId : null,
        });
        return null;
      } catch (error) {
        if (gen !== generation.current) return null;
        const { messages, tookMs } = stateRef.current;
        if (messages.length === 0) start();
        else {
          setState((s) => ({
            ...s,
            loading: false,
            retrying: false,
            loadingOlder: false,
            loadingNewer: false,
          }));
          // Only remembered so far: the jump stopped what brings it up to date.
          if (tookMs === null) start();
        }
        return (error as ChatApiError).code === "MESSAGE_NOT_FOUND"
          ? GONE
          : plainError(error, "open this message");
      } finally {
        if (loading.current === attempt) loading.current = null;
      }
    },
    [api, ask, serverId, channelId, start],
  );

  useChatEvents((event) => {
    if (!channelId || event.channelId !== channelId || !event.message) return;
    const message = event.message;
    const isKnown = live.current.has(message.id);
    if (event.kind === "MESSAGE_CREATED") {
      live.current.set(message.id, message);
      if (live.current.size > 200) {
        const oldest = live.current.keys().next().value;
        if (oldest !== undefined) live.current.delete(oldest);
      }
    } else {
      if (isKnown) live.current.set(message.id, message);
      for (const changed of asking.current) changed.set(message.id, message);
    }
    const below = !follows.current && message.authorId !== me.id;
    setState((prev) => {
      if (event.kind === "MESSAGE_CREATED") {
        // One's own is told of twice: by the outbox and by the live stream.
        if (isKnown && prev.hasNewer) return prev;
        return withArrived(prev, message, below);
      }
      if (!prev.messages.some((m) => m.id === message.id)) return prev;
      return { ...prev, messages: upsert(prev.messages, message) };
    });
  });

  /** Changes a message on screen, from how it looks by then. */
  const change = useCallback(
    (messageId: string, to: (shown: ChatMessage) => ChatMessage) => {
      setState((prev) => {
        const shown = prev.messages.find((m) => m.id === messageId);
        return shown
          ? { ...prev, messages: upsert(prev.messages, to(shown)) }
          : prev;
      });
    },
    [],
  );
  const replace = useCallback(
    (message: ChatMessage) => change(message.id, () => message),
    [change],
  );
  /** The reader is at the end: nothing is new below any more. */
  const atEnd = useCallback(() => {
    setState((prev) =>
      prev.unseen > 0 && !prev.hasNewer ? { ...prev, unseen: 0 } : prev,
    );
  }, []);
  const clearHighlight = useCallback(() => {
    setState((prev) =>
      prev.highlightId ? { ...prev, highlightId: null } : prev,
    );
  }, []);

  // What isn't delivered yet shows after the rest.
  const unsent = useUnsent();
  const shown = useMemo(() => {
    const mine = unsent.filter(
      (m) =>
        m.channelId === channelId && !state.messages.some((s) => s.id === m.id),
    );
    return mine.length === 0
      ? state
      : { ...state, messages: [...state.messages, ...mine] };
  }, [state, unsent, channelId]);

  return {
    state: shown,
    /** Until the server answered: from here on some may be missing. */
    missedAfter:
      state.tookMs === null ? (pages.get(key)?.missedAfter ?? null) : null,
    refresh,
    loadLatest,
    loadOlder,
    loadNewer,
    jumpTo,
    change,
    replace,
    atEnd,
    clearHighlight,
  };
}

// ── typing ────────────────────────────────────────────────────────────────

export function useTyping(channelId: string | null): string[] {
  const { me } = useChat();
  const [typing, setTyping] = useState<
    Map<string, { name: string; until: number }>
  >(new Map());

  useChatEvents((event) => {
    if (!channelId || event.channelId !== channelId) return;
    if (event.kind === "TYPING" && event.user && event.user.userId !== me.id) {
      const user = event.user;
      setTyping((prev) =>
        new Map(prev).set(user.userId, {
          name: user.userName,
          until: Date.now() + 4500,
        }),
      );
    }
    if (event.kind === "MESSAGE_CREATED" && event.message) {
      const author = event.message.authorId;
      setTyping((prev) => {
        if (!prev.has(author)) return prev;
        const next = new Map(prev);
        next.delete(author);
        return next;
      });
    }
  });

  useEffect(() => {
    if (typing.size === 0) return;
    const timer = setInterval(() => {
      setTyping((prev) => {
        const now = Date.now();
        const next = new Map([...prev].filter(([, v]) => v.until > now));
        return next.size === prev.size ? prev : next;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [typing.size]);

  return [...typing.values()].map((v) => v.name);
}

// ── bots ──────────────────────────────────────────────────────────────────

/**
 * Keeps what is known of the chat's bots up to date while it is open. For the
 * screen that shows the chat, which knows what its reader can see.
 */
export function useBotUpkeep(state: ServerState): void {
  const { bots, features, serverId, me, hub } = useChat();
  // As one string, which stays the same when nothing about it changed.
  const seen = visibleChannels(state, me.id, false)
    .map((c) => c.id)
    .join("\n");
  const isAdmin = can(state, me.id, "ADMINISTRATOR");
  const hasAi = !!features?.bots;
  const hasServices = !!features?.outgoingWebhooks;
  useEffect(() => bots.follow(serverId), [bots, serverId]);
  useEffect(() => {
    if (!hasAi && !hasServices) return;
    void bots.look(serverId, {
      channelIds: seen ? seen.split("\n") : [],
      isAdmin,
      hasAi,
      hasServices,
    });
  }, [bots, serverId, seen, isAdmin, hasAi, hasServices]);
  useEffect(
    () =>
      hub.on((event) => {
        // Not everyone at the same moment.
        if (event.kind === "SERVER_UPDATED")
          bots.lookSoon(serverId, Math.random() * 1500);
      }),
    [bots, serverId, hub],
  );
}

/** The bots of the open chat, whoever answers for them. */
export function useBotsHere(): readonly KnownBot[] {
  const { bots, serverId } = useChat();
  return useSyncExternalStore(bots.subscribe, () => bots.of(serverId));
}

/** Whether it can't be told right now which services listen here. */
export function useIsUnsureOfBots(): boolean {
  const { bots, serverId } = useChat();
  return useSyncExternalStore(bots.subscribe, () => bots.isUnsure(serverId));
}

/** Those that somebody's service answers for in a channel; none without one. */
export function useServicesIn(channelId: string | null): ServiceBot[] {
  const here = useBotsHere();
  return useMemo(
    () => (channelId === null ? [] : servicesIn(here, channelId)),
    [here, channelId],
  );
}

/** Learns from messages on show who of their authors is a service. */
export function useMeetsBots(
  messages: Parameters<BotBook["meet"]>[0] | undefined,
): void {
  const { bots } = useChat();
  // Before they are painted, so that no badge changes in front of the reader.
  useLayoutEffect(() => {
    if (messages) bots.meet(messages);
  }, [bots, messages]);
}

/** What bots are doing in a channel, or in the whole chat without one. */
export function useBotWork(channelId: string | null): Work {
  const { works } = useChat();
  const all = useSyncExternalStore(works.subscribe, works.list);
  return useMemo(
    () =>
      channelId ? all.filter((work) => work.channelId === channelId) : all,
    [all, channelId],
  );
}

/** One's longer work: undefined until it is known, null once it is gone. */
export function useBotTask(id: string | null): BotTask | null | undefined {
  const { tasks } = useChat();
  return useSyncExternalStore(tasks.subscribe, () =>
    id === null ? null : tasks.of(id),
  );
}

/** The longer work that is under way in a channel, the oldest first. */
export function useTasksIn(channelId: string): Tasks {
  const { tasks, features, connected } = useChat();
  const has = !!features?.botTasks;
  // As it opens, and after a break, when something may have been missed.
  useEffect(() => {
    if (has && connected) void tasks.look(channelId);
  }, [tasks, has, connected, channelId]);
  return useSyncExternalStore(tasks.subscribe, () => tasks.under(channelId));
}

/** What went on in one, as far as someone here has opened it. */
export function useBotRoom(taskId: string): Room {
  const { rooms } = useChat();
  return useSyncExternalStore(rooms.subscribe, () => rooms.of(taskId));
}

/**
 * A change that a card shows: undefined until it is known, null once it is
 * gone, and false where the server knows of none.
 */
export function useBotChange(id: string): BotChange | null | undefined | false {
  const { changes, features } = useChat();
  // Null while the server hasn't said what it offers.
  const has = features && !!features.botChanges;
  useEffect(() => (has ? changes.draw(id) : undefined), [has, changes, id]);
  const change = useSyncExternalStore(changes.subscribe, () => changes.of(id));
  return has === false ? false : change;
}

/** What stands in a channel, or is proposed, as it is now. */
export function useJobs() {
  const { jobs: book } = useChat();
  const { jobs } = useSyncExternalStore(book.subscribe, book.now);
  return { book, jobs };
}

/** The same for a card, which looks for one job. */
export function useJob(id: string) {
  const { book, jobs } = useJobs();
  const job = book.find(id);
  // Only once it is known what stands, which is where most of them are.
  const isMissing = job === undefined && jobs !== null;
  useEffect(() => {
    if (isMissing) void book.look(id);
  }, [book, id, isMissing]);
  return { book, job };
}

// ── presence ──────────────────────────────────────────────────────────────

/** The list after news of one person; without a time they left. */
export function withPresence(
  people: PresenceUser[],
  person: PresenceUser,
): PresenceUser[] {
  const at = people.findIndex((p) => p.userId === person.userId);
  if (!person.lastSeen) return at < 0 ? people : people.toSpliced(at, 1);
  return at < 0 ? [...people, person] : people.with(at, person);
}

/**
 * The list known before, where nothing changed but when somebody was last
 * heard of: that changes with every beat, and shows nowhere.
 */
export function unlessSame(
  known: PresenceUser[],
  now: PresenceUser[],
): PresenceUser[] {
  const shown = (people: PresenceUser[]) =>
    JSON.stringify(people.map((p) => ({ ...p, lastSeen: "" })));
  return shown(known) === shown(now) ? known : now;
}

/** Who is online. A call reports for itself; see voice.ts. */
export function usePresence(): PresenceUser[] {
  const { api, me, serverId, features, connected } = useChat();
  const [users, setUsers] = useState<PresenceUser[]>([]);
  /** What was heard lately, for a list that was made before it. */
  const news = useRef<Array<{ at: number; person: PresenceUser }>>([]);
  // In use, this window keeps the person's phone quiet. A change is told at
  // once, by the effect below starting over.
  const active = useActive();
  const leavePath = features?.leavePath ?? null;
  // Where this window plays a sound, a notification needn't make another.
  const canChime = useCanChime();
  /** How often the browser's Back showed this page again. */
  const [returns, setReturns] = useState(0);

  useEffect(() => {
    let alive = true;
    const beat = async () => {
      const endpoint =
        canChime &&
        (await pushDevice.endpoint(api, serverId).catch(() => null));
      // The browser hides a page that closes, after the page said so. Were
      // that reported too, their phone would stay quiet for a while.
      if (!alive || thisWindow.isClosed()) return;
      const asked = Date.now();
      await api
        .heartbeat({
          serverId,
          userId: me.id,
          userName: me.name,
          avatarColor: me.color,
          windowId: thisWindow.id(),
          active,
          // Without notifications here, it still sounds here.
          chimes: canChime ? endpoint || "here" : null,
        })
        .then((list) => {
          if (!alive) return;
          news.current = news.current.filter((n) => n.at >= asked);
          const now = news.current
            .map((n) => n.person)
            .reduce(withPresence, list);
          setUsers((known) => unlessSame(known, now));
        })
        .catch(() => undefined);
    };
    void beat();
    const timer = setInterval(() => void beat(), 15_000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
    // Back after a break, both sides want to know at once.
  }, [
    api,
    serverId,
    me.id,
    me.name,
    me.color,
    active,
    canChime,
    connected,
    returns,
  ]);

  // Only on leaving: neither a new name nor what the server offers is that.
  const latest = useRef({ name: me.name, leavePath });
  useLayoutEffect(() => {
    latest.current = { name: me.name, leavePath };
  });
  useEffect(() => {
    const leave = () => {
      void api
        .heartbeat({
          serverId,
          userId: me.id,
          userName: latest.current.name,
          leaving: true,
          windowId: thisWindow.id(),
        })
        .catch(() => undefined);
    };
    // The page may be gone before the heartbeat is out; the beacon isn't lost.
    const close = () => {
      const { leavePath } = latest.current;
      thisWindow.close();
      if (leavePath) api.leave(leavePath, thisWindow.id());
      leave();
    };
    // The browser's Back may show the same page again.
    const open = () => {
      if (thisWindow.reopen()) setReturns((n) => n + 1);
    };
    window.addEventListener("pagehide", close);
    window.addEventListener("pageshow", open);
    return () => {
      window.removeEventListener("pagehide", close);
      window.removeEventListener("pageshow", open);
      leave();
    };
  }, [api, serverId, me.id]);

  useChatEvents((event) => {
    const person = event.user;
    if (event.kind !== "PRESENCE" || !person) return;
    news.current.push({ at: Date.now(), person });
    setUsers((people) => unlessSame(people, withPresence(people, person)));
  });

  return users;
}

// ── stats ─────────────────────────────────────────────────────────────────

/**
 * Counts of one channel, or of the whole server for null. While the page is
 * hidden, nobody asks.
 */
export function useStats(channelId: string | null, intervalMs: number) {
  const { api, serverId } = useChat();
  const [stats, setStats] = useState<ChatStats | null>(null);
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null);
  const open = useRef(channelId);
  useLayoutEffect(() => {
    open.current = channelId;
  }, [channelId]);

  const refresh = useCallback(() => {
    api
      .stats(serverId, channelId ?? undefined)
      .then((now) => {
        if (open.current === channelId) setStats(now);
      })
      .catch(() => undefined);
  }, [api, serverId, channelId]);

  useEffect(() => {
    refresh();
    const timer = setInterval(() => {
      if (!document.hidden) refresh();
    }, intervalMs);
    return () => {
      clearInterval(timer);
      if (pending.current) clearTimeout(pending.current);
      pending.current = null;
    };
  }, [refresh, intervalMs]);

  useChatEvents((event) => {
    if (document.hidden || event.kind !== "MESSAGE_CREATED") return;
    if (channelId !== null && event.channelId !== channelId) return;
    if (pending.current) return;
    pending.current = setTimeout(() => {
      pending.current = null;
      refresh();
    }, 1200);
  });

  return { stats, refresh };
}
