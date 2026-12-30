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
/** Whoever comes to it late, from a notification, still has this long. */
const LATE_MS = 20_000;
/** And it rings no longer than this for anyone. */
const MAX_RING_MS = 75_000;
/** From being let into the room until the first report from there. */
const COMING_MS = 20_000;
/**
 * A phone in a pocket is notified again this often while it rings. A website
 * can't make a phone ring on: each reminder sounds once more.
 */
const REMIND_MS = 8_000;
/** Rung for so long where they seem to be, they aren't there any more. */
const LEFT_ALONE_MS = 8_000;
/** How long a window may take to show the call, before the caller hears that none does. */
export const FIND_MS = 4_000;
/**
 * And how long until the push services have answered: they are given 10
 * seconds, after a wait for the window. Until then nobody knows whether the
 * call reached someone.
 */
export const PUSH_MS = 15_000;
/** How long a window in use is given to show it, before its owner's devices are notified after all. */
const SHOWN_MS = 2_500;
/** After a restart, the time in which people in a call have reported. */
const TAKE_UP_MS = 40_000;

export type Ring = {
  since: number;
  until: number;
  remindAt: number;
  /**
   * They muted the conversation or blocked the caller, who isn't told: all of
   * this goes on as for anyone else, but nothing rings at theirs.
   */
  quiet: boolean;
  /** One of their windows asked for the call while it rang: it shows there. */
  shown: boolean;
  /** The windows that did. */
  windows: Set<string>;
  /** How many of their devices took its notification; null until the first try is through. */
  notified: number | null;
  /** They used the chat meanwhile, in an app that didn't show the call. */
  unheard: boolean;
};
/** What became of a ring, for those in the call. */
export type Reach = {
  userId: string;
  /**
   * FINDING until it is known. RINGING: one of their windows shows the call.
   * NOTIFIED: their devices were told, and no window shows it. NOWHERE:
   * neither, so they can't know of it.
   */
  state: "FINDING" | "RINGING" | "NOTIFIED" | "NOWHERE";
  /**
   * They use Power Chat right now where the call doesn't show: an app from
   * before there were calls, which stays until its page is loaded again.
   */
  unheard: boolean;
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
  /** Whom it reached, as its people were last told. */
  told: string;
  /**
   * For whom it rang to the end while they used an app that didn't show it:
   * their missed call says so, or the next one fares the same.
   */
  unheard: Set<string>;
};
/** Why it stopped ringing for someone. */
export type Hushed = "ANSWERED" | "DECLINED" | "UNANSWERED";

export type CallDeps = {
  now(): number;
  /** Who reports from a conversation's call. */
  inside(conversationId: string): string[];
  /** Whether someone is using Power Chat right now, in any window. */
  inUse(userId: string): boolean;
  /** Its people's windows should look again. */
  changed(conversationId: string): void;
  /**
   * Notifies someone's devices; again and again while it rings. For someone
   * who muted it, only finds out what that would have done.
   */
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
    /** Whose app has ever asked for calls, and so shows them. */
    private readonly askers = new Set<string>(),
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
      told: "",
      unheard: new Set(),
    };
    this.calls.set(call.conversationId, call);
    // Someone whose connection broke in the call before this one still seems
    // to be there for a minute: a new call rings for them too.
    const there = new Set(known ? this.people(call) : []);
    for (const { id, quiet } of others) {
      if (there.has(id) || call.ringing.has(id)) continue;
      call.ringing.set(id, {
        since: now,
        until: now + RING_MS,
        remindAt: now + REMIND_MS,
        quiet,
        shown: false,
        windows: new Set(),
        notified: null,
        unheard: false,
      });
      deps.ring(call, id);
    }
    this.changed(call);
    return call;
  }

  /**
   * Whom a call reached, for those in it. Nobody was ever called into
   * nothing without the caller hearing of it.
   */
  reach(call: Call): Reach[] {
    const now = this.deps.now();
    return [...call.ringing].map(([userId, ring]): Reach => {
      // A mute isn't given away: whether it is quiet makes no difference here.
      const waited = now - ring.since;
      const found = waited >= (ring.notified === null ? PUSH_MS : FIND_MS);
      const unheard =
        waited >= FIND_MS &&
        !ring.shown &&
        !this.showsCalls(userId) &&
        this.deps.inUse(userId);
      if (unheard) ring.unheard = true;
      return {
        userId,
        state: ring.shown
          ? "RINGING"
          : ring.notified
            ? "NOTIFIED"
            : found
              ? "NOWHERE"
              : "FINDING",
        unheard,
      };
    });
  }

  /**
   * One of someone's windows asked for their calls. If one rings for them, it
   * shows there now: only an app that knows calls asks, and it asks with each
   * change. Whoever comes late gets time to take it, also where another
   * window of theirs, on a device they don't have at hand, showed it before.
   */
  shown(userId: string, windowId = ""): void {
    this.askers.add(userId);
    const now = this.deps.now();
    for (const call of this.all()) {
      const ring = call.ringing.get(userId);
      if (!ring || ring.windows.has(windowId) || ring.until <= now) continue;
      ring.windows.add(windowId);
      ring.shown = true;
      ring.until = Math.min(
        Math.max(ring.until, now + LATE_MS),
        ring.since + MAX_RING_MS,
      );
      this.tell(call);
    }
  }

  /**
   * Whether someone's app shows calls. If it does and shows none now, it isn't
   * out of date: their phone was put away a moment ago, and still seems to be
   * in use.
   */
  showsCalls(userId: string): boolean {
    return this.askers.has(userId);
  }

  /** How many of someone's devices took the notification of a call. */
  notified(call: Call, userId: string, devices: number): void {
    const ring = call.ringing.get(userId);
    if (!ring || this.calls.get(call.conversationId) !== call) return;
    ring.notified = Math.max(ring.notified ?? 0, devices);
    this.tell(call);
  }

  /** Has the call's people look again. */
  private changed(call: Call): void {
    call.told = JSON.stringify(this.reach(call));
    this.deps.changed(call.conversationId);
  }

  /** The same, if it reached someone else by now. */
  private tell(call: Call): void {
    if (JSON.stringify(this.reach(call)) !== call.told) this.changed(call);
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
      this.changed(call);
    } else if (this.stopRinging(call, userId, "DECLINED", here)) {
      call.declined = true;
      this.changed(call);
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
        told: "[]",
        unheard: new Set(),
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

  /** Someone can no longer be in a conversation's call, nor be rung, as when they are banned. */
  gone(userId: string, conversationId: string): void {
    const call = this.calls.get(conversationId);
    if (!call) return;
    call.coming.delete(userId);
    this.stopRinging(call, userId, "UNANSWERED");
    this.look(conversationId);
  }

  /** Once a second: rings on, gives up, and notices who is gone. */
  tick(): void {
    const now = this.deps.now();
    for (const call of this.all()) {
      for (const [userId, ring] of call.ringing) {
        if (ring.remindAt > now || ring.until <= now) continue;
        ring.remindAt = now + REMIND_MS;
        this.deps.ring(call, userId);
      }
      this.look(call.conversationId);
      // Time alone tells that a call reached nobody.
      if (this.calls.get(call.conversationId) === call) this.tell(call);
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
    // Rung again in the same call, the last time counts.
    if (ring.shown) call.unheard.delete(userId);
    else if (ring.unheard) call.unheard.add(userId);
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
      if (changed) this.changed(call);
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
  wait(ms: number): Promise<void>;
  names(call: Call, userId: string): Promise<CallNames>;
  devices(call: Call, userId: string): Promise<Subscription[]>;
  /** Whether someone is using Power Chat right now, in any window. */
  isActive(userId: string): boolean;
  /** Whether their app has ever shown calls; one from before can't. */
  showsCalls(userId: string): boolean;
  /** Whether the chat is open on this device and rings itself. */
  isChiming(device: Subscription): boolean;
  /** Nobody answered, and no notification says so to someone. */
  missed(call: Call, userId: string): Promise<void>;
  /** Resolves to the push service's HTTP status. */
  send(
    device: Subscription,
    payload: PushPayload,
    ttlSeconds: number,
  ): Promise<number>;
  /** Forgets a device whose address has ended. */
  remove(endpoint: string): Promise<void>;
  /** How many of someone's devices took the notification of a call. */
  sent(call: Call, userId: string, devices: number): void;
};

/** iPhones and Macs show each push as one more, whatever it replaces. */
const pilesUp = (device: Subscription) =>
  /(^|\.)push\.apple\.com$/.test(new URL(device.endpoint).hostname);

/** A push service's word that an address has ended. */
const hasEnded = (status: number) => status === 404 || status === 410;
/**
 * It says so of a brand-new one too, for its first moments. So an address has
 * ended once this many answers in a row said it, over this long.
 */
const ENDED_AFTER = 3;
const ENDED_FOR_MS = 30_000;

/** Rings devices where nobody looks at the chat, and says how it went on. */
export class CallPush {
  /** By address: since when, and how often in a row, it seems to have ended. */
  private readonly ended = new Map<string, { since: number; times: number }>();
  /** How long the push services took the last time. */
  private tookMs = 300;
  /** What each person's devices show, by call: none is told twice at once. */
  private readonly shown = new Map<
    string,
    {
      devices: Map<string, Subscription>;
      /** Those that took a notification; an iPhone gets no other. */
      took: Set<string>;
      last: Promise<void>;
    }
  >();

  constructor(private readonly deps: CallPushDeps) {}

  ring(call: Call, userId: string): Promise<void> {
    const { deps } = this;
    if (call.ringing.get(userId)?.quiet) return this.pretend(call, userId);
    return this.next(call, userId, async (devices, took) => {
      const isShown = await this.isShown(call, userId);
      if (isShown && !this.isLeftAlone(call, userId)) return;
      const unheard = deps.isActive(userId) && !deps.showsCalls(userId);
      const [theirs, names] = await Promise.all([
        deps.devices(call, userId),
        deps.names(call, userId),
      ]);
      const left = (call.ringing.get(userId)?.until ?? 0) - deps.now();
      if (left <= 0) return;
      const began = deps.now();
      const taken = await Promise.all(
        theirs.map(async (device) => {
          const { endpoint } = device;
          // It rings there already.
          if (isShown && deps.isChiming(device)) return false;
          if (took.has(endpoint) && pilesUp(device)) return true;
          devices.set(endpoint, device);
          const status = await deps
            .send(
              device,
              payloadOf(
                call,
                device,
                names,
                null,
                deps.isChiming(device),
                unheard,
              ),
              Math.ceil(left / 1000),
            )
            .catch(() => 0);
          const isTaken = status >= 200 && status < 300;
          if (isTaken) {
            took.add(endpoint);
            this.tookMs = deps.now() - began;
          }
          if (await this.isOver(endpoint, status)) devices.delete(endpoint);
          return isTaken;
        }),
      );
      deps.sent(call, userId, taken.filter(Boolean).length);
    });
  }

  /**
   * Whoever uses the chat sees it ring there, and needs no notification. But
   * only an app that knows calls shows one: it asks for it at once. An older
   * one that is still open would swallow the call without a word, so its
   * owner's devices are notified after all.
   */
  private async isShown(call: Call, userId: string): Promise<boolean> {
    if (!this.deps.isActive(userId)) return false;
    if (!call.ringing.get(userId)?.shown) await this.deps.wait(SHOWN_MS);
    return call.ringing.get(userId)?.shown !== false;
  }

  /**
   * Someone counts as using the chat for two minutes. Who sits there takes the
   * call, or doesn't; who has left hears it from their phone.
   */
  private isLeftAlone(call: Call, userId: string): boolean {
    const since = call.ringing.get(userId)?.since ?? Infinity;
    return this.deps.now() - since >= LEFT_ALONE_MS;
  }

  /**
   * Someone who muted the conversation, or blocked the caller, isn't notified.
   * The caller must not see that: they are told what they would be told, and
   * no sooner, or the mute shows.
   */
  private async pretend(call: Call, userId: string): Promise<void> {
    const { deps } = this;
    try {
      const isShown = await this.isShown(call, userId);
      if (isShown && !this.isLeftAlone(call, userId)) return;
      const theirs = (await deps.devices(call, userId)).filter(
        (device) =>
          !this.ended.has(device.endpoint) &&
          !(isShown && deps.isChiming(device)),
      );
      if (theirs.length > 0) await deps.wait(this.tookMs);
      deps.sent(call, userId, theirs.length);
    } catch {
      // As for anyone whose devices can't be looked up: nothing is known.
    }
  }

  /** Counts a push service's answers; forgets an address that has ended. */
  private async isOver(endpoint: string, status: number): Promise<boolean> {
    if (!hasEnded(status)) {
      this.ended.delete(endpoint);
      return false;
    }
    const now = this.deps.now();
    const seen = this.ended.get(endpoint) ?? { since: now, times: 0 };
    this.ended.set(endpoint, { ...seen, times: seen.times + 1 });
    if (seen.times + 1 < ENDED_AFTER || now - seen.since < ENDED_FOR_MS) {
      return false;
    }
    this.ended.delete(endpoint);
    await this.deps.remove(endpoint).catch(() => undefined);
    return true;
  }

  /** Has the devices that rang say what became of it. */
  async hush(
    call: Call,
    userId: string,
    why: Hushed,
    /** The one it was answered on, which doesn't need to hear of it. */
    here?: string,
  ): Promise<void> {
    const hushed = this.next(call, userId, async (shown, took) => {
      const devices = [...shown.values()];
      // Rung again meanwhile, they start anew.
      shown.clear();
      took.clear();
      if (devices.length === 0) {
        if (why === "UNANSWERED") await this.deps.missed(call, userId);
        return;
      }
      const names = await this.deps.names(call, userId);
      await Promise.all(
        devices.map(async (device) => {
          if (why !== "UNANSWERED") {
            if (device.endpoint === here || pilesUp(device)) return;
          }
          await this.deps
            .send(
              device,
              payloadOf(
                call,
                device,
                names,
                why,
                true,
                call.unheard.has(userId),
              ),
              MISSED_TTL_SECONDS,
            )
            .catch(() => undefined);
        }),
      );
    });
    await hushed;
    const key = keyOf(call, userId);
    if (this.shown.get(key)?.last === hushed) this.shown.delete(key);
  }

  /** One thing after another for each person, so that the last word stays. */
  private next(
    call: Call,
    userId: string,
    task: (
      devices: Map<string, Subscription>,
      took: Set<string>,
    ) => Promise<void>,
  ): Promise<void> {
    const key = keyOf(call, userId);
    const known = this.shown.get(key) ?? {
      devices: new Map<string, Subscription>(),
      took: new Set<string>(),
      last: Promise.resolve(),
    };
    this.shown.set(key, known);
    known.last = known.last
      .then(() => task(known.devices, known.took))
      .catch(() => {});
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
  /** They use an app that doesn't show the call. */
  unheard = false,
): PushPayload {
  const hidden = device.hideText;
  const kind = call.video ? "video call" : "call";
  // Connect's push worker shows a title and a line of text, no buttons. So
  // the words say that it is a call, and what a tap does.
  const answer = unheard
    ? "Tap to answer. If no call shows, close Power Chat and open it again: it is out of date."
    : "Tap to answer.";
  // Whoever comes from this to the app as it is finds a line of text.
  const back = unheard
    ? "It didn't ring: Power Chat is out of date on a device of yours. Close it there and open it again, then call back."
    : "Tap to call back.";
  const [title, body] = {
    ringing: hidden
      ? ["📞 Incoming call", answer]
      : group
        ? [`📞 Incoming ${kind} in ${group}`, `${caller} is calling. ${answer}`]
        : [`📞 Incoming ${kind} from ${caller}`, answer],
    UNANSWERED: hidden
      ? ["Missed call", back]
      : [`Missed call from ${caller}`, group ? `In ${group}. ${back}` : back],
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
