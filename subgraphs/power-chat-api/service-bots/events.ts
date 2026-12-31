/**
 * Has services get what is no order to them. Each kind of event says how many
 * there may be, whether one may still go out, and what the service gets
 * ({@link KindOfEvent}); all the rest is the same for every kind and is here:
 *
 * - One is noted before what it is about is stored, and goes out once, to an
 *   address or to a program that asks.
 * - It begins no talk, has no address to answer at, and nothing is written
 *   into the chat about it, whatever becomes of it.
 * - Each service has a line of its own, one after another. So a slow one
 *   holds up nobody else, and while an order is on its way to it, the line
 *   waits.
 */
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import type { OutgoingDeps } from "../outgoing.js";
import { deliveryIdOf, type EventKind } from "../outgoing-bodies.js";
import type { Outcome } from "../outgoing-request.js";
import {
  isPulled,
  type OutgoingDB,
  type OutgoingRow,
  outgoingById,
} from "../outgoing-store.js";
import { Pace } from "../voice.js";
import {
  acknowledgeEvents,
  addEvents,
  beginEvents,
  endEvent,
  endLateEvents,
  eventsOf,
  type ServiceEventRow,
  servicesWithEvents,
  waitingEvents,
} from "./events-store.js";
import { LENT_MS, type Lease } from "./pulling-store.js";

type Db = IRelationalDb<OutgoingDB>;

/** What goes out, or why it doesn't, or that it isn't there yet. */
export type Ready =
  | { body: object }
  | { ended: string }
  /** What it is about isn't stored yet, or not listed. */
  | "LATER";

/** One kind of event that is no order. */
export type KindOfEvent = {
  /**
   * For each service. What is more isn't noted, and the list says so. Left
   * out, whoever notes them has counted.
   */
  most?: { count: number; withinMs: number; why: string };
  /** Asked right before it goes out, about things as they are then. */
  ready(row: OutgoingRow, event: ServiceEventRow): Promise<Ready>;
};
type Kinds = Partial<Record<EventKind, KindOfEvent>>;

/** What Outgoing does for this. */
export type EventsParts = {
  isOn(): boolean;
  /** One try at its address. */
  send(
    row: OutgoingRow,
    what: { delivery: string; body: string },
  ): Promise<Outcome>;
  /** Wakes the program of a service, if it asks right now. */
  wake(webhookId: string): void;
  /** Does something that nobody waits for. */
  aside(what: string, task: () => Promise<void>): void;
};

/** What a service is to get: for whom, of what, and where that is. */
export type NewEvent = {
  webhookId: string;
  event: EventKind;
  subject: string;
  channelId: string;
  /** When it came to be, for one that waited before; left out, now. */
  at?: string;
};

const A_MINUTE = 60_000;
/** Later than this, nothing goes out any more. */
export const EVENT_TOO_LATE_MS = 15 * A_MINUTE;
/** Longer than this no try takes: its server stopped in the middle. */
const TRY_ENDS_MS = A_MINUTE;
const TOO_LATE = "It couldn't go out within 15 minutes.";
const UNCLEAR = "It isn't clear whether this arrived";
const LATE = {
  lent: `${UNCLEAR}: it was picked up, and then nobody said that they have it.`,
  sent: `${UNCLEAR}: Power Chat stopped while it was sent.`,
  waited: TOO_LATE,
};
const capital = (text: string) => text[0].toUpperCase() + text.slice(1);

export class ServiceEvents {
  private readonly names: EventKind[];
  private readonly paces = new Map<EventKind, Pace>();
  private readonly told = new Pace(1, A_MINUTE);
  /** The services whose line goes on right now; true: look once more. */
  private readonly lines = new Map<string, boolean>();
  /** Orders that are on their way, for each service. */
  private readonly orders = new Map<string, Set<Promise<unknown>>>();
  /** Whether there may be something in the table that isn't over. */
  private hasWork = true;
  private lookedAt = -Infinity;

  constructor(
    private readonly deps: Pick<OutgoingDeps, "db" | "now">,
    private readonly kinds: Kinds,
    private readonly parts: EventsParts,
  ) {
    this.names = Object.keys(kinds) as EventKind[];
    for (const name of this.names) {
      const { most } = kinds[name]!;
      if (most) this.paces.set(name, new Pace(most.count, most.withinMs));
    }
  }

  // ── noting ──────────────────────────────────────────────────────────────

  /**
   * Notes what some services are to get, before what it is about is stored.
   * Once that is done, whoever calls says so with what this answers.
   */
  async note(events: readonly NewEvent[]): Promise<() => void> {
    const now = this.deps.now();
    const rows = events.flatMap((one) => {
      const { webhookId, event, subject, channelId, at } = one;
      const row: ServiceEventRow = {
        id: deliveryIdOf(webhookId, event, subject),
        ...{ webhook_id: webhookId, event, subject, channel_id: channelId },
        ...{ at: at ?? new Date(now).toISOString(), result: "WAITING" },
        ...{ begun_at: null, lease: null, acked_at: null },
        ...{ status: null, reason: null },
      };
      if (this.paces.get(event)?.allows(webhookId, now) ?? true) return [row];
      // One row for all that are too many within a minute.
      if (!this.told.allows(`${webhookId}\n${event}`, now)) return [];
      const reason = this.kinds[event]?.most?.why ?? null;
      return [{ ...row, result: "FAILED" as const, reason }];
    });
    if (rows.length === 0) return () => undefined;
    this.hasWork = true;
    await addEvents(await this.deps.db(), rows);
    return () => {
      for (const { webhook_id: id, result } of rows) {
        if (result === "WAITING") this.ring(id);
      }
    };
  }

  /** The newest of a service, for whoever runs it. */
  async of(webhookId: string): Promise<ServiceEventRow[]> {
    return eventsOf(await this.deps.db(), webhookId, this.deps.now());
  }

  // ── to an address ───────────────────────────────────────────────────────

  /** An order goes to a service: its line waits until that is over. */
  after(webhookId: string, order: Promise<unknown>): void {
    const all = this.orders.get(webhookId) ?? new Set();
    this.orders.set(webhookId, all);
    all.add(order);
    void order
      .catch(() => undefined)
      .finally(() => {
        all.delete(order);
        if (all.size === 0) this.orders.delete(webhookId);
      });
  }

  /** Something may be there for a service. */
  private ring(webhookId: string): void {
    this.parts.wake(webhookId);
    if (this.lines.has(webhookId)) {
      this.lines.set(webhookId, true);
      return;
    }
    this.lines.set(webhookId, false);
    this.parts.aside("sending an event to a service", async () => {
      try {
        do {
          this.lines.set(webhookId, false);
          await this.goOn(webhookId);
        } while (this.lines.get(webhookId) && this.parts.isOn());
      } finally {
        this.lines.delete(webhookId);
      }
    });
  }

  /** Sends what waits for one service, one after another. */
  private async goOn(webhookId: string): Promise<void> {
    const db = await this.deps.db();
    /** They aren't stored yet, and hold up no others. */
    const later = new Set<string>();
    while (this.parts.isOn()) {
      const orders = this.orders.get(webhookId);
      if (orders) {
        await Promise.allSettled(orders);
        continue;
      }
      const row = await outgoingById(db, webhookId);
      // A program asks for them itself: see lend.
      if (!row || isPulled(row)) return;
      const waiting = await this.waiting(db, row, later.size + 1);
      const event = waiting.find(({ id }) => !later.has(id));
      if (!event) return;
      const ready = await this.kinds[event.event]!.ready(row, event);
      if (ready === "LATER") later.add(event.id);
      else if ("ended" in ready) await this.end(db, event, ready.ended);
      else await this.send(db, row, event, JSON.stringify(ready.body));
    }
  }

  private async send(
    db: Db,
    row: OutgoingRow,
    { id }: ServiceEventRow,
    body: string,
  ): Promise<void> {
    // From here on it counts as tried, whenever this server stops.
    const begun = await beginEvents(db, [id], this.deps.now(), null);
    if (begun.length === 0) return;
    const outcome = await this.parts.send(row, { delivery: id, body });
    await endEvent(db, id, {
      status: outcome.status,
      ...(outcome.is === "taken"
        ? { result: "SENT", reason: null }
        : { result: "FAILED", reason: capital(outcome.why) }),
    });
  }

  private waiting(db: Db, { id }: OutgoingRow, most: number) {
    const since = this.deps.now() - EVENT_TOO_LATE_MS;
    return waitingEvents(db, id, this.names, since, most);
  }

  private end = (db: Db, { id }: ServiceEventRow, reason: string) =>
    endEvent(db, id, { result: "FAILED", status: null, reason });

  // ── to a program that asks ──────────────────────────────────────────────

  /** Lends a program what waits, up to `most`. It gets each only here. */
  async lend(
    row: OutgoingRow,
    most: number,
    lease: string,
    isGone: () => boolean,
  ): Promise<Array<{ id: string; body: object }>> {
    // Another server may have noted something: only the table knows.
    if (most <= 0) return [];
    const db = await this.deps.db();
    const bodies = new Map<string, object>();
    /** They aren't stored yet, and hold up no others. */
    const later = new Set<string>();
    let isMore: boolean;
    do {
      const limit = later.size + most;
      const waiting = await this.waiting(db, row, limit);
      isMore = waiting.length === limit;
      const next = waiting
        .filter(({ id }) => !later.has(id) && !bodies.has(id))
        .slice(0, most - bodies.size);
      for (const event of next) {
        const ready = await this.kinds[event.event]!.ready(row, event);
        if (ready === "LATER") later.add(event.id);
        else if ("ended" in ready) await this.end(db, event, ready.ended);
        else bodies.set(event.id, ready.body);
      }
    } while (isMore && bodies.size < most);
    // Nobody is there to take them: the next request gets them.
    if (isGone()) return [];
    const now = this.deps.now();
    const lent = await beginEvents(db, [...bodies.keys()], now, lease);
    const taken = new Set(lent.map(({ id }) => id));
    return [...bodies].flatMap(([id, body]) =>
      taken.has(id) ? [{ id, body }] : [],
    );
  }

  /** Which of these a program has, as it says now or said before. */
  async acknowledge(
    { id }: OutgoingRow,
    leases: readonly Lease[],
  ): Promise<string[]> {
    const db = await this.deps.db();
    const now = this.deps.now();
    return acknowledgeEvents(db, id, leases, now, now - LENT_MS);
  }

  // ── what is left ────────────────────────────────────────────────────────

  /** Ends what is late, and goes on with what an earlier server left. */
  async look(): Promise<void> {
    const now = this.deps.now();
    // Another server may have noted something, and stopped before it was sent.
    if (!this.hasWork && now - this.lookedAt < A_MINUTE) return;
    const db = await this.deps.db();
    // Before anything is read: what is noted from here on counts again.
    this.hasWork = false;
    this.lookedAt = now;
    try {
      const begunBefore = now - TRY_ENDS_MS;
      const notedBefore = now - EVENT_TOO_LATE_MS;
      await endLateEvents(db, { begunBefore, notedBefore }, LATE);
      for (const id of await servicesWithEvents(db)) {
        this.hasWork = true;
        this.ring(id);
      }
    } catch (error) {
      this.hasWork = true;
      throw error;
    }
  }
}
