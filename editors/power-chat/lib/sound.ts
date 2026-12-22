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
} satisfies Record<string, { notes: Note[] }>;
export type RoomSoundName = keyof typeof ROOM_SOUNDS;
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
  for (const note of ALL_SOUNDS[name].notes) {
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
    tone.connect(volume).connect(context.destination);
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

/**
 * Follows who is in the voice room one is in. `update` gets that room and
 * everyone online, and says which sound the change makes, if any.
 */
export function createRoomWatch(me: string) {
  let room: string | null = null;
  let others = new Set<string>();
  return {
    update(
      now: string | null,
      online: Array<{ userId: string; voiceChannelId: string | null }>,
    ): "join" | "leave" | null {
      const present = new Set(
        online
          .filter((p) => p.voiceChannelId === now && p.userId !== me)
          .map((p) => p.userId),
      );
      const before = others;
      const same = now !== null && now === room;
      room = now;
      others = present;
      // In another room now: whoever is there was there before.
      if (!same) return null;
      if ([...present].some((id) => !before.has(id))) return "join";
      if ([...before].some((id) => !present.has(id))) return "leave";
      return null;
    },
  };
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
};

export function createSoundSettings(storage: SmallStorage) {
  let value: SoundSettings = { on: true, name: "chime", rooms: true };
  try {
    const kept = JSON.parse(
      storage.getItem(SETTINGS_KEY) ?? "{}",
    ) as Partial<SoundSettings>;
    value = {
      on: kept.on ?? value.on,
      name: kept.name && kept.name in SOUNDS ? kept.name : value.name,
      rooms: kept.rooms ?? value.rooms,
    };
  } catch {
    // Unreadable: the defaults.
  }
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(next: SoundSettings): void {
      value = next;
      storage.setItem(SETTINGS_KEY, JSON.stringify(next));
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
export function createChimer(deps: {
  /**
   * Takes the turn all tabs share, for so long; false while another has it.
   * It must be the browser's lock: tabs see each other's storage too late,
   * and two would play.
   */
  hold: (ms: number) => Promise<boolean>;
  play: () => void;
}) {
  return {
    chime(): void {
      setTimeout(() => {
        void deps.hold(AT_MOST_EVERY_MS).then((mine) => {
          if (mine) deps.play();
        });
      }, LISTEN_FIRST_MS);
    },
    /** This tab shows the message: no tab needs to play anything. */
    hush(): void {
      void deps.hold(SHOWN_FOR_MS);
    },
  };
}
