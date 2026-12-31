/** One chat on the screen: its channels, what is open, and what is beside it. */
import { useLocation, useRouter } from "@tanstack/react-router";
import { generateId } from "document-model";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import {
  ChannelPictures,
  useChannelPictures,
} from "../lib/channel-pictures.js";
import type { ChatMessage, PushSettings } from "../lib/api.js";
import { useClock24h } from "../lib/clock.js";
import { dateOf, shortTime } from "../lib/format.js";
import {
  type ForwardSource,
  formatForwardedMessage,
  partitionAttachments,
} from "../lib/forward.js";
import {
  hearInTalk,
  missedInTalks,
  useChat,
  useChatEvents,
  useCourier,
  useBotsHere,
  useBotUpkeep,
  usePresence,
  useStats,
  writerOf,
} from "../lib/chat.js";
import { audioSettings, useAudioSettings } from "../lib/audio-settings.js";
import { whenThereIsRoom } from "../lib/retry.js";
import { backOf, useBack } from "../lib/back.js";
import { isCallNote } from "../lib/call-note.js";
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
  useTalksConnected,
} from "../lib/use-talks.js";
import { mentions } from "../lib/mentions.js";
import { replies, takesText } from "../lib/drafts.js";
import { prompts } from "../lib/prompts.js";
import { useBotLogin } from "../lib/use-bot-login.js";
import { nameProblem } from "../lib/names.js";
import { useNarrow, useRoomy } from "../lib/narrow.js";
import { useInertSoon, useLeaving, useStanding } from "../lib/leaving.js";
import { useBarHeight, usePageMark } from "../lib/page-mark.js";
import { useNoStrayFiles } from "../lib/file-drag.js";
import { SidebarClosed, useSidebar } from "../lib/sidebar.js";
import { useSwipe } from "../lib/swipe.js";
import { useActive } from "../lib/active.js";
import {
  ChatLinks,
  type ChatLink,
  linkTo,
  placeIn,
  withoutPlace,
} from "../lib/links.js";
import { drivePathOf } from "../lib/push.js";
import { SourceDoor } from "../lib/open-source.js";
import { pullDrive } from "../lib/sync-pull.js";
import { AskAlone, withoutMention } from "../lib/private-question.js";
import { wantsSound } from "../lib/sound.js";
import { chimer, playRoomSound } from "../lib/use-sound.js";
import { hushShown, newsOf, useNews } from "../lib/use-news.js";
import type { News } from "../lib/news.js";
import { plainError } from "../lib/plain-error.js";
import { usePushHere, usePushRenewal } from "../lib/push-browser.js";
import { unreadStore, useUnread } from "../lib/unread.js";
import { WaitingElsewhere, waitingElsewhere } from "../lib/waiting.js";
import {
  mayTalk,
  showing,
  useOnTheWay,
  useReturn,
  useWhere,
} from "../lib/where.js";
import {
  useFormerNames,
  useNames,
  useOwnProfile,
  usePictures,
  useProfile,
  useRenownEditUrl,
} from "../lib/profiles.js";
import {
  can,
  atLeast,
  canPostIn,
  channelLevel,
  mentionsAll,
  visibleChannels,
  type Channel,
  type ServerState,
} from "../lib/server.js";
import { ChannelSidebar } from "./ChannelSidebar.js";
import { ChatView } from "./ChatView.js";
import {
  ChannelAccessDialog,
  CreateChannelDialog,
  NotificationSettings,
  ProfileDialog,
  RenownProfileDialog,
  ScaleLab,
  ServerSettings,
  VoiceStage,
  warmParts,
} from "./parts.js";
import { FileHost } from "./FileHost.js";
import { ForwardDialog } from "./ForwardDialog.js";
import { InstallAsk, useAppHere } from "./InstallApp.js";
import { MemberList } from "./MemberList.js";
import { NotificationAsk } from "./NotificationAsk.js";
import { SearchPanel } from "./SearchPanel.js";
import { Returning } from "./Returning.js";
import { KeptOut } from "./KeptOut.js";
import { PersonCard } from "./PersonCard.js";
import { ShowProfile, type ShownProfile } from "./ProfileCard.js";
import { StartTalkDialog, TalkList, TalkView } from "./Talks.js";
import { useDoor } from "../lib/use-door.js";
import { useMembership } from "../lib/use-membership.js";
import { useReadMarks } from "../lib/use-read-marks.js";
import { useToasts } from "../lib/use-toasts.js";
import { Toasts } from "./Toasts.js";
import { useStored } from "../lib/use-stored.js";

export function ServerScreen({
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
  /** Resolves once what the server has by now shows. */
  onRefresh: () => Promise<void>;
  onSaveProfile: (name: string, color: string) => void;
  onSignIn: () => void;
}) {
  const { api, me, serverId, features, writer, connected } = useChat();
  const channelPictures = useChannelPictures(state);
  useCourier(api, me.id);
  useEffect(warmParts, []);
  // Where this person was in this chat last time, and is now.
  const [here, way] = useWhere(serverId, me.id);
  const [membersOpen, setMembersOpen] = useStored("power-chat:members", true);
  const [scaleOpen, setScaleOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState<string | null>(null);
  const [searchRound, setSearchRound] = useState(0);
  const [jumpRequest, setJumpRequest] = useState<string | null>(null);
  /** The direct conversation that is open, over the channel. */
  const talkId = here.talkId;
  const { muted, deafened } = useAudioSettings();
  const [addingChannel, setAddingChannel] = useState<string | null | undefined>(
    undefined,
  );
  const [settingsOpen, setSettingsOpen] = useState(false);
  // How often Roles was asked for: each time the settings open there anew.
  const [rolesAsked, setRolesAsked] = useState(0);
  const [profileOpen, setProfileOpen] = useState(false);
  // The server's reason for refusing the name last saved, such as it being taken.
  const [nameError, setNameError] = useState<string | null>(null);
  // On a phone the channel list and the right panel are drawers over the chat.
  const narrow = useNarrow();
  useNoStrayFiles();
  const [navOpen, setNavOpen] = useState(false);
  const [sidebarClosed, toggleSidebar] = useSidebar();
  const [mobileMembers, setMobileMembers] = useState(false);
  const membersShown = narrow ? mobileMembers : membersOpen;
  // What waits in each channel, as the server counts it from where this
  // person last read: it survives reloads and follows them across devices.
  const { unread: counts, markRead, bump } = useUnread(api, serverId);
  useEffect(
    () => (connected ? unreadStore.countsHere(api, serverId) : undefined),
    [api, serverId, connected],
  );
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
  const { toasts, toast } = useToasts();
  const [lastPageMs, setLastPageMs] = useState<number | null>(null);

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
  const talksConnected = useTalksConnected(canTalk ? api : null);
  useEffect(() => missedInTalks(api, me.id), [api, me.id, talksConnected]);

  // A reply left in a chat that is gone doesn't keep the page from its update.
  useEffect(() => {
    const listed = talks && !talksCatchingUp ? talks.map((t) => t.id) : null;
    const channels = state.channels.filter((c) => canPostIn(state, me.id, c));
    replies.goBy((chat) =>
      takesText(chat, {
        channelKey: (id) => `${writer}|${id}`,
        talkKey: (id) => `${writerOf(api, id, me.id)}|${id}`,
        channels: channels.map((c) => c.id),
        talks: listed,
      }),
    );
  }, [api, me.id, writer, state, talks, talksCatchingUp]);

  const router = useRouter();
  const { searchStr } = useLocation();
  /** Where a link in the address leads, until it was followed. */
  const asked = useMemo(() => placeIn(searchStr), [searchStr]);
  const { wanted: wantedTalk } = useCalls();
  const onTheWay = useOnTheWay(talksHere === false ? null : wantedTalk);
  // What shows, and the channel that counts as read by that: none that is
  // there for a moment only, on the way to somewhere else.
  const {
    talk,
    waiting,
    readId: openChannelId,
  } = showing(here, talks, channel, !!asked || onTheWay);
  /** The channel that the list shows as open. */
  const listOpenId = talk || waiting ? null : (channel?.id ?? null);
  const elsewhere = waitingElsewhere(counts, talks, shown, {
    channelId: listOpenId,
    talkId,
  });

  /** The room of a bot's longer work, beside the chat that it is in. */
  const [room, setRoom] = useState<{ chat: string; taskId: string } | null>(
    null,
  );
  const roomy = useRoomy();
  const chatHere = talk?.id ?? (waiting ? null : (channel?.id ?? null));
  const offersInstall = useAppHere({
    ...{ serverId, address, pushHere },
    isDrawn: chatHere !== null,
    inChannel: openChannelId !== null,
  });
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

  const active = useActive();
  const { onShown, read } = useReadMarks({
    openId: openChannelId,
    // Counted for a muted channel too: it is read all the same.
    hasNews: !!counts?.channels.some(
      (c) => c.channelId === openChannelId && c.unread > 0,
    ),
    active,
    markRead,
  });

  const [startingTalk, setStartingTalk] = useState(false);
  const [forwarding, setForwarding] = useState<{
    message: ChatMessage;
    source: ForwardSource;
  } | null>(null);
  const nameOf = useNames();
  const is24h = useClock24h();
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
      setJumpRequest(null);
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
  const directWith = (userId: string | undefined) =>
    talks?.find(
      (t) => t.kind === "DIRECT" && otherIn(t, me.id)?.userId === userId,
    );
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
  // What is new where they don't look: a sound, or a notification.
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
  const tellNews = useNews({ api, address, driveId, active, open: openNews });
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
      if (open) {
        hushShown(event.message.id, active);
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
  useBotUpkeep(state);
  const botsHere = useBotsHere();

  const presence = usePresence();
  // The page's call, if it is in this server or in a conversation.
  const pageCall = useVoice();
  const talkInCall = talks?.find((t) => isIn(pageCall, t.id));
  const call =
    talkInCall || pageCall.target?.serverId === serverId ? pageCall : null;
  const callServerId = talkInCall?.id ?? serverId;
  const callOpen = talkInCall
    ? talkInCall.id === talk?.id
    : !talk && !!call && call.target?.channelId === channel?.id;
  // Without a channel there is no button that brings the sidebar back.
  const isListAway = !narrow && sidebarClosed && !!(talk || waiting || channel);
  // The call's buttons are in the list, or in the call's own channel.
  const callButtonsShown = (narrow ? navOpen : !isListAway) || callOpen;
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
      channel.kind !== "VOICE" &&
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
    setRolesAsked(0);
    botReturned();
  };
  const openRoles = () => {
    // Closed first: the focus is back at its button, where the settings return it.
    flushSync(() => setAccessChannelId(null));
    botReturned();
    setRolesAsked((times) => times + 1);
    setSettingsOpen(true);
  };

  const openMessage = (channelId: string, messageId: string) => {
    const target = state.channels.find((c) => c.id === channelId);
    if (target) selectChannel(target);
    // There a panel would cover the message.
    if (narrow) closeDrawers();
    setJumpRequest(messageId);
  };

  const isMember = state.members.some((m) => m.id === me.id);
  const nameTaken = useCallback((why: string) => {
    setNameError(why);
    setProfileOpen(true);
  }, []);
  const { join, refused, knock } = useMembership({
    api,
    serverId,
    me,
    isMember,
    onRefresh,
    onNameTaken: nameTaken,
    toast,
  });

  useChatEvents((event) => {
    if (event.kind === "SERVER_UPDATED") {
      void onRefresh();
      // Connect's own copy of the chat is asked for only now and then.
      if (driveId) pullDrive(driveId);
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
        all: mentionsAll(state)(event.message.authorId),
      }) || event.message.reply?.authorId === me.id;
    const shown = channelId === openChannelId && !document.hidden;
    if (shown) hushShown(event.message.id, active);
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
    // Their other pages are about to count a mention, so it doesn't wait.
    if (!read(channelId, event.message.createdAt, mention))
      bump(channelId, mention);
  });

  const selectChannel = (next: Channel) => {
    way.go({ channelId: next.id, talkId: null });
    // One that is still under way was for the channel before.
    setJumpRequest(null);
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
      canOpen: ({ drivePath, kind, id }: ChatLink) => {
        if (kind === "dm") return Boolean(talks?.some((t) => t.id === id));
        if (drivePath !== drivePathOf(window.location.pathname)) return true;
        return visibleChannels(state, me.id, true).some((c) => c.id === id);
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
      const others = state.members.filter((m) => m.id !== botId);
      const question = withoutMention(
        words ?? known,
        name,
        others.map((m) => m.name),
      );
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
      toast(plainError(e, "open this conversation"));
    }
  };

  const manage = async (
    actions: Array<{ type: string; input: Record<string, unknown> }>,
  ) => {
    await api.manage(serverId, me.id, actions);
    void onRefresh();
  };

  // Nothing beside a conversation, nor before it is known which one opens.
  const noPanel = !!talk || waiting || taskId !== null;
  const right = noPanel ? null : searchQuery ? (
    <SearchPanel
      key={searchQuery}
      query={searchQuery}
      round={searchRound}
      state={state}
      onClose={() => setSearchQuery(null)}
      onJump={openMessage}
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
      bots={botsHere}
    />
  ) : null;
  /** Not while something else has their place. */
  const membersInSight =
    membersShown && !scaleOpen && !searchQuery && taskId === null;
  const drawerOpen = narrow && (navOpen || right !== null);
  // Both leave with the drawer, not before it.
  const nav = useLeaving(narrow && navOpen);
  const scrim = useLeaving(drawerOpen);
  const openNav = () => (narrow ? setNavOpen(true) : toggleSidebar());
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
  const standing = useStanding(scrim);
  useBack(standing > 0, closeDrawers, standing);
  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeDrawers();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [drawerOpen, closeDrawers]);

  // On a phone the chat then has the whole screen (see style.css), and
  // Connect's bar of apps comes and goes with the channel list. Without a
  // channel there is no ☰ to bring the bar back, so it stays.
  const isFull = !!(talk || channel);
  usePageMark("data-power-chat-full", !refused && isFull);
  usePageMark("data-power-chat-nav", !refused && nav !== null);
  usePageMark("data-power-chat-nav-leaving", !refused && nav === "leaving");
  usePageMark("data-power-chat-nav-alone", !refused && !isFull && nav !== null);
  const list = useRef<HTMLDivElement>(null);
  useInertSoon(list, narrow && !navOpen);
  useBarHeight(!refused && nav !== null, list);
  // Where one gets to the profile, which has Reload, pulling down does nothing.
  usePageMark(
    "data-power-chat-reload",
    !refused && (navOpen || !!(talk || waiting || channel)),
  );

  if (refused) {
    return (
      <KeptOut why={refused} onSignIn={onSignIn} onRetry={() => knock(0)} />
    );
  }

  const screen = (
    // On a phone a box of its own: a browser asks a page about a finger only
    // where a listener's element lies, and `contents` lies nowhere. It then
    // took each swipe for a scroll, whatever we said, and the next tap for the
    // end of it: the list needed two taps to go.
    <div className="flex min-w-0 flex-1 md:contents!" {...swipe}>
      {/* On a phone the channel list slides in from the left, over the chat. */}
      <div
        ref={list}
        // How it slides goes by data-list-in. With another class the browser
        // would go over the styles of the whole list before the first movement.
        className={`${isListAway ? "md:hidden!" : "md:contents!"} max-md:absolute! max-md:top-0! max-md:bottom-[var(--pc-bar,0px)]! max-md:left-0! max-md:z-40! max-md:flex! max-md:w-[min(85vw,320px)]! max-md:shadow-2xl! max-md:transition-transform! max-md:duration-200! max-md:*:w-full! max-md:translate-x-0! max-md:not-data-list-in:-translate-x-full!`}
        data-list-in={navOpen || undefined}
      >
        <ChannelSidebar
          serverName={name}
          state={state}
          channelId={listOpenId}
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
          callOpen={callOpen}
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
          onOpenNav={openNav}
          onOpen={openTalk}
          notify={toast}
          jumpRequest={jumpRequest}
          onJump={setJumpRequest}
          callPlace={callPlace}
          muted={muted || deafened}
          onToggleMute={toggleMute}
          taskId={taskId}
          onTask={openTask}
          onForward={(message) =>
            setForwarding({
              message,
              source: { kind: "dm", id: talk.id, talk },
            })
          }
        />
      ) : waiting ? (
        <Returning
          onOpenNav={openNav}
          instead={channel ?? null}
          onInstead={selectChannel}
        />
      ) : channel ? (
        channel.kind === "VOICE" ? (
          <VoiceStage
            mayTalk={
              can(state, me.id, "CONNECT_VOICE") &&
              (!channel.private ||
                atLeast(channelLevel(state, me.id, channel), "WRITE"))
            }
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
            onOpenNav={openNav}
            onError={toast}
          />
        ) : (
          <ChatView
            key={channel.id}
            state={state}
            channel={channel}
            stats={stats}
            membersOpen={membersInSight}
            onOpenNav={openNav}
            scaleOpen={scaleOpen}
            jumpRequest={jumpRequest}
            onJumpHandled={() => setJumpRequest(null)}
            onShown={onShown}
            onToggleMembers={() => {
              setScaleOpen(false);
              setSearchQuery(null);
              setRoom(null);
              if (narrow) setMobileMembers((v) => !v);
              else setMembersOpen(!membersInSight);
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
              setSearchRound((n) => n + 1);
            }}
            taskId={taskId}
            onTask={openTask}
            onForward={(message) =>
              setForwarding({
                message,
                source: { kind: "channel", id: channel.id, channel },
              })
            }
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
                  otherwise={offersInstall && <InstallAsk />}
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
      {/* In a place of its own: put in between the others, it would have the
          browser go over the styles of the whole chat. */}
      <div className="contents">
        {scrim && (
          <button
            type="button"
            aria-label="Close panel"
            className={`pc-scrim absolute inset-0 z-30 bg-black/55 md:hidden! ${scrim === "leaving" ? "pc-leaving" : ""}`}
            inert={scrim === "leaving"}
            onClick={closeDrawers}
          />
        )}
      </div>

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
      {forwarding && (
        <ForwardDialog
          message={forwarding.message}
          source={forwarding.source}
          server={state}
          talks={talks ?? []}
          meId={me.id}
          canTalk={canTalk}
          checksIdentity={checksIdentity}
          features={features}
          onClose={() => setForwarding(null)}
          onSend={async (target, note, idFor) => {
            const { message, source } = forwarding;
            const { sendable, skipped } = partitionAttachments(
              message.attachments,
              features,
            );
            const sourceLink =
              source.kind === "dm"
                ? `?dm=${encodeURIComponent(source.id)}&message=${encodeURIComponent(message.id)}`
                : `?channel=${encodeURIComponent(source.id)}&message=${encodeURIComponent(message.id)}`;
            const when = `${dateOf(message.createdAt)}, ${shortTime(message.createdAt, is24h)}`;
            const content = formatForwardedMessage({
              message,
              authorName: nameOf(message.authorId, message.authorName),
              when,
              sourceLink,
              note,
              skippedFilesCount: skipped.length,
            });
            const attachments = sendable.map((file) => ({
              ...file,
              id: generateId(),
            }));
            let targetServerId = serverId;
            let targetChannelId = target.id;
            if (target.kind === "talk") {
              targetServerId = target.id;
              targetChannelId = target.id;
            } else if (target.kind === "person") {
              const id = await api.startTalk(serverId, [target.id], null);
              targetServerId = id;
              targetChannelId = id;
              void talkStore.refresh(api);
            }
            const id = idFor(targetChannelId, content);
            await whenThereIsRoom(() =>
              api.post({
                serverId: targetServerId,
                channelId: targetChannelId,
                content,
                authorId: me.id,
                authorName: me.name,
                authorColor: me.color,
                id,
                attachments,
              }),
            );
            toast(`Forwarded to ${target.label}`, true);
          }}
        />
      )}
      {card && (
        <PersonCard
          key={card.person.id}
          card={card}
          state={state}
          presence={presence}
          checksIdentity={checksIdentity}
          canTalk={canTalk}
          talk={talk ?? null}
          channel={talk || waiting ? undefined : channel}
          callPlace={callPlace}
          directWith={directWith}
          onTalk={openTalk}
          onStartTalk={(userId) => startTalk([userId], null)}
          onEdit={() => {
            closeCard();
            setProfileOpen(true);
          }}
          onClose={closeCard}
          toast={toast}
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
            if (input.picture && channelPictures) {
              try {
                await channelPictures.save(id, input.picture);
              } catch {
                toast("Channel created, but the picture couldn't be saved.");
              }
            }
            setAddingChannel(undefined);
            way.go({ channelId: id, talkId: null });
            setJumpRequest(null);
            setNavOpen(false);
          }}
        />
      )}
      {showsSettings && (
        <ServerSettings
          key={botReturn ? "back" : rolesAsked}
          first={rolesAsked > 0 ? "roles" : "general"}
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
          onOpenMessage={(channelId, messageId) => {
            closeSettings();
            openMessage(channelId, messageId);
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
          bots={botsHere}
          onManage={async (actions) => {
            await api.manage(serverId, me.id, actions);
            // Until it shows, its switches would still offer the old state.
            await onRefresh();
          }}
          onOpenRoles={openRoles}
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
            void onRefresh();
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
          signedIn={!!address}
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

      <Toasts toasts={toasts} />
    </div>
  );
  return (
    <ShowProfile.Provider value={showProfile}>
      <ChatLinks.Provider value={links}>
        <SourceDoor value={door}>
          <AskAlone value={canTalk ? askAlone : null}>
            <ChannelPictures.Provider value={channelPictures}>
              <WaitingElsewhere.Provider value={elsewhere}>
                <SidebarClosed.Provider value={narrow ? null : sidebarClosed}>
                  <FileHost>{screen}</FileHost>
                </SidebarClosed.Provider>
              </WaitingElsewhere.Provider>
            </ChannelPictures.Provider>
          </AskAlone>
        </SourceDoor>
      </ChatLinks.Provider>
    </ShowProfile.Provider>
  );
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
