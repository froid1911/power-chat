/**
 * Calls in direct conversations and groups: whom it rings for, who answered,
 * and when a call is over. The sound runs in the conversation's voice room,
 * and presence tells who is in it; this is what a phone does around that.
 *
 * Kept in memory, like presence. After a restart whoever is still in a call
 * reports within seconds, and it is taken up again.
 */
import {
  type CallOutcome,
  callTag,
} from "../../editors/power-chat/lib/call-note.js";
import type { PushPayload } from "./push-send.js";
import type { Subscription } from "./push-store.js";

/** How long it rings. */
export const RING_MS = 45_000;
/** From being let into the room until the first report from there. */
const COMING_MS = 20_000;
/** A phone in a pocket is notified again this often while it rings. */
const REMIND_MS = 12_000;
/** After a restart, the time in which people in a call have reported. */
const TAKE_UP_MS = 40_000;

type Ring = {
  until: number;
  remindAt: number;
  /** They muted the conversation or blocked the caller, who isn't told. */
  quiet: boolean;
};
export type Call = {
  /** Also the id of its message in the conversation. */
  id: string;
  conversationId: string;
  /** Between two people, so over once one of them leaves. */
  direct: boolean;
  callerId: string;
  video: boolean;
  startedAt: number;
  /** Since when there are two in it; null while nobody answered. */
  answeredAt: number | null;
  ringing: Map<string, Ring>;
  declined: boolean;
  /** Let in and not seen there yet: until when, and in which window. */
  coming: Map<string, { until: number; windowId: string }>;
  /**
   * Running since before a restart, so not over before this, though somebody
   * seems to be missing: they may not have reported yet. 0 for any other.
   */
  settled: number;
};
/** Why it stopped ringing for someone. */
export type Hushed = "ANSWERED" | "DECLINED" | "UNANSWERED";

export type CallDeps = {
  now(): number;
  /** Who reports from a conversation's call. */
  inside(conversationId: string): string[];
  /** Its people's windows should look again. */
  changed(conversationId: string): void;
  /** Notifies someone's devices; again and again while it rings. */
  ring(call: Call, userId: string): void;
  hush(call: Call, userId: string, why: Hushed, here?: string): void;
  over(call: Call, outcome: CallOutcome, lastedMs: number): void;
};

export class CallBook {
  private readonly since: number;

  constructor(
    private readonly deps: CallDeps,
    /** By conversation, which has one call at most. */
    private readonly calls = new Map<string, Call>(),
  ) {
    this.since = deps.now();
  }

  of(conversationId: string): Call | undefined {
    return this.calls.get(conversationId);
  }

  all(): Call[] {
    return [...this.calls.values()];
  }

  /** Who is in a call, or on the way in. Nobody for whom it still rings. */
  people(call: Call): string[] {
    const now = this.deps.now();
    const coming = [...call.coming].filter(([, { until }]) => until > now);
    return [
      ...new Set([
        ...this.deps.inside(call.conversationId),
        ...coming.map(([id]) => id),
      ]),
    ].filter((id) => !call.ringing.has(id));
  }

  /** Starts a call, or rings whoever isn't in the one that runs. */
  start(
    asked: Pick<
      Call,
      "id" | "conversationId" | "direct" | "callerId" | "video"
    > & { others: Array<{ id: string; quiet: boolean }> },
  ): Call {
    const { deps } = this;
    const now = deps.now();
    const { others, ...about } = asked;
    let known = this.calls.get(about.conversationId);
    // Right after a restart, the report of whoever is about to ring looks
    // like one from a call that ran before.
    if (known?.settled && this.people(known).every((p) => p === about.callerId))
      known = undefined;
    const call = known ?? {
      ...about,
      startedAt: now,
      answeredAt: null,
      ringing: new Map<string, Ring>(),
      declined: false,
      // Let in just now: the first report from the room may come later.
      coming: new Map([
        [about.callerId, { until: now + COMING_MS, windowId: "" }],
      ]),
      settled: 0,
    };
    this.calls.set(call.conversationId, call);
    // Someone whose connection broke in the call before this one still seems
    // to be there for a minute: a new call rings for them too.
    const there = new Set(known ? this.people(call) : []);
    for (const { id, quiet } of others) {
      if (there.has(id) || call.ringing.has(id)) continue;
      call.ringing.set(id, {
        until: now + RING_MS,
        remindAt: now + REMIND_MS,
        quiet,
      });
      if (!quiet) deps.ring(call, id);
    }
    deps.changed(call.conversationId);
    return call;
  }

  /**
   * Someone takes the call, in one of their windows, or doesn't want to talk.
   * Being let into the room is an answer too. False when it is over already.
   */
  answer(
    conversationId: string,
    userId: string,
    accept: boolean,
    windowId: string,
    /** Where notifications go on that device. */
    here?: string,
  ): boolean {
    const call = this.calls.get(conversationId);
    if (!call) return false;
    if (accept) {
      const now = this.deps.now();
      call.coming.set(userId, { until: now + COMING_MS, windowId });
      if (userId !== call.callerId) call.answeredAt ??= now;
      this.stopRinging(call, userId, "ANSWERED", here);
      this.deps.changed(conversationId);
    } else if (this.stopRinging(call, userId, "DECLINED", here)) {
      call.declined = true;
      this.deps.changed(conversationId);
      this.look(conversationId);
    }
    return true;
  }

  /** A window reported from the call, or that it is leaving. */
  reported(
    conversationId: string,
    userId: string,
    windowId: string,
    /** What the conversation is, for a call from before a restart. */
    direct?: boolean,
  ): void {
    const { deps } = this;
    const now = deps.now();
    const call = this.calls.get(conversationId);
    if (!call) {
      if (direct === undefined || now - this.since > TAKE_UP_MS) return;
      this.calls.set(conversationId, {
        id: `taken-up-${conversationId}`,
        conversationId,
        direct,
        callerId: userId,
        video: false,
        startedAt: now,
        answeredAt: now,
        ringing: new Map(),
        declined: false,
        coming: new Map(),
        settled: this.since + TAKE_UP_MS,
      });
      deps.changed(conversationId);
      return;
    }
    // They are there indeed: a sound connection needs no answer.
    if (direct !== undefined && call.ringing.has(userId)) {
      this.answer(conversationId, userId, true, windowId);
    }
    // From here on its own reports count. Another window of theirs may still
    // be on its way in, when they moved the call to another device.
    const coming = call.coming.get(userId);
    if (coming && (!coming.windowId || coming.windowId === windowId)) {
      call.coming.delete(userId);
    }
    this.look(conversationId);
  }

  /** A window closed; its random id is all that is known. */
  closed(windowId: string): void {
    for (const call of this.all()) {
      for (const [userId, coming] of call.coming) {
        if (coming.windowId === windowId) call.coming.delete(userId);
      }
      this.look(call.conversationId);
    }
  }

  /** Once a second: rings on, gives up, and notices who is gone. */
  tick(): void {
    const now = this.deps.now();
    for (const call of this.all()) {
      for (const [userId, ring] of call.ringing) {
        if (ring.quiet || ring.remindAt > now || ring.until <= now) continue;
        ring.remindAt = now + REMIND_MS;
        this.deps.ring(call, userId);
      }
      this.look(call.conversationId);
    }
  }

  private stopRinging(
    call: Call,
    userId: string,
    why: Hushed,
    here?: string,
  ): boolean {
    const ring = call.ringing.get(userId);
    if (!ring) return false;
    call.ringing.delete(userId);
    if (!ring.quiet) this.deps.hush(call, userId, why, here);
    return true;
  }

  /** Ends the call if it is over. */
  private look(conversationId: string): void {
    const { deps } = this;
    const call = this.calls.get(conversationId);
    if (!call) return;
    const now = deps.now();
    let changed = false;
    for (const [userId, { until }] of call.ringing) {
      if (until > now) continue;
      this.stopRinging(call, userId, "UNANSWERED");
      changed = true;
    }
    const people = this.people(call);
    const over =
      call.answeredAt === null
        ? call.ringing.size === 0 || !people.includes(call.callerId)
        : people.length < (call.direct ? 2 : 1);
    if (!over || now < call.settled) {
      if (changed) deps.changed(conversationId);
      return;
    }
    this.calls.delete(conversationId);
    for (const userId of [...call.ringing.keys()]) {
      this.stopRinging(call, userId, "UNANSWERED");
    }
    deps.changed(conversationId);
    if (call.answeredAt !== null) {
      deps.over(call, "ANSWERED", now - call.answeredAt);
    } else {
      deps.over(call, call.direct && call.declined ? "DECLINED" : "MISSED", 0);
    }
  }
}

// ── notifications ─────────────────────────────────────────────────────────

/** How a call is announced to someone. */
export type CallNames = {
  caller: string;
  /** The group it is in; null between two people. */
  group: string | null;
};
export type CallPushDeps = {
  now(): number;
  names(call: Call, userId: string): Promise<CallNames>;
  devices(call: Call, userId: string): Promise<Subscription[]>;
  /** Whether someone is using Power Chat right now, and so sees it ring. */
  isActive(userId: string): boolean;
  /** Whether the chat is open on this device and rings itself. */
  isChiming(device: Subscription): boolean;
  send(
    device: Subscription,
    payload: PushPayload,
    ttlSeconds: number,
  ): Promise<unknown>;
};

/** iPhones and Macs show each push as one more, whatever it replaces. */
const pilesUp = (device: Subscription) =>
  /(^|\.)push\.apple\.com$/.test(new URL(device.endpoint).hostname);

/** Rings devices where nobody looks at the chat, and says how it went on. */
export class CallPush {
  /** What each person's devices show, by call: none is told twice at once. */
  private readonly shown = new Map<
    string,
    { devices: Map<string, Subscription>; last: Promise<void> }
  >();

  constructor(private readonly deps: CallPushDeps) {}

  ring(call: Call, userId: string): Promise<void> {
    const { deps } = this;
    return this.next(call, userId, async (devices) => {
      if (deps.isActive(userId)) return;
      const [theirs, names] = await Promise.all([
        deps.devices(call, userId),
        deps.names(call, userId),
      ]);
      const left = (call.ringing.get(userId)?.until ?? 0) - deps.now();
      if (left <= 0) return;
      await Promise.all(
        theirs.map(async (device) => {
          if (devices.has(device.endpoint) && pilesUp(device)) return;
          devices.set(device.endpoint, device);
          await deps
            .send(
              device,
              payloadOf(call, device, names, null, deps.isChiming(device)),
              Math.ceil(left / 1000),
            )
            .catch(() => undefined);
        }),
      );
    });
  }

  /** Has the devices that rang say what became of it. */
  async hush(
    call: Call,
    userId: string,
    why: Hushed,
    /** The one it was answered on, which doesn't need to hear of it. */
    here?: string,
  ): Promise<void> {
    await this.next(call, userId, async (devices) => {
      if (devices.size === 0) return;
      const names = await this.deps.names(call, userId);
      await Promise.all(
        [...devices.values()].map(async (device) => {
          if (why !== "UNANSWERED") {
            if (device.endpoint === here || pilesUp(device)) return;
          }
          await this.deps
            .send(
              device,
              payloadOf(call, device, names, why, true),
              MISSED_TTL_SECONDS,
            )
            .catch(() => undefined);
        }),
      );
    });
    this.shown.delete(keyOf(call, userId));
  }

  /** One thing after another for each person, so that the last word stays. */
  private next(
    call: Call,
    userId: string,
    task: (devices: Map<string, Subscription>) => Promise<void>,
  ): Promise<void> {
    const key = keyOf(call, userId);
    const known = this.shown.get(key) ?? {
      devices: new Map<string, Subscription>(),
      last: Promise.resolve(),
    };
    this.shown.set(key, known);
    known.last = known.last.then(() => task(known.devices)).catch(() => {});
    return known.last;
  }
}

const MISSED_TTL_SECONDS = 4 * 60 * 60;
const keyOf = (call: Call, userId: string) => `${call.id}\n${userId}`;

function payloadOf(
  call: Call,
  device: Subscription,
  { caller, group }: CallNames,
  /** Null while it rings. */
  why: Hushed | null,
  silent: boolean,
): PushPayload {
  const hidden = device.hideText;
  const kind = call.video ? "Video call" : "Call";
  const where = group ? ` in ${group}` : "";
  const [title, body] = {
    ringing: hidden
      ? ["Incoming call", "Tap to answer."]
      : [`${caller} is calling`, `${kind}${where}. Tap to answer.`],
    UNANSWERED: hidden
      ? ["Missed call", ""]
      : [`Missed call from ${caller}`, group ?? ""],
    ANSWERED: [
      hidden ? "Call" : `Call from ${caller}`,
      "You answered on another device.",
    ],
    DECLINED: [
      hidden ? "Call" : `Call from ${caller}`,
      "You declined on another device.",
    ],
  }[why ?? "ringing"];
  return {
    title,
    body,
    tag: callTag(call.conversationId),
    path: `${device.drivePath}?dm=${encodeURIComponent(call.conversationId)}`,
    icon: device.iconDriveId ?? call.conversationId,
    silent,
  };
}
