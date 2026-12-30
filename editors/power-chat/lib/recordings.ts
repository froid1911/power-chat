/** The recorded calls of a voice channel, kept up to date. */
import { useCallback, useEffect, useState } from "react";
import type { MeetingLine, Recording, Recordings } from "./api.js";
import { useChat, useChatEvents } from "./chat.js";

const NONE: Recordings = { canRecord: false, items: [] };
/** For what an event didn't tell, as after a lost connection. */
const AGAIN_MS = 30_000;

/** Null for a call in a conversation, which can't be recorded. */
export function useRecordings(
  channelId: string | null,
  /** Whoever is in the call is told in a hidden tab, too. */
  inCall: boolean,
): {
  recordings: Recordings;
  refresh: () => void;
} {
  const { api, me, serverId, features } = useChat();
  const [state, setState] = useState<{ of: string; value: Recordings }>({
    of: "",
    value: NONE,
  });
  const [round, setRound] = useState(0);
  const refresh = useCallback(() => setRound((n) => n + 1), []);
  // Not only where recording is set up now: one that runs has to show.
  const on = features?.voice ?? false;
  useEffect(() => {
    if (!on || !channelId) return;
    let live = true;
    const load = () =>
      api
        .recordings(serverId, channelId, me.id)
        .then((value) => live && setState({ of: channelId, value }))
        .catch(() => undefined);
    void load();
    const again = () => {
      if (inCall || !document.hidden) void load();
    };
    const timer = setInterval(again, AGAIN_MS);
    document.addEventListener("visibilitychange", again);
    return () => {
      live = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", again);
    };
  }, [api, serverId, channelId, me.id, on, round, inCall]);
  useChatEvents((event) => {
    if (event.kind === "RECORDING" && event.channelId === channelId) refresh();
  });
  return {
    recordings: on && channelId && state.of === channelId ? state.value : NONE,
    refresh,
  };
}

/** Minutes and seconds, with hours once there are any. */
export function clock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const two = (n: number) => String(n).padStart(2, "0");
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor(total / 60) % 60;
  return hours > 0
    ? `${hours}:${two(minutes)}:${two(total % 60)}`
    : `${minutes}:${two(total % 60)}`;
}

export type Turn = {
  speakerId: string;
  speakerName: string;
  lines: MeetingLine[];
};

/** What one person says until someone else does, under one name. */
export function turnsOf(lines: readonly MeetingLine[]): Turn[] {
  const turns: Turn[] = [];
  for (const line of lines) {
    const last = turns.at(-1);
    if (last?.speakerId === line.speakerId) last.lines.push(line);
    else {
      turns.push({
        speakerId: line.speakerId,
        speakerName: line.speakerName,
        lines: [line],
      });
    }
  }
  return turns;
}

/** The transcript to paste elsewhere. */
export function asText(lines: readonly MeetingLine[]): string {
  return turnsOf(lines)
    .map(
      (turn) =>
        `[${clock(turn.lines[0].startMs)}] ${turn.speakerName}: ${turn.lines
          .map((line) => line.text)
          .join(" ")}`,
    )
    .join("\n\n");
}

/** What a meeting says about the knowledge vault, and why it isn't there. */
export function vaultNote(
  recording: Pick<Recording, "vault" | "state" | "mine">,
  isPrivate: boolean,
): string | null {
  const { vault, state, mine } = recording;
  if (!vault) return null;
  const name = `the vault ${vault.driveName}`;
  switch (vault.state) {
    case "SENT":
      return `In ${name}.`;
    case "COMING":
      return `On its way to ${name}.`;
    case "LATE":
      return `Not in ${name} yet: the workflow that brings it there hasn't done so. Whoever manages the server sees more under Server settings, Meetings.`;
    case "TOLD":
      return `Goes to ${name} once its text is complete.`;
    case "HAND":
      if (state !== "READY" && state !== "INCOMPLETE") {
        return `Goes to ${name} only if someone sends it.`;
      }
      return `Not in ${name}: ${
        state === "INCOMPLETE"
          ? "a part of the text is missing"
          : isPrivate
            ? "this room is private"
            : "this room is or was private"
      }, so it goes there only when ${mine ? "you send it" : "who started it or manages the room sends it"}.`;
    case "NOT_TOLD":
      return `Not in ${name}: its people weren't told about the vault when they agreed, so it stays here.`;
    case "EMPTY":
      return `Not in ${name}: nobody who agreed to be recorded said anything.`;
    case "OFF":
      return `Not in ${name}: meetings no longer go there.`;
  }
}

/** What someone reads before they agree, when the text may go further. */
export function vaultNotice(
  recording: Pick<Recording, "vault">,
  summarizedBy: string | null,
): string | null {
  const { vault } = recording;
  if (!vault || vault.state === "NOT_TOLD" || vault.state === "OFF") {
    return null;
  }
  const summary = summarizedBy ? ` and a summary by ${summarizedBy}` : "";
  return `The text with your name${summary} ${
    vault.state === "HAND" ? "may also be sent" : "also goes"
  } to the knowledge vault ${vault.driveName}, for everyone who can open it. What is there stays there, even if you take this back later.`;
}
