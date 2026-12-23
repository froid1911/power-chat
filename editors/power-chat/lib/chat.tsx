/**
 * Chat state for one open server: the live event stream, channel history,
 * presence, typing and stats.
 */
import { useActive } from "./active.js";
import { pushDevice } from "./push-browser.js";
import { useCanChime } from "./use-sound.js";
import { ProfilesProvider } from "./profiles.js";
import { createOutbox, type Unsent } from "./outbox.js";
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
import type {
  ChatApi,
  ChatEvent,
  ChatFeatures,
  ChatMessage,
  ChatStats,
  MessagePage,
  PresenceUser,
} from "./api.js";
import type { Me } from "./identity.js";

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
};

/** One outbox for the page: messages go out whichever channel is open. */
const outbox = createOutbox({
  getItem: (key) => localStorage.getItem(key),
  setItem: (key, value) => localStorage.setItem(key, value),
});

const ChatContext = createContext<ChatContextValue | null>(null);

export function ChatProvider({
  api,
  me,
  serverId,
  events,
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
  children: ReactNode;
}) {
  // The provider is keyed by server, so one hub per mount is one per server.
  const hub = useMemo(() => new EventHub(), []);
  // Every read and the live stream say who is looking, for private channels.
  const viewerApi = useMemo(() => api.forViewer(me.id), [api, me.id]);
  const [connected, setConnected] = useState(false);
  const [features, setFeatures] = useState<ChatFeatures | null>(null);
  useEffect(
    () =>
      events
        ? events((event) => hub.emit(event), setConnected)
        : viewerApi.events(serverId, (event) => hub.emit(event), setConnected),
    [viewerApi, serverId, hub, events],
  );
  useEffect(() => {
    let live = true;
    // Asked again with each new connection: the first try may have failed,
    // or Switchboard restarted with something switched on.
    void api
      .features()
      .then((f) => {
        if (live) setFeatures(f);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [api, connected]);
  const writer = `${viewerApi.graphqlBase}|${serverId}|${me.id}`;
  const line = useRef<{ wake: () => void } | null>(null);
  useEffect(() => {
    const connection = outbox.connect(
      writer,
      (message) => viewerApi.post(message),
      (message) =>
        // As if it came over the live stream, which may be down.
        hub.emit({
          kind: "MESSAGE_CREATED",
          serverId,
          channelId: message.channelId,
          messageId: message.id,
          message,
          at: message.createdAt,
        } as ChatEvent),
    );
    line.current = connection;
    window.addEventListener("online", connection.wake);
    return () => {
      window.removeEventListener("online", connection.wake);
      connection.stop();
      line.current = null;
    };
  }, [viewerApi, serverId, hub, writer]);
  useEffect(() => {
    if (connected) line.current?.wake();
  }, [connected]);
  const value = useMemo(
    () => ({ api: viewerApi, me, serverId, hub, connected, features, writer }),
    [viewerApi, me, serverId, hub, connected, features, writer],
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
        picturesPath={features?.picturesPath ?? null}
        signedIn={me.signedIn}
        onServerChange={onServerChange}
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

export function useChannel(channelId: string | null) {
  const { api, serverId, connected } = useChat();
  const [state, setState] = useState<ChannelState>(EMPTY);
  const stateRef = useRef(state);
  useLayoutEffect(() => {
    stateRef.current = state;
  }, [state]);
  const generation = useRef(0);
  const live = useRef(new Map<string, ChatMessage>());

  const loading = useRef<Attempt<MessagePage> | null>(null);

  /** Loads the latest page, trying until the Switchboard answers. */
  const start = useCallback(() => {
    if (!channelId) return;
    const gen = ++generation.current;
    loading.current?.stop();
    const attempt = keepTrying(
      () => api.messages({ serverId, channelId, limit: PAGE }),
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
        setState({
          ...EMPTY,
          loading: false,
          messages: withLive(page.messages, live.current),
          hasMore: page.hasMore,
          total: page.totalInChannel,
          tookMs: page.tookMs,
          catchingUp: page.catchingUp ?? false,
        });
      })
      .catch((error: Error) => {
        if (gen !== generation.current) return;
        setState({ ...EMPTY, loading: false, error: error.message });
      })
      .finally(() => {
        if (loading.current === attempt) loading.current = null;
      });
  }, [api, serverId, channelId]);

  const loadLatest = useCallback(() => {
    setState((s) => ({ ...EMPTY, loading: true, total: s.total }));
    start();
  }, [start]);

  // The view mounts once per channel, starting empty and loading.
  useEffect(() => {
    start();
    const wake = () => loading.current?.wake();
    window.addEventListener("online", wake);
    return () => {
      window.removeEventListener("online", wake);
      loading.current?.stop();
      loading.current = null;
    };
  }, [start]);

  /** Brings the channel up to date with what the server lists by now. */
  const refresh = useCallback(async () => {
    if (!channelId) return;
    const gen = generation.current;
    const page = await api.messages({ serverId, channelId, limit: PAGE });
    if (gen !== generation.current) return;
    setState((prev) => {
      const catchingUp = page.catchingUp ?? false;
      if (prev.hasNewer) return { ...prev, catchingUp };
      const { messages, gap } = catchUp(prev.messages, page.messages);
      const cut = messages.length > WINDOW;
      return {
        ...prev,
        messages: cut ? messages.slice(-WINDOW) : messages,
        hasMore:
          gap || prev.messages.length === 0
            ? page.hasMore
            : prev.hasMore || cut,
        total: page.totalInChannel,
        error: null,
        catchingUp,
      };
    });
  }, [api, serverId, channelId]);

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

  // The live stream is back after a break: load now what was still waiting,
  // or bring the channel up to date with what happened meanwhile.
  const wasConnected = useRef(false);
  useEffect(() => {
    if (!connected) return;
    const again = wasConnected.current;
    wasConnected.current = true;
    if (loading.current) {
      loading.current.wake();
      return;
    }
    if (!again || !channelId || stateRef.current.hasNewer) return;
    refresh().catch(() => {
      // Gone again: the next return tries once more.
    });
  }, [connected, channelId, refresh]);

  const loadOlder = useCallback(async () => {
    const s = stateRef.current;
    if (!channelId || s.loadingOlder || !s.hasMore) return;
    const oldest = s.messages.find((m) => !m.pending);
    if (!oldest) return;
    const gen = generation.current;
    setState((prev) => ({ ...prev, loadingOlder: true }));
    try {
      const page = await api.messages({
        serverId,
        channelId,
        before: cursorOf(oldest),
        limit: PAGE,
      });
      if (gen !== generation.current) return;
      setState((prev) => {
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
      setState((prev) => ({ ...prev, loadingOlder: false }));
    }
  }, [api, serverId, channelId]);

  const loadNewer = useCallback(async () => {
    const s = stateRef.current;
    if (!channelId || s.loadingNewer || !s.hasNewer) return;
    const newest = [...s.messages].reverse().find((m) => !m.pending);
    if (!newest) return;
    const gen = generation.current;
    setState((prev) => ({ ...prev, loadingNewer: true }));
    try {
      const page = await api.messages({
        serverId,
        channelId,
        after: cursorOf(newest),
        limit: PAGE,
      });
      if (gen !== generation.current) return;
      setState((prev) => {
        let messages = [...prev.messages, ...page.messages];
        if (!page.hasNewer) messages = withLive(messages, live.current);
        let hasMore = prev.hasMore;
        if (messages.length > WINDOW) {
          messages = messages.slice(messages.length - WINDOW);
          hasMore = true;
        }
        return {
          ...prev,
          messages,
          hasMore,
          hasNewer: page.hasNewer,
          loadingNewer: false,
          tookMs: page.tookMs,
          unseen: page.hasNewer ? prev.unseen : 0,
        };
      });
    } catch {
      setState((prev) => ({ ...prev, loadingNewer: false }));
    }
  }, [api, serverId, channelId]);

  const jumpTo = useCallback(
    async (messageId: string) => {
      const gen = ++generation.current;
      setState((s) => ({ ...s, loading: true }));
      try {
        const page = await api.around(serverId, messageId);
        if (gen !== generation.current) return;
        setState({
          ...EMPTY,
          loading: false,
          messages: page.messages,
          hasMore: page.hasMore,
          hasNewer: page.hasNewer,
          total: page.totalInChannel,
          tookMs: page.tookMs,
          highlightId: messageId,
        });
      } catch (error) {
        setState((s) => ({
          ...s,
          loading: false,
          error: (error as Error).message,
        }));
      }
    },
    [api, serverId],
  );

  useChatEvents((event) => {
    if (!channelId || event.channelId !== channelId || !event.message) return;
    const message = event.message;
    if (event.kind === "MESSAGE_CREATED") {
      live.current.set(message.id, message);
      if (live.current.size > 200) {
        const oldest = live.current.keys().next().value;
        if (oldest !== undefined) live.current.delete(oldest);
      }
    }
    setState((prev) => {
      if (event.kind === "MESSAGE_CREATED") {
        const known = prev.messages.some((m) => m.id === message.id);
        if (prev.hasNewer && !known) {
          return { ...prev, unseen: prev.unseen + 1, total: prev.total + 1 };
        }
        let messages = upsert(prev.messages, message);
        let hasMore = prev.hasMore;
        if (messages.length > WINDOW) {
          messages = messages.slice(messages.length - WINDOW);
          hasMore = true;
        }
        return {
          ...prev,
          messages,
          hasMore,
          total: known ? prev.total : prev.total + 1,
        };
      }
      if (!prev.messages.some((m) => m.id === message.id)) return prev;
      return { ...prev, messages: upsert(prev.messages, message) };
    });
  });

  const replace = useCallback((message: ChatMessage) => {
    setState((prev) => ({ ...prev, messages: upsert(prev.messages, message) }));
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
    loadLatest,
    loadOlder,
    loadNewer,
    jumpTo,
    replace,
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

// ── presence ──────────────────────────────────────────────────────────────

/** Tells this window apart from the person's other ones. */
const WINDOW_ID = crypto.randomUUID();

/** Who is online. A call reports for itself; see voice.ts. */
export function usePresence(): PresenceUser[] {
  const { api, me, serverId, features } = useChat();
  const [users, setUsers] = useState<PresenceUser[]>([]);
  // In use, this window keeps the person's phone quiet. A change is told at
  // once, by the effect below starting over.
  const active = useActive();
  const leavePath = features?.leavePath ?? null;
  // Where this window plays a sound, a notification needn't make another.
  const canChime = useCanChime();

  useEffect(() => {
    let alive = true;
    const beat = async () => {
      const chimes = canChime
        ? await pushDevice.endpoint(api, serverId).catch(() => null)
        : null;
      if (!alive) return;
      await api
        .heartbeat({
          serverId,
          userId: me.id,
          userName: me.name,
          avatarColor: me.color,
          windowId: WINDOW_ID,
          active,
          chimes,
        })
        .then((list) => alive && setUsers(list))
        .catch(() => undefined);
    };
    void beat();
    const timer = setInterval(() => void beat(), 15_000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [api, serverId, me.id, me.name, me.color, active, canChime]);

  useEffect(() => {
    const leave = () => {
      void api
        .heartbeat({
          serverId,
          userId: me.id,
          userName: me.name,
          leaving: true,
          windowId: WINDOW_ID,
        })
        .catch(() => undefined);
    };
    // The page may be gone before the heartbeat is out; the beacon isn't lost.
    const close = () => {
      if (leavePath) api.leave(leavePath, WINDOW_ID);
      leave();
    };
    window.addEventListener("pagehide", close);
    return () => {
      window.removeEventListener("pagehide", close);
      leave();
    };
  }, [api, serverId, me.id, me.name, leavePath]);

  useChatEvents((event) => {
    if (event.kind !== "PRESENCE") return;
    void api
      .presence(serverId)
      .then(setUsers)
      .catch(() => undefined);
  });

  return users;
}

// ── stats ─────────────────────────────────────────────────────────────────

export function useStats(channelId: string | null, intervalMs: number) {
  const { api, serverId } = useChat();
  const [stats, setStats] = useState<ChatStats | null>(null);
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null);

  const refresh = useCallback(() => {
    api
      .stats(serverId, channelId ?? undefined)
      .then(setStats)
      .catch(() => undefined);
  }, [api, serverId, channelId]);

  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, intervalMs);
    return () => clearInterval(timer);
  }, [refresh, intervalMs]);

  useChatEvents((event) => {
    if (event.kind !== "MESSAGE_CREATED") return;
    if (pending.current) return;
    pending.current = setTimeout(() => {
      pending.current = null;
      refresh();
    }, 1200);
  });

  return { stats, refresh };
}
