/** Recording a call: the sign, the question to everyone, and what became of it. */
import { useEffect, useRef, useState } from "react";
import type { MeetingLine, Recording } from "../lib/api.js";
import { useChat } from "../lib/chat.js";
import { formatTime, useClock24h } from "../lib/clock.js";
import { plainError } from "../lib/plain-error.js";
import {
  asText,
  clock,
  turnsOf,
  vaultNote,
  vaultNotice,
} from "../lib/recordings.js";
import { useCopied } from "../lib/use-copied.js";
import { voice } from "../lib/voice.js";
import { DriveLink } from "./DriveLink.js";
import { PlayIcon } from "./icons.js";
import type { Member } from "../lib/server.js";
import { useNames } from "../lib/profiles.js";
import {
  Avatar,
  DangerButton,
  GhostButton,
  Modal,
  PrimaryButton,
} from "./ui.js";

/** Seen by everyone who sees the room, for as long as it runs. */
export function RecordingSign({ recording }: { recording: Recording }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <span
      role="status"
      aria-label="This meeting is being recorded"
      className="flex shrink-0 items-center gap-1.5 rounded-full bg-[var(--pc-danger)] px-2.5 py-0.5 text-[13px] font-semibold text-[#2a0a10]"
    >
      <span className="h-2 w-2 animate-pulse rounded-full bg-[#2a0a10]" />
      Recording {clock(now - Date.parse(recording.startedAt))}
    </span>
  );
}

/** Asks until one answers. Nobody is recorded who hasn't agreed. */
export function RecordingQuestion({
  recording,
  onAnswer,
}: {
  recording: Recording;
  onAnswer: (agreed: boolean) => void;
}) {
  const { features } = useChat();
  const vault = vaultNotice(recording, features?.summarizedBy ?? null);
  if (recording.agreed !== null) {
    return (
      <p className="flex shrink-0 flex-wrap items-center justify-center gap-x-2 text-[14px] text-[var(--pc-text-2)]">
        {recording.agreed ? "You're being recorded." : "You aren't recorded."}
        <button
          type="button"
          onClick={() => onAnswer(!recording.agreed)}
          className="font-semibold text-[var(--pc-text)] underline underline-offset-2"
        >
          {recording.agreed ? "Don't record me" : "Record me too"}
        </button>
      </p>
    );
  }
  return (
    <div
      role="alertdialog"
      aria-label="May you be recorded?"
      className="w-full max-w-lg shrink-0 rounded-2xl bg-[var(--pc-raised)] p-4 text-center"
    >
      <p className="text-[15px] font-semibold">
        This meeting is being recorded
      </p>
      <p className="mt-1 text-[14px] text-[var(--pc-text-2)]">
        If you agree, your voice is recorded and turned into text by{" "}
        {features?.transcribedBy ?? "an outside service"}. The recording is
        deleted after {features?.recordingDays ?? 30} days, the text stays.
        Everyone who can see this room can open both. You can take this back at
        any time, after the meeting too: your recording and your words are then
        deleted here.
      </p>
      {vault && (
        <p className="mt-2 text-[14px] text-[var(--pc-text)]">{vault}</p>
      )}
      <div className="mt-3 flex flex-wrap justify-center gap-2">
        <GhostButton onClick={() => onAnswer(false)}>
          Don't record me
        </GhostButton>
        <PrimaryButton onClick={() => onAnswer(true)}>Agree</PrimaryButton>
      </div>
    </div>
  );
}

const STATES: Record<Recording["state"], string> = {
  RECORDING: "Recording now",
  TRANSCRIBING: "Being written down",
  READY: "Ready",
  INCOMPLETE: "Incomplete",
};

const when = (iso: string, is24h: boolean) =>
  formatTime(new Date(iso), is24h, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

/** Where a meeting is besides here, and the way there. */
function VaultLine({
  recording,
  isPrivate,
  onChange,
  onError,
}: {
  recording: Recording;
  isPrivate: boolean;
  onChange: () => void;
  onError: (message: string) => void;
}) {
  const { api, me, serverId } = useChat();
  const [sending, setSending] = useState(false);
  const { vault, state, mine } = recording;
  const note = vaultNote(recording, isPrivate);
  if (!vault || !note) return null;
  const send = () => {
    setSending(true);
    api
      .sendMeeting(serverId, recording.id, me.id)
      .then(onChange, (error: Error) =>
        onError(plainError(error, "send this meeting to the vault")),
      )
      .finally(() => setSending(false));
  };
  return (
    <div
      role="status"
      className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[var(--pc-raised)] p-3 text-[14px]"
    >
      <span className="min-w-0 flex-1">
        {note}{" "}
        {vault.sourceId && (
          <DriveLink driveId={vault.driveId} documentId={vault.sourceId}>
            Open it there
          </DriveLink>
        )}
      </span>
      {vault.state === "HAND" &&
        mine &&
        (state === "READY" || state === "INCOMPLETE") && (
          <GhostButton disabled={sending} onClick={send}>
            Send to the vault
          </GhostButton>
        )}
    </div>
  );
}

/** Plays one line at a time. */
function usePlayer(recordingId: string, onError: (message: string) => void) {
  const { api, features } = useChat();
  const [playing, setPlaying] = useState<string | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  const turn = useRef(0);
  const stop = () => {
    turn.current += 1;
    if (audio.current) {
      audio.current.pause();
      URL.revokeObjectURL(audio.current.src);
      audio.current = null;
    }
    setPlaying(null);
  };
  useEffect(
    () => () => {
      turn.current += 1;
      audio.current?.pause();
      if (audio.current) URL.revokeObjectURL(audio.current.src);
    },
    [],
  );
  const play = async (lineId: string) => {
    const again = playing === lineId;
    stop();
    if (again || !features?.recordingsPath) return;
    const mine = turn.current;
    setPlaying(lineId);
    try {
      const blob = await api.fetchLine(
        features.recordingsPath,
        recordingId,
        lineId,
      );
      if (turn.current !== mine) return;
      const next = new Audio(URL.createObjectURL(blob));
      audio.current = next;
      next.addEventListener("ended", () => {
        if (turn.current === mine) stop();
      });
      await next.play();
    } catch (error) {
      if (turn.current !== mine) return;
      stop();
      onError(
        (error as Error).name === "NotSupportedError"
          ? "This browser can't play the recording."
          : plainError(error, "play this recording"),
      );
    }
  };
  return { playing, play };
}

export function Transcript({
  recording,
  members,
  onError,
}: {
  recording: Recording;
  members: readonly Member[];
  onError: (message: string) => void;
}) {
  const { api, me, serverId } = useChat();
  const nameOf = useNames();
  const [all, setAll] = useState<MeetingLine[] | null>(null);
  // Whoever takes their agreement back meanwhile is gone from here at once.
  const agreed = new Set(recording.people.map((person) => person.id));
  const lines = all?.filter((line) => agreed.has(line.speakerId));
  const [failed, setFailed] = useState<string | null>(null);
  const { says, copy } = useCopied(asText(lines ?? []));
  const { playing, play } = usePlayer(recording.id, onError);
  useEffect(() => {
    let live = true;
    api
      .meeting(serverId, recording.id, me.id)
      .then((found) => live && setAll(found))
      .catch(
        (error: Error) =>
          live && setFailed(plainError(error, "load this meeting")),
      );
    return () => {
      live = false;
    };
  }, [api, serverId, recording.id, me.id]);
  if (failed) return <p className="text-[14px]">{failed}</p>;
  if (!lines) return <p className="text-[14px]">Loading…</p>;
  if (lines.length === 0) {
    return (
      <p className="text-[15px] text-[var(--pc-text-2)]">
        Nothing was said by anyone who agreed to be recorded.
      </p>
    );
  }
  return (
    <>
      <div className="mb-3 flex items-center justify-between gap-3">
        <p className="text-[13px] text-[var(--pc-text-3)]">
          {recording.audioUntil
            ? `Click a line to hear it, until ${new Date(recording.audioUntil).toLocaleDateString()}.`
            : "The sound of this meeting has been deleted."}
        </p>
        <GhostButton className="shrink-0" onClick={() => void copy()}>
          {says || "Copy text"}
        </GhostButton>
      </div>
      <ol className="flex flex-col gap-4">
        {turnsOf(lines).map((turn) => (
          <li key={turn.lines[0].id}>
            <p className="mb-0.5 flex items-center gap-2">
              <Avatar
                userId={turn.speakerId}
                name={nameOf(turn.speakerId, turn.speakerName)}
                color={
                  members.find((m) => m.id === turn.speakerId)?.avatarColor
                }
                size={24}
              />
              <span className="font-semibold">
                {nameOf(turn.speakerId, turn.speakerName)}
              </span>
              <span className="text-[13px] text-[var(--pc-text-3)]">
                {clock(turn.lines[0].startMs)}
              </span>
            </p>
            {turn.lines.map((line) =>
              recording.audioUntil ? (
                <button
                  key={line.id}
                  type="button"
                  onClick={() => void play(line.id)}
                  aria-label={`${playing === line.id ? "Stop" : "Play"}: ${line.text}`}
                  className={`flex w-full items-start gap-2 rounded-md px-2 py-1 text-left text-[15px] leading-relaxed hover:bg-[var(--pc-hover)] ${
                    playing === line.id ? "bg-[var(--pc-hover)]" : ""
                  }`}
                >
                  <PlayIcon
                    size={14}
                    className={`mt-1.5 shrink-0 ${playing === line.id ? "text-[var(--pc-teal)]" : "text-[var(--pc-text-3)]"}`}
                  />
                  <span className="min-w-0 break-words">{line.text}</span>
                </button>
              ) : (
                <p
                  key={line.id}
                  className="break-words py-1 text-[15px] leading-relaxed"
                >
                  {line.text}
                </p>
              ),
            )}
          </li>
        ))}
      </ol>
    </>
  );
}

/** The room's recorded meetings, and the text of the one that is open. */
export function RecordingsDialog({
  items,
  members,
  isPrivate,
  onChange,
  onClose,
  onError,
}: {
  items: Recording[];
  members: readonly Member[];
  /** Whether the room is. */
  isPrivate: boolean;
  onChange: () => void;
  onClose: () => void;
  onError: (message: string) => void;
}) {
  const { api, me, serverId } = useChat();
  const is24h = useClock24h();
  const [openId, setOpenId] = useState<string | null>(null);
  const [sure, setSure] = useState<"all" | "mine" | null>(null);
  /** The one whose missing part can't be had any more. */
  const [triedId, setTriedId] = useState<string | null>(null);
  const open = items.find((item) => item.id === openId);
  const change = (what: "Delete" | "Retry", id: string) =>
    api.changeRecording(what, serverId, id, me.id).then(
      (isDone) => {
        if (what === "Delete") setOpenId(null);
        if (what === "Retry" && !isDone) setTriedId(id);
        setSure(null);
        onChange();
      },
      (error: Error) =>
        onError(
          plainError(
            error,
            what === "Delete"
              ? "delete this recording"
              : "finish this recording",
          ),
        ),
    );
  const takeBack = (id: string) =>
    api.agreeToRecording(serverId, id, me.id, voice.windowId, false).then(
      () => {
        setSure(null);
        setOpenId(null);
        onChange();
      },
      (error: Error) => onError(plainError(error, "take your words out")),
    );
  return (
    <Modal
      title={
        open ? `${open.title}, ${when(open.startedAt, is24h)}` : "Recordings"
      }
      onClose={onClose}
      width={680}
    >
      {open ? (
        <>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <GhostButton
              onClick={() => {
                setOpenId(null);
                setSure(null);
              }}
            >
              All recordings
            </GhostButton>
            {sure ? (
              <span className="flex items-center gap-2">
                <GhostButton onClick={() => setSure(null)}>Keep</GhostButton>
                <DangerButton
                  onClick={() =>
                    void (sure === "mine"
                      ? takeBack(open.id)
                      : change("Delete", open.id))
                  }
                >
                  {sure === "mine"
                    ? "Delete my voice and words"
                    : "Delete sound and text"}
                </DangerButton>
              </span>
            ) : (
              <span className="flex items-center gap-2">
                {open.agreed && (
                  <GhostButton onClick={() => setSure("mine")}>
                    Remove me…
                  </GhostButton>
                )}
                {open.mine && (
                  <GhostButton onClick={() => setSure("all")}>
                    Delete…
                  </GhostButton>
                )}
              </span>
            )}
          </div>
          {sure && open.vault?.state === "SENT" && (
            <p className="mb-3 rounded-lg border border-[var(--pc-danger)]/50 p-3 text-[14px]">
              This deletes it here only. The copy in the vault{" "}
              {open.vault.driveName} stays, with{" "}
              {sure === "mine" ? "your words" : "all words"} in it. Ask someone
              who can change that vault to remove it.
            </p>
          )}
          <VaultLine
            recording={open}
            isPrivate={isPrivate}
            onChange={onChange}
            onError={onError}
          />
          {open.problem && (
            <p className="mb-3 rounded-lg bg-[var(--pc-raised)] p-3 text-[14px]">
              {open.problem}{" "}
              {open.state === "TRANSCRIBING" &&
                "It's tried again by itself, and nothing is lost meanwhile."}
              {open.state === "INCOMPLETE" &&
                open.mine &&
                open.audioUntil &&
                (triedId === open.id ? (
                  "There's nothing left to try again."
                ) : (
                  <button
                    type="button"
                    onClick={() => void change("Retry", open.id)}
                    className="font-semibold underline underline-offset-2"
                  >
                    Try again
                  </button>
                ))}
            </p>
          )}
          {open.state === "READY" || open.state === "INCOMPLETE" ? (
            <Transcript
              key={open.id + open.state}
              recording={open}
              members={members}
              onError={onError}
            />
          ) : (
            <p className="text-[15px] text-[var(--pc-text-2)]">
              {open.state === "RECORDING"
                ? "The text appears here after the meeting."
                : "The meeting is being written down. This takes a few minutes."}
            </p>
          )}
        </>
      ) : items.length === 0 ? (
        <p className="text-[15px] text-[var(--pc-text-2)]">
          No meeting has been recorded in this room yet.
        </p>
      ) : (
        <ul className="flex flex-col gap-1">
          {items.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                onClick={() => {
                  setOpenId(item.id);
                  // Asked about another one, which went away meanwhile.
                  setSure(null);
                }}
                className="flex w-full items-center justify-between gap-4 rounded-lg px-3 py-2.5 text-left hover:bg-[var(--pc-hover)]"
              >
                <span className="min-w-0">
                  <span className="block font-medium">
                    {when(item.startedAt, is24h)}
                  </span>
                  <span className="block truncate text-[13px] text-[var(--pc-text-3)]">
                    {item.people.map((p) => p.name).join(", ") ||
                      "Nobody agreed to be recorded"}
                  </span>
                </span>
                <span className="shrink-0 text-right text-[13px] text-[var(--pc-text-2)]">
                  <span className="block">{STATES[item.state]}</span>
                  {item.vault?.state === "SENT" && (
                    <span className="block text-[var(--pc-text-3)]">
                      In the vault
                    </span>
                  )}
                  {item.endedAt && (
                    <span className="block text-[var(--pc-text-3)]">
                      {clock(
                        Date.parse(item.endedAt) - Date.parse(item.startedAt),
                      )}
                    </span>
                  )}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}
