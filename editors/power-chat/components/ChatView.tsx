import { useRouter } from "@tanstack/react-router";
import { generateId } from "document-model";
import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from "react";
import type { Attachment, ChatMessage, ChatStats } from "../lib/api.js";
import type { InlineVideo } from "../lib/playback.js";
import { useBack, useBackInHand } from "../lib/back.js";
import { dateHere, zoneHere } from "../lib/bot-jobs.js";
import {
  useBotWork,
  useChannel,
  useChat,
  useOutbox,
  useMeetsBots,
  useServicesIn,
  useTasksIn,
  useTyping,
} from "../lib/chat.js";
import { useClock24h } from "../lib/clock.js";
import { count, dayKey, dayLabel, MeansSomeone } from "../lib/format.js";
import {
  followsEnd,
  watchSizes,
  cardAnchor,
  inSight,
  restoreRow,
  showsEnd,
} from "../lib/keep-place.js";
import { emptyOnceGone } from "../lib/let-go.js";
import { linkTo } from "../lib/links.js";
import { whomNamesMean } from "../lib/mentions.js";
import { forCopying, plainText } from "../lib/message-text.js";
import { useBotFaces, useFormerNames, useNames } from "../lib/profiles.js";
import { onPhone } from "../lib/on-phone.js";
import { mayPin } from "../lib/pins.js";
import { drivePathOf } from "../lib/push.js";
import { useFilesOverWindow } from "../lib/file-drag.js";
import { forgetPlace, placeLeft, placeWatch } from "../lib/return-place.js";
import { createTaps, withReaction } from "../lib/reactions.js";
import { TaskDeskContext, useTaskDesk } from "../lib/task-desk.js";
import { useTicking } from "../lib/ticking.js";
import { useUnsaved } from "../lib/unsaved.js";
import { replies } from "../lib/drafts.js";
import { useUploads } from "../lib/uploads.js";
import { MAY_BE_MISSING, useIndexStopped } from "../lib/use-index-stopped.js";
import { usePins } from "../lib/use-pins.js";
import { newestShown, type OnScreen } from "../lib/use-read-marks.js";
import {
  can,
  canPostIn,
  channelLevel,
  mentionsAll,
  nameColor,
  type Channel,
  type ServerState,
} from "../lib/server.js";
import { useRoomy } from "../lib/narrow.js";
import { plainError } from "../lib/plain-error.js";
import { picturesAround, type Viewed } from "../lib/viewed.js";
import { isSameSender } from "../lib/webhooks.js";
import { useWide } from "../lib/wide.js";
import { BotHint } from "./BotHint.js";
import { waitingAt } from "./BotsWaiting.js";
import { BotWorkLine } from "./BotWorkLine.js";
import { ChannelIcon } from "./ChannelIcon.js";
import { Composer } from "./Composer.js";
import { rememberEmoji } from "./EmojiPicker.js";
import { HereHint } from "./HereHint.js";
import {
  ArrowDownIcon,
  BellIcon,
  BellOffIcon,
  BoltIcon,
  CloseIcon,
  SearchIcon,
  ShieldIcon,
  UsersIcon,
} from "./icons.js";
import { ChannelJobs } from "./JobsButton.js";
import { MenuButton } from "./MenuButton.js";
import { OpenPicture } from "./MessageFiles.js";
import { MessageItem, type MessageActions } from "./MessageItem.js";
import { BotTaskRoom, PictureViewer } from "./parts.js";
import { PinnedMessages } from "./Pins.js";
import { KnownPeople } from "./Reactions.js";
import {
  Avatar,
  DangerButton,
  GhostButton,
  IconButton,
  Modal,
  AuthorBadge,
} from "./ui.js";
import { Shield } from "./Shield.js";
import { TaskAsks } from "./TaskAsks.js";

const GROUP_MS = 7 * 60_000;
/** Reactions that the server hasn't answered yet. */
const tapped = createTaps();

export function ChatView({
  state,
  channel,
  stats,
  membersOpen,
  scaleOpen,
  jumpRequest,
  onJumpHandled,
  onToggleMembers,
  onToggleScale,
  onSearch,
  notify,
  onPageTime,
  onOpenAccess,
  onOpenNav,
  silenced,
  offHere = false,
  onOpenNotifications,
  notice,
  talk,
  taskId,
  onTask,
  onForward,
  onShown,
}: {
  state: ServerState;
  channel: Channel;
  stats: ChatStats | null;
  membersOpen: boolean;
  scaleOpen: boolean;
  jumpRequest: string | null;
  onJumpHandled: () => void;
  onToggleMembers: () => void;
  onToggleScale: () => void;
  onSearch: (query: string) => void;
  /** Tells the reader what went wrong, or with `good` what went well. */
  notify: (text: string, good?: boolean) => void;
  onPageTime?: (ms: number) => void;
  onOpenAccess?: (channel: Channel) => void;
  /** Opens the channel list, which is a drawer on a phone. */
  onOpenNav?: () => void;
  /** This channel, or its server, is muted for the person looking. */
  silenced: boolean;
  /** Notifications are off in this browser, or it blocks them. */
  offHere?: boolean;
  onOpenNotifications: () => void;
  /** Something to tell or ask, under the header. */
  notice?: ReactNode;
  /** Set for a conversation, which has no channel's trimmings. */
  talk?: {
    note: string;
    /** Buttons for its header. */
    actions: ReactNode;
    /** A call that rings or runs, under the header. */
    call: ReactNode;
    welcome: string;
    /** Why nobody can write now. */
    closed: string | null;
    /** The other one, where there are two. */
    withId: string | null;
  };
  /** The longer work of a bot whose room is open. */
  taskId: string | null;
  onTask: (taskId: string | null) => void;
  /** Opens the forward dialog for a message. */
  onForward?: (message: ChatMessage) => void;
  /** Told what shows, whenever that changes; null while nothing does yet. */
  onShown: (shown: OnScreen | null) => void;
}) {
  const label = talk ? channel.name : `#${channel.name}`;
  const { api, me, serverId, features, writer, works } = useChat();
  // Files for the next message, from the + button, a paste or a drop.
  const uploads = useUploads(serverId, features, notify, api.graphqlBase);
  const filesOver = useFilesOverWindow();
  const outbox = useOutbox();
  const stick = useRef(true);
  const {
    state: view,
    missedAfter,
    refresh,
    loadOlder,
    loadNewer,
    loadLatest,
    jumpTo,
    clearHighlight,
    change,
    replace,
    atEnd,
  } = useChannel(channel.id, stick);
  const typing = useTyping(channel.id);
  const chatKey = `${writer}|${channel.id}`;
  const [replyTo, setReplyTo] = useState(() => replies.get(chatKey));
  useEffect(() => replies.set(chatKey, replyTo), [chatKey, replyTo]);
  useUnsaved(replyTo !== null, "reply");
  const [confirmDelete, setConfirmDelete] = useState<ChatMessage | null>(null);
  const [search, setSearch] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  useBackInHand(searchOpen, () => setSearchOpen(false));
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  /** How far down it was the last time it followed the newest message. */
  const followedTo = useRef(0);
  const anchor = useRef<{ id: string; offset: number; card?: boolean } | null>(
    null,
  );
  const router = useRouter();
  /** Back from a source in another app: where they had been in this chat. */
  const [left] = useState(() => {
    const place = placeLeft(router.history);
    return place?.chat === channel.id ? place : null;
  });
  const returnTo = useRef(left);
  useLayoutEffect(() => {
    if (!left) return;
    stick.current = false;
    anchor.current = { id: `msg-${left.messageId}`, offset: left.offset };
  }, [left]);
  useEffect(() => {
    const wanted = returnTo.current;
    // Further up than what is loaded first, or nothing is loaded yet.
    if (wanted)
      void jumpTo(wanted.messageId, false).then((problem) => {
        if (!problem) return;
        returnTo.current = null;
        stick.current = true;
      });
    // Once: whoever goes to another channel and back is not sent there again.
    forgetPlace(router.history);
  }, [jumpTo, router]);

  useEffect(() => {
    if (view.tookMs !== null) onPageTime?.(view.tookMs);
  }, [view.tookMs, onPageTime]);

  // Remembered messages are seen as well, before the server answers.
  const shows =
    view.tookMs !== null ||
    (view.messages.length > 0 && !view.loading && !view.error);
  const [newest, seenTo] = useMemo(() => {
    const sure = view.messages.filter(
      (m) => missedAfter === null || m.createdAt <= missedAfter,
    );
    return [newestShown(sure, me.id), newestShown(sure, null)];
  }, [view.messages, missedAfter, me.id]);
  const isWhole = !view.hasNewer && missedAfter === null;
  useEffect(() => {
    onShown(
      shows
        ? { id: channel.id, upTo: newest, seenTo, atEnd: isWhole, refresh }
        : null,
    );
  }, [onShown, shows, channel.id, newest, seenTo, isWhole, refresh]);

  const jump = useCallback(
    async (messageId: string) => {
      const stuck = stick.current;
      stick.current = false;
      const problem = await jumpTo(messageId);
      if (!problem) return;
      stick.current = stuck;
      notify(problem);
    },
    [jumpTo, notify],
  );
  // Asked for once: the parent's callbacks change with every render of it.
  const jumpDone = useRef(onJumpHandled);
  useLayoutEffect(() => {
    jumpDone.current = onJumpHandled;
  });
  useEffect(() => {
    if (jumpRequest) void jump(jumpRequest).then(() => jumpDone.current());
  }, [jumpRequest, jump]);

  const { highlightId } = view;
  const captureAnchor = useCallback(() => {
    const container = scrollRef.current;
    if (!container || returnTo.current) return;
    const top = container.getBoundingClientRect().top;
    // The one that was just jumped to, or whichever is the first to be seen.
    const items = container.querySelectorAll<HTMLElement>(
      highlightId ? `[id="msg-${CSS.escape(highlightId)}"]` : "[id^='msg-']",
    );
    for (const el of items) {
      const rect = el.getBoundingClientRect();
      if (rect.bottom > top + 8) {
        anchor.current = { id: el.id, offset: rect.top - top };
        return;
      }
    }
  }, [highlightId]);
  useEffect(
    () =>
      placeWatch.listen(() => {
        captureAnchor();
        const { current } = anchor;
        return (
          current && {
            chat: channel.id,
            messageId: current.id.replace(/^msg-/, ""),
            offset: current.offset,
          }
        );
      }),
    [captureAnchor, channel.id],
  );

  const onScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const fromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const follows = followsEnd(
      { fromEnd: fromBottom, top: el.scrollTop },
      { followed: stick.current, top: followedTo.current },
    );
    stick.current = follows && !view.hasNewer;
    if (follows) {
      followedTo.current = el.scrollTop;
      atEnd();
    }
    captureAnchor();
    if (el.scrollTop < 600 && view.hasMore && !view.loadingOlder)
      void loadOlder();
    if (fromBottom < 600 && view.hasNewer && !view.loadingNewer)
      void loadNewer();
  }, [
    atEnd,
    captureAnchor,
    view.hasMore,
    view.hasNewer,
    view.loadingOlder,
    view.loadingNewer,
    loadOlder,
    loadNewer,
  ]);

  /** The newest message stays in sight, or else what one was looking at. */
  const keepPlace = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (stick.current && !view.hasNewer) {
      el.scrollTop = el.scrollHeight;
      followedTo.current = el.scrollTop;
      atEnd();
      return;
    }
    const a = anchor.current;
    const target = a && document.getElementById(a.id);
    if (target)
      restoreRow(el, target, a.card ? inSight(el, target, a.offset) : a.offset);
    if (view.hasNewer || !showsEnd(el)) return;
    // Folding the last card can bring the end back without a scroll event.
    if (target && a.card) {
      stick.current = true;
      followedTo.current = el.scrollTop;
    }
    atEnd();
  }, [atEnd, view.hasNewer]);

  useLayoutEffect(() => {
    if (highlightId) {
      const target = document.getElementById(`msg-${highlightId}`);
      if (target) {
        target.scrollIntoView({ block: "center" });
        captureAnchor();
        if (scrollRef.current && showsEnd(scrollRef.current)) atEnd();
        const timer = setTimeout(clearHighlight, 1800);
        return () => clearTimeout(timer);
      }
    }
    keepPlace();
    const wanted = returnTo.current;
    if (!view.messages.some((m) => m.id === wanted?.messageId)) return;
    // Back where they were. At the end, it follows what is new again.
    returnTo.current = null;
    onScroll();
  }, [
    view.messages,
    highlightId,
    atEnd,
    keepPlace,
    captureAnchor,
    clearHighlight,
    onScroll,
  ]);

  useLayoutEffect(() => {
    const box = scrollRef.current;
    return () => {
      if (box) emptyOnceGone(box);
    };
  }, []);

  useEffect(() => {
    const box = scrollRef.current;
    const list = contentRef.current;
    if (!box || !list) return;
    let height = box.clientHeight;
    return watchSizes({ box, list }, () => {
      const field =
        box.clientHeight < height &&
        onPhone() &&
        list.querySelector("textarea:focus");
      const { top } = box.getBoundingClientRect();
      const at = field ? field.getBoundingClientRect() : null;
      const seen = !!at && at.bottom > top && at.top < top + height;
      height = box.clientHeight;
      keepPlace();
      // A phone's keyboard came for a message that is being changed. Whoever
      // scrolled away from it stays where they read.
      if (field && seen) field.scrollIntoView({ block: "nearest" });
    });
  }, [keepPlace]);
  // A step back in the history, as when a picture is closed, puts every list
  // where it was before, though new messages may have come since.
  useEffect(
    () => router.subscribe("onRendered", keepPlace),
    [router, keepPlace],
  );

  /** The picture over the whole screen, and what opened it. */
  const [viewed, setViewed] = useState<{
    picture: Viewed;
    from: HTMLElement;
    inline?: InlineVideo;
  } | null>(null);
  const openPicture = useCallback(
    (
      message: ChatMessage,
      file: Attachment,
      from: HTMLElement,
      inline?: InlineVideo,
    ) => setViewed({ picture: { message, file }, from, inline }),
    [],
  );
  const closePicture = useCallback(() => setViewed(null), []);
  const looking = viewed !== null;
  const gallery = useMemo(
    () => viewed && picturesAround(view.messages, viewed.picture),
    [viewed, view.messages],
  );
  // Its message was deleted.
  if (viewed && !gallery) setViewed(null);
  useBack(looking, closePicture);

  const level = channelLevel(state, me.id, channel);
  // Who an @mention can name: whoever can see this channel, except you.
  const mentionable = useMemo(
    () =>
      state.members
        .filter(
          (m) =>
            m.id !== me.id && channelLevel(state, m.id, channel) !== "NONE",
        )
        .map((m) => ({
          id: m.id,
          name: m.name,
          avatarColor: m.avatarColor ?? null,
          roleColor: nameColor(state, m.id),
        })),
    [state, channel, me.id],
  );
  const services = useServicesIn(talk ? null : channel.id);
  useMeetsBots(view.messages);
  const nameOf = useNames();
  const working = useBotWork(channel.id);
  const waiting = useMemo(() => waitingAt(working), [working]);
  const faces = useBotFaces();
  const botName = (id: string) =>
    faces.get(id)?.name ??
    state.members.find((m) => m.id === id)?.name ??
    "The bot";
  const former = useFormerNames();
  const is24h = useClock24h();
  // Messages say "Today at", in this device's time zone.
  const today = useTicking(true, () => `${dateHere()} ${zoneHere()}`);
  const [wide] = useWide();
  const who = useMemo(
    () => ({
      name: me.name,
      former,
      others: state.members.filter((m) => m.id !== me.id).map((m) => m.name),
    }),
    [me.id, me.name, former, state.members],
  );
  const mayMentionAll = useMemo(() => mentionsAll(state), [state]);
  const whoNamed = useMemo(() => ({ ...who, all: false }), [who]);
  const whoFor = (authorId: string) =>
    mayMentionAll(authorId) ? who : whoNamed;
  // Whom an @name in a message could mean: members by the name they have here
  // or show, services by their word, and those who wrote what is on show, who
  // may have left or been called something else then.
  const meansAnyone = useMemo(
    () =>
      whomNamesMean(
        [
          me.name,
          ...former,
          ...state.members.flatMap((m) => [m.name, nameOf(m.id, m.name)]),
          ...view.messages.map((m) => m.authorName),
        ],
        services.flatMap(({ handle }) => handle ?? []),
      ),
    [me.name, former, state.members, nameOf, view.messages, services],
  );
  const recentAuthors = useMemo(
    () => [
      ...new Set(
        view.messages
          .slice(-80)
          .reverse()
          .map((m) => m.authorId),
      ),
    ],
    [view.messages],
  );
  // Looked up when someone asks, so that news redraws no message.
  const around = useRef({ members: state.members, messages: view.messages });
  useLayoutEffect(() => {
    around.current = { members: state.members, messages: view.messages };
  });
  const knownPerson = useCallback((id: string) => {
    const { members, messages } = around.current;
    const member = members.find((m) => m.id === id);
    if (member) return { id, name: member.name, color: member.avatarColor };
    const wrote = messages.find((m) => m.authorId === id);
    return wrote && { id, name: wrote.authorName, color: wrote.authorColor };
  }, []);
  const canPost = canPostIn(state, me.id, channel);
  const canModerate = can(state, me.id, "MANAGE_MESSAGES") || level === "ADMIN";
  const isMember = state.members.some((m) => m.id === me.id);
  const disabledReason = !isMember
    ? "Joining the server…"
    : canPost
      ? (talk?.closed ?? null)
      : channel.private
        ? `You can read #${channel.name} but can't post here`
        : channel.kind === "ANNOUNCEMENT"
          ? `Only moderators post in #${channel.name}`
          : `You can't post in #${channel.name}`;

  // Longer work of bots: its cards, the room at the side, and the line over
  // the box for whom they ask.
  const roomCovers = !useRoomy() && taskId !== null;
  const desk = useTaskDesk({
    openId: taskId,
    onOpen: onTask,
    canStop: !talk && canModerate,
    isAdmin: !talk && can(state, me.id, "ADMINISTRATOR"),
    canPost: disabledReason === null,
    notify,
  });
  const closeRoom = useCallback(() => onTask(null), [onTask]);
  const asking = useTasksIn(channel.id).filter(
    (task) =>
      task.state === "ASKING" && desk.isMine(task) && task.id !== taskId,
  );
  const colorOf = useCallback(
    (id: string) => knownPerson(id)?.color ?? null,
    [knownPerson],
  );

  // Keyboard access to messages: the list is one tab stop, the arrow keys
  // pick a message, and Enter, the menu key or Shift+F10 open its menu.
  const [activeId, setActiveId] = useState<string | null>(null);
  const [listFocused, setListFocused] = useState(false);
  const rowOf = (id: string | null) =>
    id
      ? scrollRef.current?.querySelector<HTMLElement>(
          `[data-message-id="${CSS.escape(id)}"]`,
        )
      : null;
  /** On from this message with the arrow keys. */
  const goOnFrom = useCallback((messageId: string) => {
    setActiveId(messageId);
    scrollRef.current?.focus({ preventScroll: true });
  }, []);
  const openActiveMenu = () => {
    const row = rowOf(activeId);
    if (!row) return;
    const rect = row.getBoundingClientRect();
    row.dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        button: 0,
        clientX: rect.left,
        clientY: rect.top,
      }),
    );
  };
  const onListKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const list = e.currentTarget;
    const target = e.target as HTMLElement;
    const onList = target === list;
    // Typing, the open menu and the picker keep their own keys.
    if (
      !onList &&
      target.closest("textarea, input, [role=menu], [role=dialog]")
    )
      return;
    const ids = view.messages.map((m) => m.id);
    if (ids.length === 0) return;
    if (
      onList &&
      (e.key === "Enter" ||
        e.key === "ContextMenu" ||
        (e.key === "F10" && e.shiftKey))
    ) {
      e.preventDefault();
      openActiveMenu();
      return;
    }
    if (onList && e.key === "Escape") {
      setActiveId(null);
      return;
    }
    // From a reply link or reaction inside a message, the arrows start at
    // that message.
    const from = onList
      ? activeId
      : (target.closest<HTMLElement>("[data-message-id]")?.dataset.messageId ??
        activeId);
    const at = from ? ids.indexOf(from) : -1;
    const next =
      e.key === "ArrowUp"
        ? at === -1
          ? ids.length - 1
          : Math.max(0, at - 1)
        : e.key === "ArrowDown"
          ? at === -1
            ? ids.length - 1
            : Math.min(ids.length - 1, at + 1)
          : e.key === "Home"
            ? 0
            : e.key === "End"
              ? ids.length - 1
              : null;
    if (next === null) return;
    e.preventDefault();
    if (!onList) list.focus({ preventScroll: true });
    setActiveId(ids[next]);
    rowOf(ids[next])?.scrollIntoView({ block: "nearest" });
  };

  const copy = useCallback(
    (text: string | Blob, done: string) => {
      const plain = new Blob([text], { type: "text/plain" });
      (typeof text === "string"
        ? navigator.clipboard.writeText(text)
        : navigator.clipboard.write([
            new ClipboardItem({ [plain.type]: plain }),
          ])
      )
        .then(() => notify(done, true))
        .catch(() => notify("The browser didn't allow copying"));
    },
    [notify],
  );
  const isTalk = talk !== undefined;
  const pins = usePins(channel.id, !view.loading, notify);
  // Null on an older Switchboard, which has none.
  const canPin = pins.pins !== null && mayPin(state, me.id, isTalk);
  const { setPin } = pins;
  // The latest one, read when it is used: the page gives a new one each time
  // it is drawn, and new actions draw every message again.
  const forward = useRef(onForward);
  useEffect(() => {
    forward.current = onForward;
  });
  const canForward = !!onForward;
  const actions: MessageActions = useMemo(
    () => ({
      onReply: (message) => setReplyTo(message),
      onForward: canForward
        ? (message) => forward.current?.(message)
        : undefined,
      onRetry: outbox.retry,
      onDiscard: outbox.discard,
      onReact: (message, emoji, add) => {
        if (add) rememberEmoji(emoji);
        // Show it at once; the server's answer replaces it, a refusal undoes it.
        replace(withReaction(message, emoji, me.id, add));
        const answered = tapped(message.id, emoji, add);
        const place = message.reactions.findIndex((r) => r.emoji === emoji);
        api
          .react(serverId, message.id, emoji, me.id, add)
          .then((stored) => {
            answered(true);
            replace(stored);
          })
          .catch((e: Error) => {
            const isThere = answered(false);
            // Only the reaction: the message may have changed meanwhile.
            change(message.id, (now) =>
              isThere === null
                ? now
                : withReaction(now, emoji, me.id, isThere, place),
            );
            notify(plainError(e, "save your reaction"));
          });
      },
      onEdit: async (message, content) => {
        try {
          replace(await api.edit(serverId, message.id, content, me.id));
          return true;
        } catch (e) {
          notify(plainError(e, "save your change"));
          return false;
        }
      },
      onDelete: (message, skipConfirm) => {
        if (!skipConfirm) {
          setConfirmDelete(message);
          return;
        }
        api
          .remove(serverId, message.id, me.id)
          .then(replace)
          .catch((e: Error) => notify(plainError(e, "delete this message")));
      },
      onJump: (messageId) => void jump(messageId),
      onCopy: (message) =>
        copy(forCopying(message.content), "Copied to the clipboard"),
      onCopyHtml: (html) => copy(html, "HTML copied to the clipboard"),
      onCopyLink: (message) => {
        const drivePath = drivePathOf(window.location.pathname);
        if (!drivePath) return;
        const link = linkTo({
          drivePath,
          kind: isTalk ? "dm" : "channel",
          id: channel.id,
          messageId: message.id,
        });
        copy(window.location.origin + link, "Link copied");
      },
      onPin: setPin,
      onKeysBack: goOnFrom,
    }),
    [
      api,
      serverId,
      me.id,
      change,
      replace,
      jump,
      copy,
      notify,
      outbox,
      isTalk,
      channel.id,
      setPin,
      canForward,
      goOnFrom,
    ],
  );

  const send = (
    content: string,
    attachments: Attachment[] = [],
    later = false,
  ) => {
    const id = generateId();
    const reply = replyTo;
    const optimistic: ChatMessage = {
      id,
      serverId,
      channelId: channel.id,
      bucketId: "",
      authorId: me.id,
      authorName: me.name,
      authorColor: me.color,
      content,
      createdAt: new Date().toISOString(),
      editedAt: null,
      deleted: false,
      replyToId: reply?.id ?? null,
      reply: reply
        ? {
            id: reply.id,
            authorId: reply.authorId,
            authorName: nameOf(reply.authorId, reply.authorName),
            authorColor: reply.authorColor,
            content: plainText(reply.content),
            deleted: reply.deleted,
            attachmentCount: reply.attachments.length,
          }
        : null,
      reactions: [],
      attachments,
    };
    setReplyTo(null);
    // Whoever reads further up by then stays there.
    if (!later) {
      if (view.hasNewer) loadLatest();
      stick.current = true;
    }
    outbox.send(optimistic);
  };

  const buckets = useMemo(
    () =>
      [...(stats?.recentBuckets ?? [])]
        .filter((b) => b.channelId === channel.id)
        .sort((a, b) => a.sequence - b.sequence),
    [stats, channel.id],
  );
  const channelStats = stats?.channels.find((c) => c.channelId === channel.id);
  const showJump = view.hasNewer || view.unseen > 0;
  const pinned = pins.pins && (
    <PinnedMessages
      pins={pins.pins}
      failed={pins.failed}
      book={pins.book}
      whoFor={whoFor}
      is24h={is24h}
      canPin={canPin}
      onUnpin={(message) => setPin(message, false)}
      onJump={(messageId, byKeyboard) => {
        void jump(messageId);
        if (byKeyboard) goOnFrom(messageId);
      }}
    />
  );

  const jobs = (
    <ChannelJobs
      channelId={channel.id}
      notify={notify}
      onJump={(messageId) => void jump(messageId)}
      onLastGone={() => scrollRef.current?.focus({ preventScroll: true })}
    />
  );

  const chat = (
    <section
      className="relative flex min-w-0 flex-1 flex-col bg-[var(--pc-chat)]"
      aria-label={label}
      // What is written here stays, and nobody tabs into what is covered.
      inert={roomCovers || undefined}
    >
      <header className="@container relative h-14 shrink-0 border-b border-black/25">
        <div className="flex h-full items-center gap-3 px-4 @max-[640px]:gap-1.5! @max-[640px]:px-2! @max-[360px]:gap-0.5!">
          {onOpenNav && <MenuButton onClick={onOpenNav} />}
          {/* On the smallest phones its name needs the room more. */}
          <span
            className={`text-[var(--pc-text-3)] ${channel.private ? "" : "@max-[360px]:hidden!"}`}
          >
            {talk ? (
              <UsersIcon size={22} />
            ) : (
              <ChannelIcon channel={channel} size={22} />
            )}
          </span>
          <h1 className="min-w-0 shrink truncate text-[16px] font-semibold @min-[640px]:shrink-0!">
            {channel.name}
          </h1>
          {talk?.withId && <AuthorBadge authorId={talk.withId} />}
          {channel.topic && (
            <>
              <span className="h-6 w-px shrink-0 bg-[var(--pc-line)] max-md:hidden!" />
              <p
                className="min-w-0 flex-1 truncate text-[14px] text-[var(--pc-text-2)] max-md:hidden!"
                title={channel.topic}
              >
                {channel.topic}
              </p>
            </>
          )}
          {talk && (
            <span className="min-w-0 truncate font-mono text-[12px] text-[var(--pc-text-3)] max-md:hidden!">
              {talk.note}
            </span>
          )}
          <div className={channel.topic ? "flex-1 md:hidden!" : "flex-1"} />
          {talk && jobs}
          {talk && pinned}
          {talk?.actions}
          {!talk && jobs}
          {level === "ADMIN" && onOpenAccess && (
            <IconButton
              label="Channel access"
              onClick={() => onOpenAccess(channel)}
            >
              <ShieldIcon size={20} />
            </IconButton>
          )}
          {!talk && (
            <>
              <IconButton
                label={
                  silenced
                    ? "Notifications (muted)"
                    : offHere
                      ? "Notifications (off in this browser)"
                      : "Notifications"
                }
                onClick={onOpenNotifications}
                data-notifications-bell
              >
                {silenced || offHere ? (
                  <BellOffIcon size={20} />
                ) : (
                  <BellIcon size={20} />
                )}
              </IconButton>
              {pinned}
              <IconButton
                label="Scale Lab"
                active={scaleOpen}
                onClick={onToggleScale}
                className="@max-[640px]:hidden!"
              >
                <BoltIcon
                  size={20}
                  className={scaleOpen ? "text-[var(--pc-amber)]" : ""}
                />
              </IconButton>
              <IconButton
                label={membersOpen ? "Hide members" : "Show members"}
                active={membersOpen}
                onClick={onToggleMembers}
              >
                <UsersIcon size={20} />
              </IconButton>
            </>
          )}
          <IconButton
            label="Search messages"
            onClick={() => setSearchOpen(true)}
            className="@min-[640px]:hidden!"
          >
            <SearchIcon size={20} />
          </IconButton>
          <SearchBox
            value={search}
            onChange={setSearch}
            onSearch={onSearch}
            className="@max-[640px]:hidden!"
            inputClassName="w-[168px] transition-[width] focus:w-[260px]"
          />
          {searchOpen && (
            // A narrow header has no room for the box: it takes the header's place
            <div className="absolute inset-0 z-10 flex items-center gap-1.5 bg-[var(--pc-chat)] px-2 @min-[640px]:hidden!">
              <SearchBox
                value={search}
                onChange={setSearch}
                onSearch={(query) => {
                  setSearchOpen(false);
                  onSearch(query);
                }}
                onEscape={() => setSearchOpen(false)}
                autoFocus
                className="min-w-0 flex-1"
                inputClassName="h-10! w-full text-base!"
              />
              <IconButton
                label="Close search"
                onClick={() => setSearchOpen(false)}
              >
                <CloseIcon size={20} />
              </IconButton>
            </div>
          )}
        </div>
      </header>

      {talk?.call}
      {notice}
      {!talk && level === "ADMIN" && (
        <button
          type="button"
          onClick={onToggleScale}
          className="group flex shrink-0 items-center gap-3 border-b border-black/20 bg-[#241f34] px-4 py-1.5 text-left max-md:hidden!"
          title="Open the Scale Lab"
        >
          <div
            className="flex min-w-0 flex-1 items-center gap-[3px]"
            aria-hidden="true"
          >
            {buckets.length === 0 && <div className="pc-bucket" />}
            {buckets.map((bucket) => (
              <div
                key={bucket.id}
                className="pc-bucket"
                data-open={!bucket.sealed}
                title={`Bucket ${bucket.sequence}: ${bucket.messageCount} of ${bucket.capacity}`}
              >
                <span
                  style={{
                    width: `${Math.min(100, (bucket.messageCount / bucket.capacity) * 100)}%`,
                  }}
                />
              </div>
            ))}
          </div>
          <span className="shrink-0 text-[12.5px] tabular-nums text-[var(--pc-text-2)] group-hover:text-[var(--pc-text)]!">
            {count(view.total || channelStats?.messages || 0, "message")} in{" "}
            {count(channelStats?.buckets ?? 0, "document")}
            {view.tookMs !== null && (
              <span className="ml-2 text-[var(--pc-amber)]">
                page in {view.tookMs.toFixed(1)} ms
              </span>
            )}
          </span>
        </button>
      )}

      <div className="relative min-h-0 flex-1">
        <div
          ref={scrollRef}
          onScroll={onScroll}
          tabIndex={0}
          data-message-list
          onClickCapture={(e) => {
            const place = cardAnchor(e.currentTarget, e.target as Element);
            if (!place) return;
            stick.current = false;
            anchor.current = place;
          }}
          aria-label={`Messages in ${label}. Arrow keys pick a message, Enter opens its actions.`}
          onFocus={(e) => {
            if (e.target === e.currentTarget) setListFocused(true);
          }}
          onBlur={() => setListFocused(false)}
          onKeyDown={onListKey}
          onContextMenu={(e) => {
            // The menu key on the list itself opens the picked message's menu.
            if (e.target !== e.currentTarget) return;
            e.preventDefault();
            openActiveMenu();
          }}
          className="pc-scroll absolute inset-0 overflow-x-hidden overflow-y-auto pb-4 outline-none focus-visible:shadow-[inset_0_0_0_2px_rgba(255,181,71,0.35)]"
        >
          <div ref={contentRef}>
            {!view.hasMore && !view.loading && !view.error && (
              <div className="px-4 pb-2 pt-10">
                <div className="mb-3 flex h-16 w-16 items-center justify-center rounded-full bg-[var(--pc-raised)] text-[var(--pc-text)]">
                  {talk ? (
                    <UsersIcon size={34} />
                  ) : (
                    <ChannelIcon channel={channel} size={34} />
                  )}
                </div>
                <h2 className="pc-display text-[26px] font-semibold">
                  {talk ? channel.name : `Welcome to ${label}`}
                </h2>
                <p className="mt-1 text-[15px] text-[var(--pc-text-2)]">
                  {talk ? talk.welcome : `This is the start of ${label}.`}
                </p>
              </div>
            )}
            {view.loadingOlder && <SkeletonRows />}
            {view.loading && view.messages.length === 0 && (
              <SkeletonRows count={8} />
            )}
            {view.loading && view.retrying && (
              <p
                role="status"
                className="m-4 rounded-lg border border-[var(--pc-line)] p-3 text-sm text-[var(--pc-text-2)]"
              >
                We can't load your messages right now. Trying again…
              </p>
            )}
            {view.error && (
              <p className="m-4 rounded-lg border border-[var(--pc-danger)]/40 p-3 text-sm text-[var(--pc-danger)]">
                {view.error}{" "}
                <GhostButton
                  onClick={() => {
                    // The button goes, and the keyboard would be nowhere.
                    scrollRef.current?.focus();
                    loadLatest();
                  }}
                >
                  Try again
                </GhostButton>
              </p>
            )}
            <KnownPeople.Provider value={knownPerson}>
              <OpenPicture.Provider value={openPicture}>
                {view.messages.map((message, index) => {
                  const previous = view.messages[index - 1];
                  const newDay =
                    !previous ||
                    dayKey(previous.createdAt) !== dayKey(message.createdAt);
                  const grouped =
                    !!previous &&
                    !newDay &&
                    isSameSender(previous, message) &&
                    !message.replyToId &&
                    Date.parse(message.createdAt) -
                      Date.parse(previous.createdAt) <
                      GROUP_MS;
                  return (
                    <Fragment key={message.id}>
                      {newDay && (
                        <div
                          className="mx-4 mb-1 mt-6 flex items-center gap-2 text-[12px] font-semibold text-[var(--pc-text-3)]"
                          role="separator"
                        >
                          <span className="h-px flex-1 bg-[var(--pc-line)]" />
                          {dayLabel(message.createdAt)}
                          <span className="h-px flex-1 bg-[var(--pc-line)]" />
                        </div>
                      )}
                      <Shield
                        instead={
                          <p className="px-4 py-1 text-[14px] text-[var(--pc-text-3)]">
                            This message can't be shown.
                          </p>
                        }
                      >
                        <MessageItem
                          message={message}
                          grouped={grouped}
                          meId={me.id}
                          who={whoFor(message.authorId)}
                          roleColor={nameColor(state, message.authorId)}
                          canModerate={canModerate}
                          pin={pins.byMessage.get(message.id)}
                          canPin={canPin}
                          newest={
                            !view.hasNewer && index === view.messages.length - 1
                          }
                          highlighted={highlightId === message.id}
                          active={listFocused && activeId === message.id}
                          is24h={is24h}
                          today={today}
                          wide={wide}
                          waiting={waiting.get(message.id)}
                          actions={actions}
                        />
                      </Shield>
                    </Fragment>
                  );
                })}
              </OpenPicture.Provider>
            </KnownPeople.Provider>
            {view.loadingNewer && <SkeletonRows />}
          </div>
        </div>
        {showJump && (
          // Not over the header, when a long message leaves the list no room.
          <div className="pointer-events-none absolute inset-x-4 top-0 bottom-2 flex items-end justify-center [clip-path:inset(0_-2rem_-2rem)]">
            <button
              type="button"
              onClick={() => {
                stick.current = true;
                if (view.hasNewer) loadLatest();
                else keepPlace();
              }}
              className="pointer-events-auto flex items-center gap-2 rounded-full bg-[var(--pc-amber)] px-4 py-1.5 text-[13px] font-semibold text-[var(--pc-amber-ink)] shadow-lg hover:brightness-110"
            >
              <ArrowDownIcon size={15} />
              {view.unseen > 0
                ? `${view.unseen} new since you scrolled up`
                : "Jump to present"}
            </button>
          </div>
        )}
      </div>

      {view.catchingUp && <CatchingUpNote />}

      {viewed && gallery && (
        <PictureViewer
          pictures={gallery.pictures}
          at={gallery.at}
          from={viewed.from}
          inline={viewed.inline}
          who={whoFor(gallery.pictures[gallery.at].message.authorId)}
          is24h={is24h}
          onMove={(to) => setViewed({ ...viewed, picture: to })}
          onClose={closePicture}
          onReply={
            disabledReason
              ? null
              : (message) => {
                  closePicture();
                  actions.onReply(message);
                }
          }
        />
      )}

      {confirmDelete && (
        <Modal title="Delete message" onClose={() => setConfirmDelete(null)}>
          <p className="mb-3 text-[14px] text-[var(--pc-text-2)]">
            Everyone will see “This message was deleted” instead.
          </p>
          <div className="mb-5 flex gap-3 rounded-lg border border-[var(--pc-line)] bg-[var(--pc-rail)] p-3">
            <Avatar
              userId={confirmDelete.authorId}
              name={nameOf(confirmDelete.authorId, confirmDelete.authorName)}
              color={confirmDelete.authorColor}
              size={32}
            />
            <div className="min-w-0">
              <div className="flex items-baseline gap-2 text-[14px] font-semibold">
                <span className="min-w-0 break-words">
                  {nameOf(confirmDelete.authorId, confirmDelete.authorName)}
                </span>
                <AuthorBadge
                  authorId={confirmDelete.authorId}
                  messageId={confirmDelete.id}
                />
              </div>
              <div className="pc-message-text line-clamp-4 text-[14px] text-[var(--pc-text-2)]">
                {plainText(confirmDelete.content)}
              </div>
            </div>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] text-[var(--pc-text-3)]">
              Shift-click the trash to skip this.
            </span>
            <div className="flex gap-2">
              <GhostButton onClick={() => setConfirmDelete(null)}>
                Cancel
              </GhostButton>
              <DangerButton
                autoFocus
                onClick={() => {
                  const message = confirmDelete;
                  setConfirmDelete(null);
                  actions.onDelete(message, true);
                }}
              >
                Delete
              </DangerButton>
            </div>
          </div>
        </Modal>
      )}

      <Composer
        channelName={label}
        disabledReason={disabledReason}
        replyTo={replyTo}
        onCancelReply={() => setReplyTo(null)}
        onSend={send}
        uploads={uploads}
        filesOver={filesOver}
        mostFiles={features?.maxFiles}
        gifs={features?.gifs ?? false}
        onSendGif={(gif) => send(gif.url)}
        onTyping={() => {
          void api
            .typing(serverId, channel.id, me.id, me.name)
            .catch(() => undefined);
        }}
        typingNames={typing}
        members={mentionable}
        mentionsAll={mayMentionAll(me.id)}
        recentAuthors={recentAuthors}
        services={services}
        chat={chatKey}
        above={(text) => (
          <>
            <BotHint
              text={text}
              replyTo={replyTo}
              quoted={
                replyTo?.replyToId
                  ? view.messages.find(({ id }) => id === replyTo.replyToId)
                  : undefined
              }
              state={state}
              channel={talk ? null : channel}
              groupId={talk && !talk.withId ? channel.id : null}
              talkWith={talk?.withId ?? null}
              notify={notify}
            />
            {!talk && !disabledReason && !mayMentionAll(me.id) && (
              <HereHint text={text} state={state} />
            )}
          </>
        )}
        asks={
          asking.length > 0 && (
            <TaskAsks tasks={asking} nameOf={botName} onOpen={onTask} />
          )
        }
        working={working.length > 0}
        works={
          <BotWorkLine
            works={working}
            nameOf={botName}
            mayStop={(work) =>
              work.askerId === me.id ||
              faces.get(work.botId)?.owner === me.id ||
              (!talk && canModerate)
            }
            onStop={(work) =>
              api
                .stopBot(work.serverId, work.runId)
                .then(() => works.end(work.runId))
                .catch((e: Error) => notify(plainError(e, "stop this")))
            }
          />
        }
      />
    </section>
  );
  return (
    <TaskDeskContext value={desk}>
      <MeansSomeone value={meansAnyone}>
        <div className="relative flex min-w-0 flex-1">
          {chat}
          {taskId !== null && (
            <BotTaskRoom
              key={taskId}
              taskId={taskId}
              who={who}
              colorOf={colorOf}
              onClose={closeRoom}
              onJump={(messageId) => {
                if (roomCovers) closeRoom();
                void jump(messageId);
              }}
            />
          )}
        </div>
      </MeansSomeone>
    </TaskDeskContext>
  );
}

/** Where messages will be, until they are there. */
export function SkeletonRows({ count = 3 }: { count?: number }) {
  const [wide] = useWide();
  const bar = "h-3 rounded bg-[var(--pc-raised)]";
  return (
    <div aria-hidden="true" className="space-y-5 px-4 py-4">
      {Array.from({ length: count }, (_, i) => {
        const name = (
          <div className={bar} style={{ width: `${18 + ((i * 37) % 20)}%` }} />
        );
        const text = (
          <div className={bar} style={{ width: `${40 + ((i * 53) % 45)}%` }} />
        );
        return wide ? (
          <div key={i} className="space-y-2 opacity-50">
            <div className="flex items-center gap-2.5">
              <div className="h-7 w-7 rounded-full bg-[var(--pc-raised)]" />
              {name}
            </div>
            {text}
          </div>
        ) : (
          <div key={i} className="flex gap-4 opacity-50">
            <div className="h-10 w-10 rounded-full bg-[var(--pc-raised)]" />
            <div className="flex-1 space-y-2 pt-1">
              {name}
              {text}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** Stored messages the server can't list yet, as after an update. */
function CatchingUpNote() {
  if (useIndexStopped()) {
    return (
      <p
        role="status"
        className="mx-4 mb-2 shrink-0 rounded-lg border border-[var(--pc-line)] bg-[var(--pc-rail)] px-3 py-2 text-[13px] text-[var(--pc-text)] max-md:mx-2!"
      >
        {MAY_BE_MISSING}
      </p>
    );
  }
  return (
    <p
      role="status"
      className="mx-4 mb-2 shrink-0 rounded-lg border border-[var(--pc-line)] bg-[var(--pc-rail)] px-3 py-2 text-[13px] text-[var(--pc-text-2)] max-md:mx-2!"
    >
      We're still getting the newest messages ready. They will appear shortly;
      nothing is lost.
    </p>
  );
}

function SearchBox({
  value,
  onChange,
  onSearch,
  onEscape,
  autoFocus,
  className,
  inputClassName,
}: {
  value: string;
  onChange: (value: string) => void;
  onSearch: (query: string) => void;
  onEscape?: () => void;
  autoFocus?: boolean;
  className: string;
  inputClassName: string;
}) {
  return (
    <form
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        if (value.trim()) onSearch(value.trim());
      }}
      className={`relative ${className}`}
    >
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") onEscape?.();
        }}
        autoFocus={autoFocus}
        enterKeyHint="search"
        placeholder="Search"
        aria-label="Search messages"
        className={`h-8 rounded-md bg-[var(--pc-rail)] pl-2.5 pr-8 text-[14px] outline-none placeholder:text-[var(--pc-text-3)] ${inputClassName}`}
      />
      <SearchIcon
        size={16}
        className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--pc-text-3)]"
      />
    </form>
  );
}
