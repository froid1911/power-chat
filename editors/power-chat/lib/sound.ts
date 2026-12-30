/**
 * The sound a new message makes while the chat is open in some tab. The
 * sounds are Power Chat's own, made of a few notes when they play; there are
 * no audio files. With the chat closed, the system's notification sound plays
 * instead: browsers let no website choose that one.
 */
import type { PushLevel } from "./api.js";

type Note = {
  /** Pitch in hertz, and the one it glides to. */
  from: number;
  to?: number;
  /** Start and length in seconds. */
  at: number;
  length: number;
  /** Loudness, 0 to 1. */
  gain: number;
  shape: "sine" | "triangle";
};

export const SOUNDS = {
  chime: {
    label: "Chime",
    notes: [
      { from: 659, at: 0, length: 0.32, gain: 0.22, shape: "triangle" },
      { from: 988, at: 0.07, length: 0.34, gain: 0.18, shape: "sine" },
      { from: 1319, at: 0.14, length: 0.45, gain: 0.12, shape: "sine" },
    ],
  },
  drop: {
    label: "Drop",
    notes: [
      { from: 420, to: 1050, at: 0, length: 0.13, gain: 0.3, shape: "sine" },
      { from: 840, at: 0.12, length: 0.22, gain: 0.1, shape: "sine" },
    ],
  },
  wood: {
    label: "Wood",
    notes: [
      { from: 520, to: 390, at: 0, length: 0.09, gain: 0.4, shape: "triangle" },
      {
        from: 390,
        to: 300,
        at: 0.13,
        length: 0.12,
        gain: 0.32,
        shape: "triangle",
      },
    ],
  },
} satisfies Record<string, { label: string; notes: Note[] }>;
export type SoundName = keyof typeof SOUNDS;

/** What one hears in a voice room: people coming and going, and the mic. */
export const ROOM_SOUNDS = {
  join: {
    notes: [
      { from: 494, at: 0, length: 0.14, gain: 0.2, shape: "triangle" },
      { from: 740, at: 0.1, length: 0.24, gain: 0.2, shape: "triangle" },
    ],
  },
  leave: {
    notes: [
      { from: 740, at: 0, length: 0.14, gain: 0.18, shape: "triangle" },
      { from: 494, at: 0.1, length: 0.24, gain: 0.18, shape: "triangle" },
    ],
  },
  mute: {
    notes: [
      {
        from: 330,
        to: 220,
        at: 0,
        length: 0.08,
        gain: 0.28,
        shape: "triangle",
      },
    ],
  },
  unmute: {
    notes: [
      {
        from: 330,
        to: 495,
        at: 0,
        length: 0.08,
        gain: 0.28,
        shape: "triangle",
      },
    ],
  },
  hand: {
    notes: [
      { from: 660, at: 0, length: 0.1, gain: 0.14, shape: "sine" },
      { from: 990, at: 0.09, length: 0.2, gain: 0.14, shape: "sine" },
    ],
  },
} satisfies Record<string, { notes: Note[] }>;
export type RoomSoundName = keyof typeof ROOM_SOUNDS;

/** What a call sounds like to whom it rings for, and to who is calling. */
const CALL_SOUNDS = {
  ringing: {
    everySeconds: 2.6,
    notes: [0, 0.62].flatMap((at): Note[] => [
      { from: 784, at, length: 0.3, gain: 0.26, shape: "triangle" },
      { from: 988, at: at + 0.13, length: 0.3, gain: 0.24, shape: "triangle" },
      { from: 1175, at: at + 0.26, length: 0.5, gain: 0.22, shape: "triangle" },
    ]),
  },
  calling: {
    everySeconds: 3.6,
    notes: [
      { from: 440, at: 0, length: 1.3, gain: 0.09, shape: "sine" },
      { from: 554, at: 0, length: 1.3, gain: 0.06, shape: "sine" },
    ],
  },
} satisfies Record<string, { everySeconds: number; notes: Note[] }>;
export type CallSoundName = keyof typeof CALL_SOUNDS;
const ALL_SOUNDS: Record<SoundName | RoomSoundName, { notes: Note[] }> = {
  ...SOUNDS,
  ...ROOM_SOUNDS,
};

export function playSound(
  context: BaseAudioContext,
  name: SoundName | RoomSoundName,
): void {
  // Now, or a sound asked for in the past is cut at its start.
  const start = context.currentTime + 0.01;
  playNotes(context, ALL_SOUNDS[name].notes, start, context.destination);
}

/**
 * Plays a call's sound again and again until the returned call. All of it is
 * planned at once: in a tab that nobody sees, a timer may take a minute.
 */
export function playCallSound(
  context: BaseAudioContext,
  name: CallSoundName,
  seconds: number,
): () => void {
  const { everySeconds, notes } = CALL_SOUNDS[name];
  const all = context.createGain();
  all.connect(context.destination);
  const start = context.currentTime + 0.01;
  for (let at = 0; at < seconds; at += everySeconds) {
    playNotes(context, notes, start + at, all);
  }
  return () => {
    // Out without a click; what is still planned plays to nobody.
    all.gain.setTargetAtTime(0, context.currentTime, 0.02);
    setTimeout(() => all.disconnect(), 200);
  };
}

function playNotes(
  context: BaseAudioContext,
  notes: readonly Note[],
  start: number,
  to: AudioNode,
): void {
  for (const note of notes) {
    const tone = context.createOscillator();
    const volume = context.createGain();
    const at = start + note.at;
    const end = at + note.length;
    tone.type = note.shape;
    tone.frequency.setValueAtTime(note.from, at);
    if (note.to) tone.frequency.exponentialRampToValueAtTime(note.to, end);
    // In and out without a click.
    volume.gain.setValueAtTime(0.0001, at);
    volume.gain.exponentialRampToValueAtTime(note.gain, at + 0.008);
    volume.gain.exponentialRampToValueAtTime(0.0001, end);
    tone.connect(volume).connect(to);
    tone.start(at);
    tone.stop(end);
  }
}

/** Whether a message from someone else makes a sound for this person. */
export function wantsSound(message: {
  level: PushLevel;
  muted: boolean;
  /** Mentions them, or answers them. */
  mention: boolean;
  /** They are looking at it as it arrives. */
  reading: boolean;
}): boolean {
  const { level, muted, mention, reading } = message;
  if (muted || reading || level === "NOTHING") return false;
  return mention || level === "ALL";
}

// ── settings ──────────────────────────────────────────────────────────────

const SETTINGS_KEY = "power-chat:sound";
type SmallStorage = Pick<Storage, "getItem" | "setItem">;
export type SoundSettings = {
  /** For new messages. */
  on: boolean;
  name: SoundName;
  /** In voice rooms. */
  rooms: boolean;
  /** Ringing, when someone calls. */
  calls: boolean;
};

export function createSoundSettings(storage: SmallStorage) {
  let value: SoundSettings = {
    on: true,
    name: "chime",
    rooms: true,
    calls: true,
  };
  try {
    const kept = JSON.parse(
      storage.getItem(SETTINGS_KEY) ?? "{}",
    ) as Partial<SoundSettings>;
    value = {
      on: kept.on ?? value.on,
      name: kept.name && kept.name in SOUNDS ? kept.name : value.name,
      rooms: kept.rooms ?? value.rooms,
      calls: kept.calls ?? value.calls,
    };
  } catch {
    // Unreadable: the defaults.
  }
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(next: SoundSettings): void {
      value = next;
      try {
        storage.setItem(SETTINGS_KEY, JSON.stringify(next));
      } catch {
        // It holds until the page closes.
      }
      for (const listener of listeners) listener();
    },
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

// ── once for all tabs ─────────────────────────────────────────────────────

const AT_MOST_EVERY_MS = 3_000;
/** Time for a tab that shows the message to say so, and how long that holds. */
const LISTEN_FIRST_MS = 250;
const SHOWN_FOR_MS = 1_000;

/** Every open tab hears of a message; only one may play the sound for it. */
/** The server takes a window that said so for in use as long as this. */
const IN_USE_FOR_MS = 20_000;

export function createChimer(deps: {
  /**
   * Takes a turn all tabs share, for so long; false while another has it.
   * It must be the browser's lock: tabs see each other's storage too late,
   * and two would play.
   */
  hold: (turn: string, ms: number) => Promise<boolean>;
  play: () => void;
}) {
  /** The chats in windows in use elsewhere, and until when that holds. */
  const elsewhere = new Map<string, number>();
  const soundsThere = (serverId: string | null) => {
    const now = Date.now();
    return [...elsewhere].some(
      ([id, until]) => until > now && (serverId === null || id === serverId),
    );
  };
  return {
    /**
     * `serverId`: null for a conversation, which every window hears of.
     * `isLeft`: the server says that they have left the other window.
     */
    chime(serverId: string | null, messageId: string, isLeft = false): void {
      if (!isLeft && soundsThere(serverId)) return;
      setTimeout(() => {
        void (async () => {
          if (!(await deps.hold(messageId, SHOWN_FOR_MS))) return;
          if (await deps.hold("chime", AT_MOST_EVERY_MS)) deps.play();
        })();
      }, LISTEN_FIRST_MS);
    },
    /**
     * This tab shows the message: no tab needs to play anything for it. One
     * in another channel, at the same moment, makes its sound all the same.
     */
    hush(messageId: string): void {
      void deps.hold(messageId, SHOWN_FOR_MS);
    },
    /** They are using this chat in another window, such as on their phone. */
    usedElsewhere(serverId: string): void {
      elsewhere.set(serverId, Date.now() + IN_USE_FOR_MS);
    },
    /** They are using this window. */
    usedHere(): void {
      elsewhere.clear();
    },
  };
}
