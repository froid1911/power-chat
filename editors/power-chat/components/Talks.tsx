/** Direct conversations and groups: the list, starting one, and one opened. */
import {
  type FormEvent,
  type ReactNode,
  useCallback,
  useMemo,
  useState,
} from "react";
import { useActive } from "../lib/active.js";
import type { ChatApi, ChatMessage, Talk } from "../lib/api.js";
import { useBack } from "../lib/back.js";
import { useCallReady } from "../lib/call-ready.js";
import { type CallPlace, calls, isIn } from "../lib/calls.js";
import { ChatProvider, useChatEvents } from "../lib/chat.js";
import type { Me } from "../lib/identity.js";
import { useNarrow } from "../lib/narrow.js";
import { peopleAmong } from "../lib/bots.js";
import { isBot } from "../lib/bots.js";
import { plainError } from "../lib/plain-error.js";
import { useBotFaces } from "../lib/profiles.js";
import { type ServerState, shortId } from "../lib/server.js";
import { muteLabel } from "../lib/push.js";
import { MAY_BE_MISSING, useIndexStopped } from "../lib/use-index-stopped.js";
import { useSwipe } from "../lib/swipe.js";
import {
  botsIn,
  crowdOf,
  otherIn,
  talkAsServer,
  type TalkSource,
  talkStore,
  talkTitle,
} from "../lib/talks.js";
import { useReadMarks } from "../lib/use-read-marks.js";
import {
  useTalkCalls,
  useTalkEvents,
  useTalksConnected,
} from "../lib/use-talks.js";
import { useVoice } from "../lib/voice.js";
import { MemberChecklist } from "./MemberChecklist.js";
import { ChatView } from "./ChatView.js";
import {
  BellIcon,
  BellOffIcon,
  MoreIcon,
  PhoneIcon,
  PlusIcon,
  UsersIcon,
  VideoIcon,
} from "./icons.js";
import { PersonButton } from "./ProfileCard.js";
import { SearchPanel } from "./SearchPanel.js";
import { CallAgain, CallPanel, CallStrip } from "./TalkCall.js";
import {
  AuthorBadge,
  Avatar,
  DangerButton,
  Field,
  GhostButton,
  IconButton,
  inputClass,
  Modal,
  PrimaryButton,
} from "./ui.js";

const MOST_PEOPLE = 10;
const SHOWN_FIRST = 6;
const SEEN_NOTE = "power-chat:talks-note";

function TalkAvatar({
  talk,
  me,
  size,
}: {
  talk: Talk;
  me: string;
  size: number;
}) {
  const other = otherIn(talk, me);
  if (other) {
    return (
      <Avatar
        userId={other.userId}
        name={other.userName}
        color={other.avatarColor}
        size={size}
        status={other.online ? "online" : null}
      />
    );
  }
  return (
    <span
      className="flex shrink-0 items-center justify-center rounded-full bg-[var(--pc-raised)] text-[var(--pc-text-2)]"
      style={{ width: size, height: size }}
    >
      <UsersIcon size={Math.round(size * 0.55)} />
    </span>
  );
}

// ── the list ──────────────────────────────────────────────────────────────

function CatchingUpLine() {
  const hasStopped = useIndexStopped();
  return (
    <p
      role="status"
      className={`px-2 pb-1 text-[12.5px] ${hasStopped ? "text-[var(--pc-text-2)]" : "text-[var(--pc-text-3)]"}`}
    >
      {hasStopped
        ? MAY_BE_MISSING
        : "Catching up. More will appear shortly; nothing is lost."}
    </p>
  );
}

export function TalkList({
  talks,
  catchingUp,
  me,
  openId,
  calling,
  onOpen,
  onStart,
}: {
  talks: Talk[];
  catchingUp: boolean;
  /** The conversations with a call now. */
  calling: ReadonlySet<string>;
  me: Me;
  openId: string | null;
  onOpen: (id: string) => void;
  onStart: () => void;
}) {
  const [all, setAll] = useState(false);
  // One with something new is never behind "Show all".
  const shown = all
    ? talks
    : talks.filter(
        (t, i) => i < SHOWN_FIRST || t.id === openId || t.unread > 0,
      );
  return (
    <section className="mb-3" aria-label="Direct Messages">
      <div className="mb-0.5 flex items-center justify-between pr-1">
        <span className="px-1 py-1 text-[12.5px] font-semibold text-[var(--pc-text-3)]">
          Direct Messages
        </span>
        <IconButton label="New direct message" onClick={onStart}>
          <PlusIcon size={15} />
        </IconButton>
      </div>
      {catchingUp && <CatchingUpLine />}
      {shown.map((talk) => {
        const active = talk.id === openId;
        const waiting = talk.unread > 0 && !active;
        return (
          <button
            key={talk.id}
            type="button"
            onClick={() => onOpen(talk.id)}
            aria-current={active ? "page" : undefined}
            className={`mb-px flex w-full items-center gap-2 rounded-md px-2 py-[5px] text-left text-[15px] transition-colors ${
              active
                ? "bg-[var(--pc-raised)] text-[var(--pc-text)]"
                : waiting && !talk.muted
                  ? "font-semibold text-[var(--pc-text)] hover:bg-[var(--pc-hover)]"
                  : "text-[var(--pc-text-3)] hover:bg-[var(--pc-hover)] hover:text-[var(--pc-text-2)]"
            }`}
          >
            <TalkAvatar talk={talk} me={me.id} size={24} />
            <span className="min-w-0 flex-1 truncate">
              {talkTitle(talk, me.id)}
            </span>
            {otherIn(talk, me.id) && (
              <AuthorBadge authorId={otherIn(talk, me.id)!.userId} />
            )}
            {calling.has(talk.id) && (
              <PhoneIcon
                size={14}
                role="img"
                aria-hidden={undefined}
                aria-label="A call is on"
                className="shrink-0 text-[var(--pc-teal)]"
              />
            )}
            {talk.muted && (
              <BellOffIcon size={13} className="shrink-0 opacity-70" />
            )}
            {waiting && !talk.muted && (
              <span
                aria-label={`${talk.unread} unread`}
                className="rounded-full bg-[var(--pc-amber)] px-1.5 text-[11px] font-bold leading-[18px] text-[var(--pc-amber-ink)]"
              >
                {talk.unread > 99 ? "99+" : talk.unread}
              </span>
            )}
          </button>
        );
      })}
      {(shown.length < talks.length || (all && talks.length > SHOWN_FIRST)) && (
        <button
          type="button"
          onClick={() => setAll(!all)}
          className="px-2 py-1 text-[12.5px] text-[var(--pc-text-3)] hover:text-[var(--pc-text-2)]"
        >
          {all ? "Show fewer" : `Show all ${talks.length}`}
        </button>
      )}
    </section>
  );
}

// ── starting one ──────────────────────────────────────────────────────────

const NOT_PRIVATE =
  "Your workspace doesn't check who people are, so nothing here is private.";

/** Said once: the only people who could read along, besides those in it. */
function PrivacyNote({ checksIdentity }: { checksIdentity: boolean }) {
  return (
    <p className="mb-4 rounded-lg bg-[var(--pc-side)] px-3 py-2 text-[13px] leading-5 text-[var(--pc-text-2)]">
      {checksIdentity
        ? "Only the people in a conversation can read it, not the admins of this chat. It isn't end-to-end encrypted: whoever runs your workspace could read it."
        : NOT_PRIVATE}
    </p>
  );
}

export function StartTalkDialog({
  state,
  me,
  checksIdentity,
  picked = [],
  title = "New message",
  onStart,
  onClose,
}: {
  state: ServerState;
  me: Me;
  checksIdentity: boolean;
  /** Who is in it already, when a direct conversation becomes a group. */
  picked?: string[];
  title?: string;
  onStart: (userIds: string[], name: string | null) => Promise<void>;
  onClose: () => void;
}) {
  const [selected, setSelected] = useState(new Set(picked));
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [firstTime] = useState(() => !localStorage.getItem(SEEN_NOTE));
  const faces = useBotFaces();
  const people = state.members.filter((m) => {
    if (m.id === me.id) return false;
    // A bot talks with one person at a time.
    if (isBot(m.id)) {
      const face = faces.get(m.id);
      return picked.length === 0 && !!face?.directMessages;
    }
    return !checksIdentity || shortId(m.id) !== "guest";
  });
  const tooMany = selected.size >= MOST_PEOPLE;
  const crowded = selected.size > 1 && [...selected].some(isBot);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await onStart([...selected], name.trim() || null);
      localStorage.setItem(SEEN_NOTE, "1");
    } catch (err) {
      setError(plainError(err, "start this conversation"));
      setBusy(false);
    }
  };
  return (
    <Modal title={title} onClose={onClose}>
      <form onSubmit={(e) => void submit(e)}>
        {(firstTime || !checksIdentity) && (
          <PrivacyNote checksIdentity={checksIdentity} />
        )}
        {picked.length > 0 && (
          <p className="mb-3 text-[13px] text-[var(--pc-text-2)]">
            This starts a new group. What the two of you wrote stays between
            you.
          </p>
        )}
        <div className="mb-4">
          <MemberChecklist
            members={people}
            selected={selected}
            onChange={setSelected}
          />
        </div>
        {selected.size > 1 && !crowded && (
          <Field label="Name of the group (optional)">
            <input
              className={inputClass}
              value={name}
              maxLength={100}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
        )}
        {(error || tooMany || crowded) && (
          <p role="alert" className="mb-3 text-[13px] text-[var(--pc-danger)]">
            {crowded
              ? "A bot can't be in a group. Write to it alone."
              : tooMany
                ? `A group has at most ${MOST_PEOPLE} people, you included.`
                : error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <GhostButton onClick={onClose}>Cancel</GhostButton>
          <PrimaryButton
            type="submit"
            disabled={
              busy ||
              tooMany ||
              crowded ||
              selected.size === 0 ||
              (picked.length > 0 && selected.size <= picked.length)
            }
          >
            {busy ? "Starting…" : selected.size > 1 ? "Start a group" : "Start"}
          </PrimaryButton>
        </div>
      </form>
    </Modal>
  );
}

// ── one opened ────────────────────────────────────────────────────────────

type ViewProps = {
  talk: Talk;
  me: Me;
  api: ChatApi;
  serverId: string;
  /** The chat server that is open, to add people from. */
  state: ServerState;
  checksIdentity: boolean;
  onOpenNav: () => void;
  onOpen: (id: string | null) => void;
  notify: (text: string, good?: boolean) => void;
  /** A message to show, from a link or the search. */
  jumpRequest: string | null;
  onJump: (messageId: string | null) => void;
  /** Null where nobody can call: no voice server, or an older Switchboard. */
  callPlace: CallPlace | null;
  /** The microphone or the headphones are off. */
  muted: boolean;
  onToggleMute: () => void;
  /** The longer work of a bot whose room is open. */
  taskId: string | null;
  onTask: (taskId: string | null) => void;
  onForward?: (message: ChatMessage) => void;
};

export function TalkView(props: ViewProps) {
  const events = useTalkEvents(props.api, props.talk.id);
  const isUp = useTalksConnected(props.api);
  return (
    <ChatProvider
      api={props.api}
      me={props.me}
      serverId={props.talk.id}
      events={events}
      isUp={isUp}
    >
      <OpenTalk {...props} />
    </ChatProvider>
  );
}

function OpenTalk({
  talk,
  me,
  api,
  serverId,
  state: server,
  checksIdentity,
  onOpenNav,
  onOpen,
  notify,
  jumpRequest,
  onJump,
  callPlace,
  muted,
  onToggleMute,
  taskId,
  onTask,
  onForward,
}: ViewProps) {
  const { state, channel } = useMemo(
    () => talkAsServer(talk, me.id),
    [talk, me.id],
  );
  const other = otherIn(talk, me.id);
  const [managing, setManaging] = useState(false);
  const [query, setQuery] = useState<string | null>(null);
  const [searchRound, setSearchRound] = useState(0);
  const openTask = useCallback(
    (id: string | null) => {
      if (id) setQuery(null);
      onTask(id);
    },
    [onTask, setQuery],
  );
  const narrow = useNarrow();
  const swipe = useSwipe(narrow, (to) => {
    if (to === "right") setQuery(null);
  });
  // On a phone what was found lies over the conversation.
  useBack(narrow && query !== null, () => setQuery(null));
  const source: TalkSource = api;

  // Read while someone uses the window: when it opens, when something new
  // comes, and when they are back.
  const active = useActive();
  const { onShown, read } = useReadMarks({
    openId: talk.id,
    hasNews: talk.unread > 0,
    active,
    markRead: useCallback(
      (id: string, upTo: string, seenTo: string | null) =>
        talkStore.markRead(source, id, upTo, seenTo),
      [source],
    ),
    // The list has counted it already, and the badge would flash.
    soonMs: 0,
  });
  useChatEvents((event) => {
    if (event.kind !== "MESSAGE_CREATED" || !event.message) return;
    if (event.message.authorId === me.id) return;
    read(talk.id, event.message.createdAt);
  });

  const withBot = !!other && isBot(other.userId);
  const goesTo = useBotFaces().get(other?.userId ?? "")?.textsGoTo;
  const bots = botsIn(talk);
  const note = other ? (withBot ? "" : shortId(other.userId)) : crowdOf(talk);
  const closed = other?.banned
    ? `${other.userName} is banned and doesn't get messages`
    : other?.blocked
      ? `You blocked ${other.userName}`
      : talk.participants.length < 2
        ? "Nobody else is here"
        : null;

  const title = talkTitle(talk, me.id);
  const pageCall = useVoice();
  const here = isIn(pageCall, talk.id) ? pageCall : null;
  const call = useTalkCalls(callPlace && api)?.find(
    (c) => c.conversationId === talk.id,
  );
  const start = (work: Promise<void>) =>
    void work.catch((error: Error) =>
      notify(plainError(error, "start this call")),
    );
  useCallReady(callPlace ? "conversation" : null);
  // A call rings for no bot.
  const canRing = talk.participants.some(
    ({ userId }) => userId !== me.id && !isBot(userId),
  );
  const startCall =
    callPlace && !closed && !call && !here && canRing
      ? (video: boolean) =>
          start(calls.call(callPlace, { id: talk.id, title }, video))
      : null;
  return (
    <CallAgain.Provider value={startCall && (() => startCall(false))}>
      <ChatView
        key={talk.id}
        state={state}
        channel={channel}
        stats={null}
        membersOpen={false}
        scaleOpen={false}
        jumpRequest={jumpRequest}
        onJumpHandled={() => onJump(null)}
        onShown={onShown}
        onToggleMembers={() => undefined}
        onToggleScale={() => undefined}
        onSearch={(words) => {
          onTask(null);
          setQuery(words);
          setSearchRound((n) => n + 1);
        }}
        taskId={taskId}
        onTask={openTask}
        onForward={onForward}
        notify={notify}
        onOpenNav={onOpenNav}
        silenced={talk.muted}
        onOpenNotifications={() => undefined}
        talk={{
          note,
          withId: other?.userId ?? null,
          welcome: withBot
            ? `${other.userName} is a bot. What you write here goes to ${goesTo ?? "the company whose AI it uses"}.`
            : other
              ? `This is the start of your conversation with ${other.userName} (${note}). ${checksIdentity ? "Only the two of you can read it." : NOT_PRIVATE}`
              : !checksIdentity
                ? `This is the start of the group. ${NOT_PRIVATE}${bots.length > 0 ? ` What is written here also goes to the company whose AI ${bots.map((bot) => bot.userName).join(" and ")} ${bots.length > 1 ? "use" : "uses"}.` : ""}`
                : `This is the start of the group. Only the people in it can read it${bots.length > 0 ? `, and ${bots.map((bot) => bot.userName).join(" and ")}: what is written here goes to the company whose AI it uses` : ""}.`,
          closed,
          actions: (
            <>
              {startCall && (
                <>
                  <IconButton label="Call" onClick={() => startCall(false)}>
                    <PhoneIcon size={20} />
                  </IconButton>
                  <IconButton
                    label="Call with video"
                    onClick={() => startCall(true)}
                  >
                    <VideoIcon size={21} />
                  </IconButton>
                </>
              )}
              <IconButton
                label="Conversation settings"
                onClick={() => setManaging(true)}
              >
                <MoreIcon size={20} />
              </IconButton>
            </>
          ),
          call: here ? (
            <CallPanel
              talk={talk}
              title={title}
              call={call}
              here={here}
              me={me}
              api={api}
              muted={muted}
              onToggleMute={onToggleMute}
              onAgain={() => {
                if (!callPlace) return;
                const to = { id: talk.id, title };
                start(
                  call
                    ? calls.join(callPlace, to)
                    : calls.call(callPlace, to, false),
                );
              }}
              notify={notify}
            />
          ) : call && callPlace ? (
            <CallStrip
              talk={talk}
              call={call}
              me={me}
              onJoin={() =>
                start(calls.join(callPlace, { id: talk.id, title }))
              }
            />
          ) : null,
        }}
      />
      {query && (
        <div
          className="md:contents! max-md:absolute! max-md:inset-y-0! max-md:right-0! max-md:z-40! max-md:flex! max-md:w-[min(92vw,420px)]! max-md:shadow-2xl! max-md:*:w-full!"
          {...swipe}
        >
          <SearchPanel
            key={query}
            query={query}
            round={searchRound}
            state={state}
            onClose={() => setQuery(null)}
            onJump={(_channelId, messageId) => {
              // There the panel would cover the message.
              if (narrow) setQuery(null);
              onJump(messageId);
            }}
          />
        </div>
      )}
      {managing && (
        <TalkDialog
          talk={talk}
          me={me}
          api={api}
          serverId={serverId}
          server={server}
          checksIdentity={checksIdentity}
          onOpen={onOpen}
          onClose={() => setManaging(false)}
        />
      )}
    </CallAgain.Provider>
  );
}

// ── its settings ──────────────────────────────────────────────────────────

function Row({ children }: { children: ReactNode }) {
  return (
    <li className="flex items-center gap-3 rounded-xl border border-[var(--pc-line)] px-3 py-2">
      {children}
    </li>
  );
}

function TalkDialog({
  talk,
  me,
  api,
  serverId,
  server,
  checksIdentity,
  onOpen,
  onClose,
}: {
  talk: Talk;
  me: Me;
  api: ChatApi;
  serverId: string;
  server: ServerState;
  checksIdentity: boolean;
  onOpen: (id: string | null) => void;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState(talk.name ?? "");
  const [adding, setAdding] = useState<Set<string> | null>(null);
  const [muted, setMuted] = useState(talk.muted);
  const other = otherIn(talk, me.id);
  const group = talk.kind === "GROUP";
  const run = async (work: () => Promise<unknown>, done?: () => void) => {
    setBusy(true);
    setError(null);
    try {
      await work();
      await talkStore.refresh(api);
      done?.();
    } catch (e) {
      setError(plainError(e, "change this conversation"));
    } finally {
      setBusy(false);
    }
  };
  const gone = () => {
    onClose();
    onOpen(null);
  };

  if (adding && !group) {
    return (
      <StartTalkDialog
        state={server}
        me={me}
        checksIdentity={checksIdentity}
        picked={other ? [other.userId] : []}
        title="New group"
        onClose={() => setAdding(null)}
        onStart={async (userIds, title) => {
          const id = await api.startTalk(serverId, userIds, title);
          await talkStore.refresh(api);
          onClose();
          onOpen(id);
        }}
      />
    );
  }

  const inIt = new Set(talk.participants.map((p) => p.userId));
  const mayRemove = (userId: string) =>
    userId !== me.id && (talk.createdBy === me.id || isBot(userId));
  return (
    <Modal title={talkTitle(talk, me.id)} onClose={onClose}>
      {error && (
        <p
          role="alert"
          className="mb-3 rounded-lg bg-[var(--pc-danger)]/15 px-3 py-2 text-[13.5px] text-[var(--pc-danger)]"
        >
          {error}
        </p>
      )}
      {group && (
        <form
          className="mb-4 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void run(() => api.renameTalk(talk.id, name));
          }}
        >
          <input
            className={inputClass}
            value={name}
            maxLength={100}
            onChange={(e) => setName(e.target.value)}
            placeholder="Name of the group"
            aria-label="Name of the group"
          />
          <GhostButton
            type="submit"
            disabled={busy || name.trim() === (talk.name ?? "")}
          >
            Rename
          </GhostButton>
        </form>
      )}
      <ul className="mb-4 space-y-1">
        {talk.participants.map((person) => (
          <Row key={person.userId}>
            <PersonButton
              person={{
                id: person.userId,
                name: person.userName,
                color: person.avatarColor,
              }}
              className="flex min-w-0 flex-1 items-center gap-3 text-left"
            >
              <Avatar
                userId={person.userId}
                name={person.userName}
                color={person.avatarColor}
                size={32}
                status={person.online ? "online" : null}
              />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[14px] font-semibold">
                  {person.userName}
                  {person.userId === me.id && (
                    <span className="font-normal text-[var(--pc-text-3)]">
                      {" "}
                      (you)
                    </span>
                  )}
                  {isBot(person.userId) && (
                    <span className="ml-2 inline-flex align-[1px]">
                      <AuthorBadge authorId={person.userId} />
                    </span>
                  )}
                  {person.banned && (
                    <span className="font-normal text-[var(--pc-text-3)]">
                      {" "}
                      (banned)
                    </span>
                  )}
                </span>
                {!isBot(person.userId) && (
                  <span className="block font-mono text-[12px] text-[var(--pc-text-3)]">
                    {shortId(person.userId)}
                  </span>
                )}
              </span>
            </PersonButton>
            {person.userId !== me.id && !(group && isBot(person.userId)) && (
              <GhostButton
                disabled={busy}
                onClick={() =>
                  void run(() => api.block(person.userId, !person.blocked))
                }
              >
                {person.blocked ? "Unblock" : "Block"}
              </GhostButton>
            )}
            {group && mayRemove(person.userId) && (
              <GhostButton
                disabled={busy}
                onClick={() =>
                  void run(() => api.removeFromTalk(talk.id, person.userId))
                }
              >
                Remove
              </GhostButton>
            )}
          </Row>
        ))}
      </ul>
      {adding && (
        <div className="mb-4 rounded-xl border border-[var(--pc-line)] p-3">
          <p className="mb-2 text-[13px] text-[var(--pc-text-2)]">
            They can read everything written here before.
          </p>
          <MemberChecklist
            members={peopleAmong(server.members).filter(
              (m) =>
                !inIt.has(m.id) &&
                (!checksIdentity || shortId(m.id) !== "guest"),
            )}
            selected={adding}
            onChange={setAdding}
          />
          <div className="mt-3 flex gap-2">
            <PrimaryButton
              disabled={
                busy ||
                adding.size === 0 ||
                inIt.size + adding.size > MOST_PEOPLE
              }
              onClick={() =>
                void run(
                  () => api.addToTalk(talk.id, serverId, [...adding]),
                  () => setAdding(null),
                )
              }
            >
              Add
            </PrimaryButton>
            <GhostButton onClick={() => setAdding(null)}>Cancel</GhostButton>
          </div>
          {inIt.size + adding.size > MOST_PEOPLE && (
            <p className="mt-2 text-[13px] text-[var(--pc-danger)]">
              A group has at most {MOST_PEOPLE} people.
            </p>
          )}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {!adding &&
          inIt.size < MOST_PEOPLE &&
          !(other && isBot(other.userId)) && (
            <GhostButton onClick={() => setAdding(new Set())}>
              Add people
            </GhostButton>
          )}
        {me.signedIn && (
          <GhostButton
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await api.mute(talk.id, null, muted ? 0 : -1);
                setMuted(!muted);
              })
            }
          >
            <span
              className="flex items-center gap-1.5"
              title={muted ? muteLabel("forever", true) : undefined}
            >
              {muted ? <BellIcon size={16} /> : <BellOffIcon size={16} />}
              {muted ? "Unmute" : "Mute"}
            </span>
          </GhostButton>
        )}
        <GhostButton
          disabled={busy}
          onClick={() => void run(() => api.closeTalk(talk.id), gone)}
        >
          Close
        </GhostButton>
        {group && (
          <DangerButton
            disabled={busy}
            onClick={() =>
              void run(() => api.removeFromTalk(talk.id, me.id), gone)
            }
          >
            Leave the group
          </DangerButton>
        )}
      </div>
      <p className="mt-3 text-[12.5px] leading-5 text-[var(--pc-text-3)]">
        {group
          ? `Closed, it comes back with the next message. Once you leave, you can't read it any more.${botsIn(talk).length > 0 ? " A bot leaves with whoever runs it, and everybody here can remove it." : ""}`
          : "Closed, it comes back with the next message. Whoever you block can't write to you or call you, and isn't told."}
      </p>
    </Modal>
  );
}
