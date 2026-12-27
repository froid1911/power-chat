import {
  getDriveName,
  useDocumentsInSelectedDrive,
  useSelectedDriveSafe,
} from "@powerhousedao/reactor-browser";
import {
  type RouterHistory,
  useLocation,
  useRouter,
} from "@tanstack/react-router";
import { generateId } from "document-model";
import { ChatServer } from "document-models/chat-server";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { driveIconAction } from "../kit/browser-icon.js";
import {
  ChatApi,
  ChatApiError,
  type PushSettings,
  useGraphqlBase,
} from "../lib/api.js";
import {
  ChatProvider,
  hearInTalk,
  useChat,
  useChatEvents,
  useCourier,
  useOutgoingHere,
  usePresence,
  useStats,
  writerOf,
} from "../lib/chat.js";
import { audioSettings, useAudioSettings } from "../lib/audio-settings.js";
import { backOf, useBack } from "../lib/back.js";
import { isCallNote } from "../lib/call-note.js";
import type { Source } from "../lib/citations.js";
import { type CallPlace, calls, isIn, useCalls } from "../lib/calls.js";
import { useIncomingCalls } from "../lib/call-card.js";
import { useVoice, voice } from "../lib/voice.js";
import { chatShown } from "../lib/voice-bar.js";
import { handsIn } from "../lib/hands.js";
import { badgeDrive, otherIn, talkStore, talkTitle } from "../lib/talks.js";
import {
  useTalkCalls,
  useTalks,
  useTalksCatchingUp,
} from "../lib/use-talks.js";
import { mentionHandle, mentions } from "../lib/mentions.js";
import { botIdOf, isBot } from "../lib/bots.js";
import { prompts } from "../lib/prompts.js";
import { useBotLogin } from "../lib/use-bot-login.js";
import { nameProblem } from "../lib/names.js";
import { useNarrow, useRoomy } from "../lib/narrow.js";
import { usePageColor } from "../lib/page-color.js";
import { useSwipe } from "../lib/swipe.js";
import { useActive } from "../lib/active.js";
import { isBanned } from "../lib/bans.js";
import { useBanned } from "../lib/use-banned.js";
import { useSession } from "../lib/use-session.js";
import {
  ChatLinks,
  type ChatLink,
  linkTo,
  placeIn,
  withoutPlace,
} from "../lib/links.js";
import { drivePathOf } from "../lib/push.js";
import {
  bringSource,
  driveUrlOf,
  openSource,
  SourceDoor,
} from "../lib/open-source.js";
import { AskAlone, withoutMention } from "../lib/private-question.js";
import { placeWatch, rememberPlace } from "../lib/return-place.js";
import { wantsSound } from "../lib/sound.js";
import { chimer, playRoomSound } from "../lib/use-sound.js";
import { newsOf, useNews } from "../lib/use-news.js";
import type { News } from "../lib/news.js";
import {
  pushDevice,
  usePushHere,
  usePushRenewal,
  usePushSignOut,
} from "../lib/push-browser.js";
import { unreadStore, useUnread } from "../lib/unread.js";
import {
  keep,
  mayTalk,
  showing,
  useReturn,
  useWhere,
  type Way,
} from "../lib/where.js";
import {
  AVATAR_COLORS,
  profileAtRenown,
  profileIn,
  useMe,
  type Me,
} from "../lib/identity.js";
import {
  useBotFaces,
  useFormerNames,
  useOwnProfile,
  usePictures,
  useProfile,
  useRenownEditUrl,
} from "../lib/profiles.js";
import {
  can,
  canPostIn,
  channelLevel,
  visibleChannels,
  type Channel,
  type ServerDoc,
  type ServerState,
} from "../lib/server.js";
import { ChannelAccessDialog } from "./ChannelAccessDialog.js";
import { ChannelSidebar } from "./ChannelSidebar.js";
import { ChatView } from "./ChatView.js";
import {
  CreateChannelDialog,
  ProfileDialog,
  RenownProfileDialog,
} from "./Dialogs.js";
import { FileHost } from "./FileHost.js";
import { PowerChatMark } from "./icons.js";
import { MemberList } from "./MemberList.js";
import { NewsNotes } from "./NewsNotes.js";
import { NotificationAsk } from "./NotificationAsk.js";
import { NotificationSettings } from "./NotificationSettings.js";
import { ScaleLab } from "./ScaleLab.js";
import { SearchPanel } from "./SearchPanel.js";
import { PrimaryButton } from "./ui.js";
import { Returning } from "./Returning.js";
import { SignedOut } from "./SignedOut.js";
import { VoiceStage } from "./VoiceStage.js";
import { KeptOut, type Refused } from "./KeptOut.js";
import { ProfileCard, ShowProfile, type ShownProfile } from "./ProfileCard.js";
import { StartTalkDialog, TalkList, TalkView } from "./Talks.js";
import { ServerSettings } from "./ServerSettings.js";

function useStored<T>(key: string, initial: T): [T, (value: T) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key);
      return raw === null ? initial : (JSON.parse(raw) as T);
    } catch {
      return initial;
    }
  });
  const set = useCallback(
    (next: T) => {
      setValue(next);
      // Full, or refused: it lasts as long as the page then.
      keep(() => localStorage, key, next);
    },
    [key],
  );
  return [value, set];
}

/**
 * The chat server of the open drive: every drive is one server. Right after a
 * change, this reads the server's state straight from Switchboard, so it
 * doesn't wait for Connect's copy to catch up.
 */
function useDriveServer(api: ChatApi) {
  const docs = useDocumentsInSelectedDrive();
  const [created, setCreated] = useState<string | null>(null);
  const [fresh, setFresh] = useState<{
    id: string;
    revision: number;
    state: ServerState;
  } | null>(null);
  const doc = useMemo(
    () =>
      (docs ?? [])
        .filter((d): d is ServerDoc => ChatServer.utils.isDocumentOfType(d))
        .sort((a, b) =>
          a.header.createdAtUtcIso.localeCompare(b.header.createdAtUtcIso),
        )[0],
    [docs],
  );
  const id = doc?.header.id ?? created;
  const refresh = useCallback(
    async (serverId: string) => {
      const latest = await api.serverState(serverId).catch(() => null);
      if (latest) {
        setFresh({
          id: serverId,
          revision: latest.revision,
          state: latest.global as ServerState,
        });
      }
    },
    [api],
  );
  let state: ServerState | undefined = doc?.state.global;
  if (
    fresh &&
    fresh.id === id &&
    (!doc || fresh.revision > (doc.header.revision.global ?? 0))
  ) {
    state = fresh.state;
  }
  return {
    id,
    state,
    hasDoc: !!doc,
    setCreated,
    refresh,
    loaded: docs !== undefined,
  };
}

export function PowerChatApp() {
  const base = useGraphqlBase();
  const api = useMemo(() => new ChatApi(base), [base]);
  const { me: stored, save } = useMe();
  const session = useSession(api);
  const signedInId = session.address;
  usePushSignOut();
  const [drive, dispatchDrive] = useSelectedDriveSafe();
  const { id, state, hasDoc, setCreated, refresh, loaded } =
    useDriveServer(api);
  const refreshHere = useCallback(() => {
    if (id) void refresh(id);
  }, [id, refresh]);
  const [firstColor] = useState(
    () => AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)],
  );
  // New here and signed in: the name may be known at Renown already.
  const own = useOwnProfile(api, stored ? null : signedInId);
  const editUrl = useRenownEditUrl();
  const me = useMemo(
    () =>
      profileIn(stored, signedInId, state?.members ?? []) ??
      profileAtRenown(signedInId, own, firstColor),
    [stored, signedInId, state?.members, own, firstColor],
  );
  const { banned, onRefused, ask } = useBanned(
    api,
    id ?? drive?.header.id ?? null,
    signedInId ?? stored?.id ?? null,
  );
  const [setupError, setSetupError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const settingUp = useRef(false);
  const iconTried = useRef<string | null>(null);
  const ensured = useRef(new Set<string>());
  const driveId = drive?.header.id;
  const driveName = drive ? getDriveName(drive) : "this drive";

  useEffect(() => {
    if (id) void refresh(id);
  }, [id, refresh]);

  // Give the drive the Power Chat tile, signed by the person opening it, once
  // a session. Someone who can't change the drive is refused quietly.
  useEffect(() => {
    if (!drive || !dispatchDrive || iconTried.current === drive.header.id)
      return;
    iconTried.current = drive.header.id;
    const action = driveIconAction(drive);
    if (!action) return;
    try {
      (
        dispatchDrive as (
          action: unknown,
          onErrors?: (errors: Error[]) => void,
        ) => void
      )(action, () => undefined);
    } catch {
      // No write access: the API sets it when someone who has access opens it.
    }
  }, [drive, dispatchDrive]);

  // Each session's first visit to a drive sets it up: its server the first
  // time, and the Power Chat tile when it has no icon. The API returns the
  // existing server when it's there, so a stale list here creates nothing twice.
  useEffect(() => {
    if (!me || !driveId || !loaded || banned || settingUp.current) return;
    if (ensured.current.has(driveId)) return;
    settingUp.current = true;
    api
      .ensureServer(driveId, me)
      .then((serverId) => {
        ensured.current.add(driveId);
        if (!hasDoc) setCreated(serverId);
        return refresh(serverId);
      })
      .catch((e: Error) => {
        if (isBanned(e)) {
          onRefused();
          return;
        }
        // With a server already here (say, for someone who can't change the
        // drive), chat still works; the error matters only when there's none.
        if (!id) {
          setSetupError(
            (e as { code?: string }).code === "FORBIDDEN"
              ? "you can't change this drive, so you can't start its chat. Ask someone who can edit it to open it first"
              : e.message,
          );
        } else ensured.current.add(driveId);
      })
      .finally(() => {
        settingUp.current = false;
      });
  }, [
    api,
    me,
    driveId,
    loaded,
    hasDoc,
    id,
    refresh,
    setCreated,
    attempt,
    // Let in again, it is set up as on a first visit.
    banned,
    onRefused,
  ]);

  if (session.problem) {
    return (
      <Shell>
        <SignedOut
          problem={session.problem}
          onSignIn={session.signIn}
          onGuest={session.goOnAsGuest}
        />
      </Shell>
    );
  }

  if (banned) {
    return (
      <Shell>
        <KeptOut why="BANNED" onSignIn={session.signIn} onRetry={ask} />
      </Shell>
    );
  }

  // On a new device a member needs no name: wait until the server is known.
  if (!me && signedInId && ((!state && !loaded) || own === undefined)) {
    return <Shell>{null}</Shell>;
  }

  if (!me) {
    return (
      <Shell>
        <ProfileDialog
          firstRun
          initialName=""
          initialColor={firstColor}
          renownUrl={own ? editUrl : null}
          // A signed-in member setting up a new browser keeps their name.
          checkName={(name) =>
            state ? nameProblem(state.members, signedInId, name) : null
          }
          onSave={save}
        />
      </Shell>
    );
  }

  if (!id || !state) {
    return (
      <Shell>
        <div className="flex flex-1 flex-col items-center justify-center gap-4 bg-[var(--pc-chat)] p-8 text-center">
          <PowerChatMark size={56} />
          {setupError ? (
            <>
              <p className="max-w-md text-[15px] text-[var(--pc-text-2)]">
                Chat couldn't be set up for {driveName}: {setupError}
              </p>
              <PrimaryButton
                onClick={() => {
                  setSetupError(null);
                  setAttempt((n) => n + 1);
                }}
              >
                Try again
              </PrimaryButton>
            </>
          ) : (
            <p className="text-[15px] text-[var(--pc-text-2)]">
              Setting up chat for {driveName}…
            </p>
          )}
        </div>
      </Shell>
    );
  }

  return (
    <Shell>
      <ChatProvider key={id} api={api} me={me} serverId={id}>
        <ServerScreen
          name={state.name || driveName}
          state={state}
          address={signedInId}
          driveId={driveId ?? null}
          driveIcon={
            (drive?.state as { global?: { icon?: string | null } } | undefined)
              ?.global?.icon ?? null
          }
          onRefresh={refreshHere}
          onSaveProfile={save}
          onSignIn={session.signIn}
        />
      </ChatProvider>
    </Shell>
  );
}

const FONTS_URL =
  "https://fonts.googleapis.com/css2?family=Onest:wght@400;500;600;700&family=Unbounded:wght@500;600;700&family=JetBrains+Mono:wght@400;500&display=swap";

/**
 * Loads the app's fonts once. A link in the page, not a CSS @import: in a
 * package's bundled stylesheet an @import lands after other rules and is ignored.
 */
function useFonts(): void {
  useEffect(() => {
    if (document.getElementById("power-chat-fonts")) return;
    const link = document.createElement("link");
    link.id = "power-chat-fonts";
    link.rel = "stylesheet";
    link.href = FONTS_URL;
    document.head.appendChild(link);
  }, []);
}

function Shell({ children }: { children: ReactNode }) {
  useFonts();
  usePageColor(useNarrow());
  return (
    <div className="pc-root relative flex h-full w-full overflow-hidden">
      {children}
    </div>
  );
}

type Toast = { id: number; text: string; good: boolean };

function ServerScreen({
  name,
  state,
  address,
  driveId,
  driveIcon,
  onRefresh,
  onSaveProfile,
  onSignIn,
}: {
  name: string;
  state: ServerState;
  /** The signed-in wallet, if any. */
  address: string | null;
  driveId: string | null;
  driveIcon: string | null;
  onRefresh: () => void;
  onSaveProfile: (name: string, color: string) => void;
  onSignIn: () => void;
}) {
  const { api, me, serverId, features, bots } = useChat();
  useCourier(api, me.id);
  // Where this person was in this chat last time, and is now.
  const [here, way] = useWhere(serverId, me.id);
  const [membersOpen, setMembersOpen] = useStored("power-chat:members", true);
  const [scaleOpen, setScaleOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState<string | null>(null);
  const [jumpRequest, setJumpRequest] = useState<string | null>(null);
  /** The direct conversation that is open, over the channel. */
  const talkId = here.talkId;
  const { muted, deafened } = useAudioSettings();
  const [addingChannel, setAddingChannel] = useState<string | null | undefined>(
    undefined,
  );
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  // The server's reason for refusing the name last saved, such as it being taken.
  const [nameError, setNameError] = useState<string | null>(null);
  // On a phone the channel list and the right panel are drawers over the chat.
  const narrow = useNarrow();
  const [navOpen, setNavOpen] = useState(false);
  const [mobileMembers, setMobileMembers] = useState(false);
  const membersShown = narrow ? mobileMembers : membersOpen;
  // What waits in each channel, as the server counts it from where this
  // person last read: it survives reloads and follows them across devices.
  const { unread: counts, markRead, bump } = useUnread(api, serverId);
  const [notifyOpen, setNotifyOpen] = useState(false);
  const [pushSettings, setPushSettings] = useState<PushSettings | null>(null);
  const changePushSettings = useCallback(
    (next: PushSettings) => {
      setPushSettings(next);
      // Muting changes what shows as unread, on the drive's badge too.
      unreadStore.refresh(api, serverId);
    },
    [api, serverId],
  );
  const pushDrive = useMemo(
    () => (driveId ? { id: driveId, icon: driveIcon } : null),
    [driveId, driveIcon],
  );
  const drivePath = drivePathOf(window.location.pathname);
  usePushRenewal(api, serverId, address, pushDrive, drivePath);
  const { here: pushHere } = usePushHere(api, serverId, address);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [lastPageMs, setLastPageMs] = useState<number | null>(null);
  const joining = useRef(false);

  // Private channels you're not on are left out, as the API leaves them out.
  const hasVoice = features?.voice ?? false;
  // Until the Switchboard has answered, a voice channel left open stays open.
  const shown = visibleChannels(state, me.id, features?.voice ?? true);
  const textChannels = shown.filter((c) => c.kind !== "VOICE");
  const wanted = here.channelId;
  const channel: Channel | undefined =
    shown.find((c) => c.id === wanted) ??
    textChannels.find((c) => c.name === "general") ??
    textChannels[0] ??
    shown[0];
  const unread = useMemo(
    () =>
      new Set(
        (counts?.channels ?? [])
          // A muted channel shows its mentions only.
          .filter((c) => c.unread > 0 && !c.muted)
          .map((c) => c.channelId),
      ),
    [counts],
  );
  const mentionCounts = useMemo(
    () =>
      new Map(
        (counts?.channels ?? [])
          .filter((c) => c.mentions > 0)
          .map((c) => [c.channelId, c.mentions]),
      ),
    [counts],
  );

  // Direct messages, the same in every chat drive of this Switchboard.
  const checksIdentity = features?.checksIdentity ?? true;
  const talksHere = mayTalk(me.signedIn, features);
  const canTalk = talksHere === true;
  const talks = useTalks(canTalk ? api : null);
  const talksCatchingUp = useTalksCatchingUp(canTalk ? api : null);

  const router = useRouter();
  const { searchStr } = useLocation();
  /** Where a link in the address leads, until it was followed. */
  const asked = useMemo(() => placeIn(searchStr), [searchStr]);
  // What shows, and the channel that counts as read by that: none that is
  // there for a moment only, on the way to somewhere else.
  const {
    talk,
    waiting,
    readId: openChannelId,
  } = showing(here, talks, channel, !!asked);

  /** The room of a bot's longer work, beside the chat that it is in. */
  const [room, setRoom] = useState<{ chat: string; taskId: string } | null>(
    null,
  );
  const roomy = useRoomy();
  const chatHere = talk?.id ?? (waiting ? null : (channel?.id ?? null));
  // Someone went elsewhere: it doesn't open by itself when they are back.
  if (room && room.chat !== chatHere) setRoom(null);
  const taskId = room?.chat === chatHere ? (room?.taskId ?? null) : null;
  const openTask = useCallback(
    (id: string | null) => {
      setRoom(id && chatHere ? { chat: chatHere, taskId: id } : null);
      if (!id) return;
      // One thing beside the chat at a time.
      setSearchQuery(null);
      setScaleOpen(false);
    },
    [chatHere],
  );

  // The open channel is read while someone uses the window: when it opens,
  // and when they are back with something new in it. One that merely shows
  // may stand on a desk where nobody is, and their phone would stay silent.
  const active = useActive();
  // Counted for a muted channel too: it is read all the same.
  const openHasNews = !!counts?.channels.some(
    (c) => c.channelId === openChannelId && c.unread > 0,
  );
  useEffect(() => {
    if (openChannelId && active) markRead(openChannelId);
  }, [openChannelId, active, markRead]);
  useEffect(() => {
    if (openChannelId && openHasNews && active) markRead(openChannelId);
  }, [openChannelId, openHasNews, active, markRead]);

  // Messages arriving in the open channel are read as they show, a moment
  // later, in one request for a burst.
  const pendingRead = useRef<{
    channelId: string;
    at: string;
    timer: ReturnType<typeof setTimeout>;
  } | null>(null);
  const readSoon = useCallback(
    (channelId: string, at: string) => {
      const pending = pendingRead.current;
      if (pending) clearTimeout(pending.timer);
      if (pending && pending.channelId !== channelId) {
        markRead(pending.channelId, pending.at);
      }
      pendingRead.current = {
        channelId,
        at,
        timer: setTimeout(() => {
          pendingRead.current = null;
          markRead(channelId, at);
        }, 1500),
      };
    },
    [markRead],
  );
  useEffect(
    () => () => {
      const pending = pendingRead.current;
      if (!pending) return;
      clearTimeout(pending.timer);
      markRead(pending.channelId, pending.at);
    },
    [markRead],
  );

  const [startingTalk, setStartingTalk] = useState(false);
  const [card, setCard] = useState<ShownProfile | null>(null);
  const showProfile = useCallback(
    (next: ShownProfile) =>
      setCard((open) => (open?.anchor === next.anchor ? null : next)),
    [],
  );
  const closeCard = useCallback(() => setCard(null), []);
  useEffect(() => {
    if (canTalk && driveId) badgeDrive.set(driveId);
  }, [canTalk, driveId]);
  const openTalk = useCallback(
    (id: string | null) => {
      way.go({ talkId: id });
      setNavOpen(false);
      setMobileMembers(false);
    },
    [way],
  );
  const startTalk = async (userIds: string[], name: string | null) => {
    const id = await api.startTalk(serverId, userIds, name);
    await talkStore.refresh(api);
    openTalk(id);
    return id;
  };
  // A bot's card can silence it in the channel that is open. Whoever writes
  // there may; to let it answer again is for administrators.
  const cardFace = useBotFaces().get(card?.person.id ?? "");
  const cardQuiet = (() => {
    if (!cardFace || !channel || talk || waiting) return null;
    const on = cardFace.quietChannelIds.includes(channel.id);
    if (!cardFace.channelIds.includes(channel.id)) return null;
    if (
      !(on
        ? can(state, me.id, "ADMINISTRATOR")
        : canPostIn(state, me.id, channel))
    )
      return null;
    return {
      on,
      change: (quiet: boolean) =>
        void api
          .quietBot(serverId, botIdOf(cardFace.id), channel.id, quiet)
          .then(() => bots.look(serverId))
          .catch((e: Error) => toast(e.message)),
    };
  })();
  const directWith = (userId: string | undefined) =>
    talks?.find(
      (t) => t.kind === "DIRECT" && otherIn(t, me.id)?.userId === userId,
    );
  /** Opens the direct conversation with whom the card is about. */
  const cardId = card?.person.id;
  const cardTalk = directWith(cardId);
  const openDirect = cardTalk
    ? async () => {
        openTalk(cardTalk.id);
        return cardTalk.id;
      }
    : cardId && state.members.some((m) => m.id === cardId)
      ? () => startTalk([cardId], null)
      : // They left.
        null;

  // Calls in them, which also ring while Connect shows another app.
  const pictures = usePictures();
  const voiceHere = canTalk && hasVoice;
  const place = useMemo(
    (): CallPlace | null =>
      voiceHere ? { api, me, driveId, open: true, pictures } : null,
    [voiceHere, api, me, driveId, pictures],
  );
  useIncomingCalls(place);
  const talkCalls = useTalkCalls(place && api);
  // An older Switchboard has none.
  const callPlace = talkCalls ? place : null;
  const calling = useMemo(
    () => new Set((talkCalls ?? []).map((c) => c.conversationId)),
    [talkCalls],
  );
  const { wanted: wantedTalk } = useCalls();
  const wantedIsHere = !!talks?.some((t) => t.id === wantedTalk);
  useEffect(() => {
    if (!wantedTalk || !canTalk) return;
    if (!wantedIsHere) {
      // Closed until now, or new: the call brings it back.
      void talkStore.refresh(api);
      return;
    }
    openTalk(wantedTalk);
    calls.opened();
  }, [wantedTalk, wantedIsHere, canTalk, api, openTalk]);
  useEffect(() => {
    if (active) chimer.usedHere();
  }, [active]);
  // What is new where they don't look: a note in the app, or a notification.
  const openNews = (news: News) => {
    // This chat's, also once this tab shows something else of Connect.
    if (!drivePath) return;
    links.open({
      drivePath,
      kind: news.place === "channel" ? "channel" : "dm",
      id: news.channelId,
      messageId: news.messageId,
    });
  };
  const {
    notes,
    tell: tellNews,
    dismiss: dismissNews,
  } = useNews({ api, address, driveId, open: openNews });
  // Opened, it is no news any more.
  const placeOpen = talkId ?? openChannelId;
  useEffect(() => {
    if (placeOpen) dismissNews(placeOpen);
  }, [placeOpen, dismissNews]);
  // A message in one that isn't open makes its sound, as a mention does.
  useEffect(() => {
    if (!canTalk) return;
    return talkStore.onEvent(api, (event) => {
      if (event.kind === "IN_USE" && !active) {
        chimer.usedElsewhere(event.serverId);
      }
      hearInTalk(api, me.id, event);
      if (event.kind !== "MESSAGE_CREATED" || !event.message) return;
      if (event.message.authorId === me.id) return;
      // It rings instead.
      if (isCallNote(event.message.id)) return;
      const open = event.serverId === talkId && !document.hidden;
      if (open && (active || document.hasFocus())) {
        chimer.hush();
        if (active) return;
      }
      const known = talkStore.get(api)?.find((t) => t.id === event.serverId);
      if (known?.muted) return;
      tellNews(
        newsOf(event.message, {
          serverId: event.serverId,
          channelId: event.serverId,
          // One that isn't listed yet is new, and mostly between two.
          place: known?.kind === "GROUP" ? "group" : "direct",
          name: known ? talkTitle(known, me.id) : event.message.authorName,
          mention: false,
          // The list has counted it already.
          count: Math.max(1, known?.unread ?? 1),
        }),
        event.serverId === talkId,
      );
    });
  }, [api, canTalk, me.id, talkId, active, tellNews]);

  const [accessChannelId, setAccessChannelId] = useState<string | null>(null);
  const accessChannel = state.channels.find((c) => c.id === accessChannelId);
  const listens = (c: Channel | undefined) =>
    c && c.kind !== "VOICE" ? c.id : null;
  const outgoing = useOutgoingHere(talk ? null : listens(channel));
  const outgoingAsked = useOutgoingHere(listens(accessChannel));

  const presence = usePresence();
  // The page's call, if it is in this server or in a conversation.
  const pageCall = useVoice();
  const talkInCall = talks?.find((t) => isIn(pageCall, t.id));
  const call =
    talkInCall || pageCall.target?.serverId === serverId ? pageCall : null;
  const callServerId = talkInCall?.id ?? serverId;
  // On a phone the call's buttons are in the drawer, or in its own channel.
  const callButtonsShown =
    !narrow ||
    navOpen ||
    (talkInCall
      ? talkInCall.id === talk?.id
      : !talk && call?.target?.channelId === channel?.id);
  useEffect(
    () => (callButtonsShown ? chatShown(callServerId) : undefined),
    [callButtonsShown, callServerId],
  );
  // Signed in as someone else now: they don't talk under the old name.
  const callerId = call?.target?.me.id;
  // Someone in the call raised their hand: a soft sound, seen or not.
  const callChannelId = call?.target?.channelId ?? null;
  const knownHands = useRef<{ room: string | null; hands: string[] }>({
    room: null,
    hands: [],
  });
  useEffect(() => {
    const hands = callChannelId ? handsIn(presence, callChannelId) : [];
    const before = knownHands.current;
    knownHands.current = { room: callChannelId, hands };
    if (!callChannelId || before.room !== callChannelId) return;
    if (hands.some((id) => id !== me.id && !before.hands.includes(id))) {
      playRoomSound("hand");
    }
  }, [presence, callChannelId, me.id]);
  useEffect(() => {
    if (callerId && callerId !== me.id) voice.leave();
  }, [callerId, me.id]);
  const joinVoice = (target: Channel) =>
    void voice.join({
      api,
      me,
      serverId,
      serverName: name,
      driveId,
      channelId: target.id,
      channelName: target.name,
      leavePath: features?.leavePath ?? null,
    });
  const toggleMute = () => {
    // Deafened, the mic is off as well: unmuting turns both back on.
    const off = muted || deafened;
    playRoomSound(off ? "unmute" : "mute");
    audioSettings.set(
      off ? { muted: false, deafened: false } : { muted: true },
    );
  };
  const toggleDeafen = () => {
    playRoomSound(deafened ? "unmute" : "mute");
    audioSettings.set({ deafened: !deafened });
  };
  // For the strip over a channel, which its admins see where there is room.
  const { stats } = useStats(
    channel?.id ?? null,
    60_000,
    !!channel &&
      !talk &&
      !narrow &&
      channelLevel(state, me.id, channel) === "ADMIN",
  );

  const profile = useProfile(me.id);
  const former = useFormerNames();
  const editUrl = useRenownEditUrl();
  const own = useOwnProfile(
    api,
    profileOpen && profile?.fromRenown ? me.id : null,
  );

  const toast = useCallback((text: string, good = false) => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev.slice(-2), { id, text, good }]);
    setTimeout(
      () => setToasts((prev) => prev.filter((t) => t.id !== id)),
      4500,
    );
  }, []);
  /** Changes the address, without a step in the history. */
  const readdress = (change: (href: string) => string) => {
    router.history.replace(change(router.history.location.href));
  };
  // Back from OpenRouter, the settings open where the bot's AI is set.
  const { back: botReturn, seen: botReturned } = useBotLogin({
    serverId,
    features,
    isAdmin: can(state, me.id, "ADMINISTRATOR"),
    signedIn: me.signedIn,
    search: searchStr,
    replace: readdress,
    toast,
  });
  const showsSettings = settingsOpen || botReturn !== null;
  const closeSettings = () => {
    setSettingsOpen(false);
    botReturned();
  };

  /** Joins, or with `update` changes the profile of a member. */
  const join = useCallback(
    (
      profile: Me,
      update: boolean,
      /** Told whether the server lets this person in. */
      onDoor?: (refused: Refused | null) => void,
    ) =>
      api
        .join(serverId, profile, update)
        .then(() => {
          onDoor?.(null);
          onRefresh();
        })
        .catch((e: Error) => {
          const code = e instanceof ChatApiError ? e.code : undefined;
          if (onDoor && (code === "BANNED" || code === "MEMBERS_ONLY")) {
            onDoor(code);
          } else if (e instanceof ChatApiError && e.code === "NAME_TAKEN") {
            setNameError(e.message.replace(/\s*Pick another name\.?$/, ""));
            setProfileOpen(true);
          } else toast(`Couldn't ${update ? "save" : "join"}: ${e.message}`);
        }),
    [api, serverId, onRefresh, toast],
  );
  // Join the first time this person opens the server. A member's profile is
  // the server's: a device that differs takes it over and never writes its own.
  const isMember = state.members.some((m) => m.id === me.id);
  // A member asks too, each time the server changed: they may be banned now,
  // or guests no longer wanted.
  const [refused, setRefused] = useState<Refused | null>(null);
  const [knocks, setKnocks] = useState(0);
  const knocking = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (knocking.current) clearTimeout(knocking.current);
    },
    [],
  );
  /** Not everyone at once, when a change reaches a full room. */
  const knock = useCallback((within: number) => {
    knocking.current ??= setTimeout(() => {
      knocking.current = null;
      setKnocks((n) => n + 1);
    }, Math.random() * within);
  }, []);
  const knocked = useRef(0);
  useEffect(() => {
    if (joining.current) return;
    joining.current = true;
    knocked.current = knocks;
    const enter = isMember
      ? api.join(serverId, me, false)
      : join(me, false, setRefused);
    void enter
      .then(() => isMember && setRefused(null))
      .catch((e: ChatApiError) => {
        if (e.code === "BANNED" || e.code === "MEMBERS_ONLY")
          setRefused(e.code);
      })
      .finally(() => {
        joining.current = false;
        // Something changed while asking.
        setKnocks((n) => (n === knocked.current ? n : n + 1));
      });
  }, [api, serverId, me, isMember, join, knocks]);

  useChatEvents((event) => {
    if (event.kind === "SERVER_UPDATED") {
      onRefresh();
      knock(3000);
      return;
    }
    if (event.kind !== "MESSAGE_CREATED" || !event.message || !event.channelId)
      return;
    if (event.message.authorId === me.id) return;
    const channelId = event.channelId;
    // A reply to you counts as a mention, as Discord counts it.
    const mention =
      mentions(event.message.content, {
        name: me.name,
        former,
        others: state.members.filter((m) => m.id !== me.id).map((m) => m.name),
      }) || event.message.reply?.authorId === me.id;
    const shown = channelId === openChannelId && !document.hidden;
    if (shown && (active || document.hasFocus())) chimer.hush();
    const count = counts?.channels.find((c) => c.channelId === channelId);
    const isWanted = wantsSound({
      level: counts?.level ?? "MENTIONS",
      muted: count?.muted ?? false,
      mention,
      reading: shown && active,
    });
    if (isWanted) {
      tellNews(
        newsOf(event.message, {
          serverId,
          channelId,
          place: "channel",
          name: state.channels.find((c) => c.id === channelId)?.name ?? "",
          mention,
          count: (count?.unread ?? 0) + 1,
        }),
        channelId === openChannelId,
      );
    }
    if (shown && active) readSoon(channelId, event.message.createdAt);
    else bump(channelId, mention);
  });

  const selectChannel = (next: Channel) => {
    way.go({ channelId: next.id, talkId: null });
    setNavOpen(false);
  };

  const closeDrawers = useCallback(() => {
    setNavOpen(false);
    setMobileMembers(false);
    setSearchQuery(null);
    setScaleOpen(false);
    if (!roomy) setRoom(null);
  }, [roomy]);

  // Last time's conversation opens once its list has it. A link or a call
  // that asks for another place goes first.
  useReturn(way, api, {
    asked: !!asked || !!wantedTalk,
    canTalk: talksHere,
    talks,
    catchingUp: talksCatchingUp,
  });

  // A link to a message, or a clicked notification, names in the address where
  // to go. It is followed once, so that choosing another channel or reloading
  // isn't undone. Until then it stays, also through signing in.
  const askedFor =
    asked && !refused
      ? (asked.kind === "dm" ? talks : shown)?.some((p) => p.id === asked.id)
      : undefined;
  useEffect(() => {
    if (!asked || refused) return;
    const followed = () => {
      readdress(withoutPlace);
    };
    if (askedFor) {
      way.go(
        asked.kind === "dm"
          ? { talkId: asked.id }
          : { channelId: asked.id, talkId: null },
      );
      setJumpRequest(asked.messageId);
      closeDrawers();
      followed();
      return;
    }
    // Something new may take a moment to be listed here.
    if (asked.kind === "dm" && canTalk) void talkStore.refresh(api);
    const timer = setTimeout(() => {
      toast(
        asked.kind === "dm"
          ? "You aren't in the conversation this link leads to."
          : "The channel this link leads to is gone, or you can't see it.",
      );
      followed();
    }, 6000);
    return () => clearTimeout(timer);
    // Only when an address asks for something, or it is there now.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked, askedFor, refused, canTalk]);
  const links = useMemo(
    () => ({
      nameOf: ({ drivePath, kind, id }: ChatLink) => {
        if (kind === "dm") {
          const known = talks?.find((t) => t.id === id);
          return known ? talkTitle(known, me.id) : "Direct message";
        }
        if (drivePath !== drivePathOf(window.location.pathname))
          return "Another chat";
        const known = visibleChannels(state, me.id, true).find(
          (c) => c.id === id,
        );
        return known ? `#${known.name}` : "A channel you can't see";
      },
      open: (to: ChatLink) => {
        // A bot names every place a channel, also the conversation it is in.
        const link: ChatLink = talks?.some((t) => t.id === to.id)
          ? { ...to, kind: "dm" }
          : to;
        backOf(router.history).clear(() => {
          if (link.drivePath === drivePathOf(window.location.pathname))
            router.history.replace(linkTo(link));
          else router.history.push(linkTo(link));
        });
      },
    }),
    [talks, state, me.id, router],
  );

  // What a bot's answer names opens in this tab, and back leads here again.
  const door = useDoor(router.history, api, way, toast);
  /** What a bot can't say in a channel, one may ask it directly. */
  const askAlone = async (botId: string, questionId: string, known: string) => {
    try {
      // What is known of it here may be cut short.
      const words = await api
        .around(serverId, questionId)
        .then(
          ({ messages }) =>
            messages.find((m) => m.id === questionId && !m.deleted)?.content,
        )
        .catch(() => undefined);
      const name = state.members.find((m) => m.id === botId)?.name ?? "";
      const question = withoutMention(words ?? known, name);
      const id =
        directWith(botId)?.id ?? (await api.startTalk(serverId, [botId], null));
      if (id === talkId) {
        prompts.put(question);
        return;
      }
      // A conversation counts as a chat of its own.
      prompts.putIn(`${writerOf(api, id, me.id)}|${id}`, question);
      await talkStore.refresh(api);
      openTalk(id);
    } catch (e) {
      toast((e as Error).message);
    }
  };

  const manage = async (
    actions: Array<{ type: string; input: Record<string, unknown> }>,
  ) => {
    await api.manage(serverId, me.id, actions);
    onRefresh();
  };

  // Nothing beside a conversation, nor before it is known which one opens.
  const noPanel = !!talk || waiting || taskId !== null;
  const right = noPanel ? null : searchQuery ? (
    <SearchPanel
      key={searchQuery}
      query={searchQuery}
      state={state}
      onClose={() => setSearchQuery(null)}
      onJump={(channelId, messageId) => {
        const target = state.channels.find((c) => c.id === channelId);
        if (target) selectChannel(target);
        setJumpRequest(messageId);
      }}
    />
  ) : scaleOpen ? (
    <ScaleLabContainer
      state={state}
      lastPageMs={lastPageMs}
      onClose={() => setScaleOpen(false)}
    />
  ) : membersShown && channel?.kind !== "VOICE" ? (
    <MemberList
      state={state}
      presence={presence}
      channel={channel}
      outgoing={outgoing}
    />
  ) : null;
  const drawerOpen = narrow && (navOpen || right !== null);
  // A swipe pulls in the panel of the side it comes from, or pushes the open
  // one back out.
  const swipe = useSwipe(narrow, (to) => {
    if (to === "right") {
      if (right) closeDrawers();
      else {
        // The keyboard would cover the menu.
        (document.activeElement as HTMLElement | null)?.blur();
        setNavOpen(true);
      }
    } else if (navOpen) closeDrawers();
    else if (!right && !talk && channel?.kind !== "VOICE")
      setMobileMembers(true);
  });

  // Going back closes a drawer on a phone, and so does Escape, as it closes a
  // dialog.
  useBack(drawerOpen, closeDrawers);
  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeDrawers();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [drawerOpen, closeDrawers]);

  if (refused) {
    return (
      <KeptOut why={refused} onSignIn={onSignIn} onRetry={() => knock(0)} />
    );
  }

  // On a phone the chat then has the whole screen (see style.css). Without a
  // channel there is no ☰ to bring Connect's bar of apps back, so it stays.
  const screen = (
    <div
      className="contents"
      data-full-view={!navOpen && (talk || channel) ? "" : undefined}
      {...swipe}
    >
      {/* On a phone the channel list slides in from the left, over the chat. */}
      <div
        className={`md:contents! max-md:absolute! max-md:inset-y-0! max-md:left-0! max-md:z-40! max-md:flex! max-md:w-[min(85vw,320px)]! max-md:shadow-2xl! max-md:transition-transform! max-md:duration-200! max-md:*:w-full! ${
          navOpen ? "max-md:translate-x-0!" : "max-md:-translate-x-full!"
        }`}
        inert={narrow && !navOpen ? true : undefined}
      >
        <ChannelSidebar
          serverName={name}
          state={state}
          channelId={talk || waiting ? null : (channel?.id ?? null)}
          me={me}
          presence={presence}
          hasVoice={hasVoice}
          talks={
            canTalk && (
              <TalkList
                talks={talks ?? []}
                catchingUp={talksCatchingUp}
                me={me}
                openId={talkId}
                calling={calling}
                onOpen={openTalk}
                onStart={() => setStartingTalk(true)}
              />
            )
          }
          call={call}
          talkInCall={
            talkInCall
              ? {
                  name: talkTitle(talkInCall, me.id),
                  onOpen: () => openTalk(talkInCall.id),
                }
              : null
          }
          unread={unread}
          mentionCounts={mentionCounts}
          muted={muted || deafened}
          deafened={deafened}
          onSelect={selectChannel}
          onAddChannel={(categoryId) => setAddingChannel(categoryId)}
          onOpenSettings={() => setSettingsOpen(true)}
          onOpenNotifications={() => setNotifyOpen(true)}
          onEditProfile={() => setProfileOpen(true)}
          onToggleMute={toggleMute}
          onToggleDeafen={toggleDeafen}
        />
      </div>
      {talk ? (
        <TalkView
          key={talk.id}
          talk={talk}
          me={me}
          api={api}
          serverId={serverId}
          state={state}
          checksIdentity={checksIdentity}
          onOpenNav={() => setNavOpen(true)}
          onOpen={openTalk}
          notify={toast}
          jumpRequest={jumpRequest}
          onJump={setJumpRequest}
          callPlace={callPlace}
          muted={muted || deafened}
          onToggleMute={toggleMute}
          taskId={taskId}
          onTask={openTask}
        />
      ) : waiting ? (
        <Returning
          onOpenNav={() => setNavOpen(true)}
          instead={channel ?? null}
          onInstead={selectChannel}
        />
      ) : channel ? (
        channel.kind === "VOICE" ? (
          <VoiceStage
            channel={channel}
            me={me}
            members={state.members}
            presence={presence}
            available={features === null ? null : features.voice}
            call={call?.target?.channelId === channel.id ? call : null}
            muted={muted || deafened}
            onJoin={() => joinVoice(channel)}
            onLeave={voice.leave}
            onHear={() => void voice.hear()}
            onCamera={(on) => void voice.setCamera(on)}
            onFlipCamera={() => void voice.flipCamera()}
            onScreen={(on) => void voice.setScreen(on)}
            onHand={voice.setHand}
            onReact={(emoji) =>
              void api
                .callReact(serverId, channel.id, me.id, emoji)
                .catch(() => undefined)
            }
            onAgree={(agreed) => void voice.standBy(agreed)}
            onToggleMute={toggleMute}
            onOpenNav={() => setNavOpen(true)}
            onError={toast}
          />
        ) : (
          <ChatView
            key={channel.id}
            state={state}
            channel={channel}
            stats={stats}
            membersOpen={
              membersShown && !scaleOpen && !searchQuery && taskId === null
            }
            onOpenNav={() => setNavOpen(true)}
            scaleOpen={scaleOpen}
            jumpRequest={jumpRequest}
            onJumpHandled={() => setJumpRequest(null)}
            onToggleMembers={() => {
              setScaleOpen(false);
              setSearchQuery(null);
              setRoom(null);
              if (narrow) setMobileMembers((v) => !v);
              // The room was in their place: now they show.
              else setMembersOpen(taskId !== null || !membersOpen);
            }}
            onToggleScale={() => {
              setSearchQuery(null);
              setRoom(null);
              setScaleOpen(!scaleOpen);
            }}
            onSearch={(q) => {
              setScaleOpen(false);
              setRoom(null);
              setSearchQuery(q);
            }}
            taskId={taskId}
            onTask={openTask}
            notify={toast}
            onPageTime={setLastPageMs}
            onOpenAccess={(c) => setAccessChannelId(c.id)}
            silenced={
              counts?.channels.find((c) => c.channelId === channel.id)?.muted ??
              false
            }
            onOpenNotifications={() => setNotifyOpen(true)}
            offHere={
              !!address && (pushHere === "off" || pushHere === "not-allowed")
            }
            notice={
              address && (
                <NotificationAsk
                  key={address}
                  api={api}
                  serverId={serverId}
                  address={address}
                  alone={state.members.length < 2}
                  settings={pushSettings}
                  onChange={changePushSettings}
                />
              )
            }
          />
        )
      ) : (
        <div className="flex flex-1 items-center justify-center bg-[var(--pc-chat)] text-[var(--pc-text-2)]">
          This server has no channels yet.
        </div>
      )}
      {right && (
        // On a phone the right panel slides in from the right, over the chat.
        <div className="md:contents! max-md:absolute! max-md:inset-y-0! max-md:right-0! max-md:z-40! max-md:flex! max-md:w-[min(92vw,420px)]! max-md:shadow-2xl! max-md:*:w-full!">
          {right}
        </div>
      )}
      {drawerOpen && (
        <button
          type="button"
          aria-label="Close panel"
          className="absolute inset-0 z-30 bg-black/55 md:hidden!"
          onClick={closeDrawers}
        />
      )}

      {startingTalk && (
        <StartTalkDialog
          state={state}
          me={me}
          checksIdentity={checksIdentity}
          onClose={() => setStartingTalk(false)}
          onStart={async (userIds, title) => {
            await startTalk(userIds, title);
            setStartingTalk(false);
          }}
        />
      )}
      {card && (
        <ProfileCard
          key={card.person.id}
          profile={card}
          state={state}
          presence={presence}
          me={me}
          checksIdentity={checksIdentity}
          canWrite={canTalk}
          onClose={closeCard}
          onEdit={() => {
            closeCard();
            setProfileOpen(true);
          }}
          onMessage={
            openDirect &&
            (() => {
              closeCard();
              void openDirect().catch((e: Error) => toast(e.message));
            })
          }
          onAsk={
            !isBot(card.person.id) || !prompts.ready()
              ? null
              : (question) => {
                  const { id, name } = card.person;
                  closeCard();
                  const alone = talk && otherIn(talk, me.id)?.userId === id;
                  const now = state.members.find((m) => m.id === id)?.name;
                  prompts.put(
                    alone
                      ? question
                      : `@${mentionHandle(now ?? name)} ${question}`,
                  );
                }
          }
          quiet={cardQuiet}
          onCall={
            openDirect && callPlace && !isBot(card.person.id)
              ? (video) => {
                  const title = card.person.name;
                  closeCard();
                  void openDirect()
                    .then((id) => calls.call(callPlace, { id, title }, video))
                    .catch((e: Error) => toast(e.message));
                }
              : null
          }
        />
      )}
      {addingChannel !== undefined && (
        <CreateChannelDialog
          state={state}
          meId={me.id}
          categoryId={addingChannel}
          hasVoice={hasVoice}
          onClose={() => setAddingChannel(undefined)}
          onCreate={async (input) => {
            const id = generateId();
            const { name, kind, categoryId, topic } = input;
            const access = input.private
              ? [
                  {
                    type: "SET_CHANNEL_PRIVACY",
                    input: { channelId: id, private: true },
                  },
                  {
                    type: "SET_CHANNEL_ACCESS",
                    input: { channelId: id, memberId: me.id, level: "ADMIN" },
                  },
                  ...input.memberIds.map((memberId) => ({
                    type: "SET_CHANNEL_ACCESS",
                    input: { channelId: id, memberId, level: "WRITE" },
                  })),
                ]
              : [];
            await manage([
              {
                type: "ADD_CHANNEL",
                input: { id, name, kind, categoryId, topic: topic || null },
              },
              ...access,
            ]);
            setAddingChannel(undefined);
            way.go({ channelId: id });
          }}
        />
      )}
      {showsSettings && (
        <ServerSettings
          key={botReturn ? "back" : "settings"}
          back={botReturn}
          state={state}
          fallbackName={name}
          me={me}
          api={api}
          serverId={serverId}
          driveId={driveId}
          checksIdentity={checksIdentity}
          features={features}
          onManage={manage}
          onOpenAccess={(c) => setAccessChannelId(c.id)}
          onAddChannel={() => {
            closeSettings();
            setAddingChannel(null);
          }}
          onClose={closeSettings}
        />
      )}
      {accessChannel && (
        <ChannelAccessDialog
          key={`access-${accessChannel.id}`}
          state={state}
          channel={accessChannel}
          meId={me.id}
          outgoing={outgoingAsked}
          onManage={manage}
          onClose={() => setAccessChannelId(null)}
        />
      )}
      {notifyOpen && (
        <NotificationSettings
          api={api}
          serverId={serverId}
          address={address}
          channel={
            !talk && channel && channel.kind !== "VOICE" ? channel : null
          }
          settings={pushSettings}
          hasVoice={hasVoice}
          onChange={changePushSettings}
          onClose={() => setNotifyOpen(false)}
        />
      )}
      {profileOpen && profile?.fromRenown && (
        <RenownProfileDialog
          userId={me.id}
          name={me.name}
          color={me.color}
          names={own?.names ?? []}
          chosen={own?.name ?? null}
          onChoose={async (kind) => {
            await api.chooseName(serverId, kind);
            onRefresh();
          }}
          editUrl={editUrl}
          onClose={() => {
            setProfileOpen(false);
            setNameError(null);
          }}
        />
      )}
      {profileOpen && !profile?.fromRenown && (
        <ProfileDialog
          firstRun={false}
          userId={me.id}
          renownUrl={me.signedIn && checksIdentity ? editUrl : null}
          initialName={me.name}
          initialColor={me.color}
          checkName={(name) => nameProblem(state.members, me.id, name)}
          error={nameError}
          onClose={() => {
            setProfileOpen(false);
            setNameError(null);
          }}
          onSave={(name, color) => {
            setNameError(null);
            onSaveProfile(name, color);
            if (isMember) void join({ ...me, name, color }, true);
            setProfileOpen(false);
          }}
        />
      )}

      <NewsNotes
        notes={notes}
        hideText={(news) =>
          !!address &&
          !!pushDevice.fromPage(
            api,
            news.place === "channel" ? news.serverId : null,
            address,
          )?.hideText
        }
        isUsed={active}
        isInCall={!!talkInCall && talkInCall.id === talkId}
        onOpen={openNews}
        onDismiss={dismissNews}
      />
      <div
        className="pointer-events-none absolute bottom-20 right-6 z-40 flex flex-col items-end gap-2"
        aria-live="polite"
      >
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`pc-panel-in pointer-events-auto max-w-sm rounded-lg border px-4 py-2.5 text-[14px] shadow-xl ${
              t.good
                ? "border-white/15 bg-[var(--pc-raised)]"
                : "border-[var(--pc-danger)]/40 bg-[#2b1d2a]"
            }`}
          >
            {t.text}
          </div>
        ))}
      </div>
    </div>
  );
  return (
    <ShowProfile.Provider value={showProfile}>
      <ChatLinks.Provider value={links}>
        <SourceDoor value={door}>
          <AskAlone value={canTalk ? askAlone : null}>
            <FileHost>{screen}</FileHost>
          </AskAlone>
        </SourceDoor>
      </ChatLinks.Provider>
    </ShowProfile.Provider>
  );
}

/** How sources in other apps are opened from this chat. */
function useDoor(
  history: RouterHistory,
  api: ChatApi,
  way: Way,
  toast: (text: string, good?: boolean) => void,
) {
  /** Counts the clicks: only the last one opens something. */
  const clicks = useRef(0);
  useEffect(
    () => () => {
      clicks.current++;
    },
    [],
  );
  return useMemo(() => {
    const driveUrl = (driveId: string) => driveUrlOf(api.graphqlBase, driveId);
    return {
      driveUrl,
      open: async (source: Source, app: string | null) => {
        const nth = ++clicks.current;
        const from = way.get();
        const name = app ?? "This app";
        const refused = await bringSource(
          source,
          driveUrl(source.driveId),
          name,
          (text) => toast(text, true),
        );
        if (refused?.problem) toast(refused.problem);
        // They may have gone somewhere else meanwhile.
        if (refused || nth !== clicks.current || way.get() !== from) return;
        const place = placeWatch.now();
        backOf(history).clear(() => {
          rememberPlace(history, place);
          openSource(source);
        });
      },
    };
  }, [history, api, way, toast]);
}

/** Polls the whole server's stats only while the Scale Lab is open. */
function ScaleLabContainer({
  state,
  lastPageMs,
  onClose,
}: {
  state: ServerState;
  lastPageMs: number | null;
  onClose: () => void;
}) {
  const { stats, refresh } = useStats(null, 2500);
  return (
    <ScaleLab
      state={state}
      stats={stats}
      lastPageMs={lastPageMs}
      onRefresh={refresh}
      onClose={onClose}
    />
  );
}

export type { Me };
