/** The recorded calls of a voice channel, kept up to date. */
import { useCallback, useEffect, useState } from "react";
import type { MeetingLine, Recordings } from "./api.js";
import { useChat, useChatEvents } from "./chat.js";

const NONE: Recordings = { canRecord: false, items: [] };
/** For what an event didn't tell, as after a lost connection. */
const AGAIN_MS = 30_000;

export function useRecordings(channelId: string): {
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
    if (!on) return;
    let live = true;
    const load = () =>
      api
        .recordings(serverId, channelId, me.id)
        .then((value) => live && setState({ of: channelId, value }))
        .catch(() => undefined);
    void load();
    const timer = setInterval(() => void load(), AGAIN_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [api, serverId, channelId, me.id, on, round]);
  useChatEvents((event) => {
    if (event.kind === "RECORDING" && event.channelId === channelId) refresh();
  });
  return {
    recordings: on && state.of === channelId ? state.value : NONE,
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
