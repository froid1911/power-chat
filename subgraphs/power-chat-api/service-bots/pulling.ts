/**
 * How the program of a service gets its orders: it asks, its request is held
 * until there is one, and it says that it has it. See pulling-store.ts for
 * what becomes of an order meanwhile.
 */
import type { WebhookReply } from "@powerhousedao/shared/processors";
import { randomBytes } from "node:crypto";
import type { OutgoingDeps } from "../outgoing.js";
import {
  isPulled,
  type OutgoingDeliveryRow,
  type OutgoingRow,
} from "../outgoing-store.js";
import type { ServerState } from "../permissions.js";
import { json, reasonOf, tooMany } from "../webhook-intake.js";
import type { ServiceEvents } from "./events.js";
import { isNo, mayAct, no } from "./may-act.js";
import type { OpenPull, OpenPulls } from "./open-pulls.js";
import {
  acknowledge,
  acknowledgedBefore,
  LENT_MS,
  type Lease,
  lend,
  toPull,
} from "./pulling-store.js";
import { refusal, type Who } from "./writing.js";

export const MOST_WAIT_S = 25;
/** In one answer. */
export const MOST_TAKEN = 20;
/** Looked at for that: some may be lent already, some may not go out. */
const MOST_SEEN = 100;
/** The mark under a message is due again after this, should it fail. */
const TELLING_MS = 60_000;

const PUSHED = no(
  409,
  "NOT_PULLED",
  "This bot's orders are sent to its address. Whoever runs it can have them picked up instead.",
);

/** What Outgoing does for this. */
export type PullingParts = {
  readonly pulls: OpenPulls;
  /** What it gets beside its orders, which come first. */
  readonly events: Pick<ServiceEvents, "acknowledge" | "lend">;
  /** From when on a delivery isn't too late yet. */
  freshSince(): number;
  /** Why an order doesn't go out, as things are now. */
  whyNot(
    row: OutgoingRow,
    delivery: OutgoingDeliveryRow,
    state: ServerState,
  ): Promise<string | null>;
  /** What the service gets; null when it can't be opened any more. */
  bodyOf(delivery: OutgoingDeliveryRow): object | null;
  /** Ends one that can't go out, and tells the chat. */
  end(
    row: OutgoingRow,
    delivery: OutgoingDeliveryRow,
    why: string,
  ): Promise<void>;
  /** Shows in the chat that the service has them. Returns at once. */
  has(row: OutgoingRow, deliveries: readonly OutgoingDeliveryRow[]): void;
};

export const CANT_OPEN =
  "This server can't read the order any more. Send it again.";
const OLD_LEASE =
  "This lease isn't good any more: the minute was over, or the order ended. If it comes again, it is the same delivery.";

const events = (some: object[]) => json(200, { events: some });

export class Pulling {
  constructor(
    private readonly deps: OutgoingDeps,
    private readonly parts: PullingParts,
  ) {}

  /** What there is to do, now or as soon as there is something. */
  async take(
    who: Who,
    waitSeconds: number,
    signal?: AbortSignal,
  ): Promise<WebhookReply> {
    const first = await who();
    if (isNo(first)) return refusal(first);
    const now = this.deps.now();
    const of = { bot: first.id, chat: first.server_id };
    // Before the first look, so that nothing comes in between unnoticed.
    const pull = this.parts.pulls.begin(of, now, signal);
    if (!pull) return tooMany("Too many requests wait already. Come back.");
    try {
      return await this.held(who, first, pull, now + waitSeconds * 1000);
    } finally {
      pull.end();
    }
  }

  private async held(
    who: Who,
    first: OutgoingRow,
    pull: OpenPull,
    until: number,
  ): Promise<WebhookReply> {
    let row = first;
    for (;;) {
      if (!isPulled(row)) return refusal(PUSHED);
      const may = await mayAct(this.deps, row, null, "PULL");
      if (isNo(may)) return refusal(may);
      const { lent, freeAt } = await this.lend(row, may.state, pull);
      const left = until - this.deps.now();
      if (lent.length > 0 || pull.isGone || left <= 0) return events(lent);
      const wake = Math.min(left, freeAt - this.deps.now());
      const how = await pull.wait(wake);
      if (how === "GONE" || (how === "TIME" && wake === left)) {
        return events([]);
      }
      // Everything may have changed while it waited.
      const again = await who();
      if (isNo(again)) return refusal(again);
      row = again;
    }
  }

  /** `freeAt`: when the first of those that somebody else has is free again. */
  private async lend(
    row: OutgoingRow,
    state: ServerState,
    pull: OpenPull,
  ): Promise<{ lent: object[]; freeAt: number }> {
    const db = await this.deps.db();
    const now = this.deps.now();
    const since = this.parts.freshSince();
    const waiting = await toPull(db, row.id, since, MOST_SEEN);
    const isLent = ({ lent_until: until }: OutgoingDeliveryRow) =>
      until !== null && Date.parse(until) > now;
    const freeAt = Math.min(
      ...waiting.filter(isLent).map((one) => Date.parse(one.lent_until!)),
    );
    const good: string[] = [];
    let failed: { error: unknown } | undefined;
    for (const delivery of waiting) {
      if (isLent(delivery)) continue;
      let why: string | null;
      try {
        why = await this.parts.whyNot(row, delivery, state);
      } catch (error) {
        // It stays for the next request, and holds up no others.
        failed = { error };
        continue;
      }
      if (why !== null) await this.parts.end(row, delivery, why);
      else if (good.push(delivery.id) === MOST_TAKEN) break;
    }
    // Nobody is there to take them: the next request gets them at once.
    if (pull.isGone) return { lent: [], freeAt };
    const lease = randomBytes(18).toString("base64url");
    const taken = await lend(db, good, lease, this.deps.now());
    const lent: object[] = [];
    for (const delivery of taken.sort((a, b) => (a.at < b.at ? -1 : 1))) {
      const body = this.parts.bodyOf(delivery);
      if (body) lent.push({ lease, lentUntil: delivery.lent_until, body });
      else await this.parts.end(row, delivery, CANT_OPEN);
    }
    const room = MOST_TAKEN - lent.length;
    const until = new Date(this.deps.now() + LENT_MS).toISOString();
    const isGone = () => pull.isGone;
    const others = await this.parts.events
      .lend(row, room, lease, isGone)
      .catch((error: unknown) => {
        // The orders are lent already: without this answer nobody has them.
        if (lent.length === 0) throw error;
        this.deps.warn(`a bot got only its orders: ${reasonOf(error)}`);
        return [];
      });
    for (const { body } of others) lent.push({ lease, lentUntil: until, body });
    if (failed) {
      if (lent.length === 0) throw failed.error;
      this.deps.warn(`an order can't be read: ${reasonOf(failed.error)}`);
    }
    return { lent, freeAt };
  }

  /** Takes note that the service has some orders, and says which it refused. */
  async acknowledge(who: Who, leases: readonly Lease[]): Promise<WebhookReply> {
    const row = await who();
    if (isNo(row)) return refusal(row);
    const may = await mayAct(this.deps, row, null, "PULL");
    if (isNo(may)) return refusal(may);
    const db = await this.deps.db();
    const now = this.deps.now();
    const done = await acknowledge(db, row.id, leases, now, now + TELLING_MS);
    this.parts.has(row, done);
    const taken = new Set(done.map(({ id }) => id));
    const others = leases.filter(({ delivery }) => !taken.has(delivery));
    const before = await acknowledgedBefore(db, row.id, others, now);
    const left = others.filter(({ delivery }) => !before.has(delivery));
    // What is no order is in another table. Nobody waits for that in the chat.
    if (left.length > 0) {
      for (const id of await this.parts.events.acknowledge(row, left)) {
        taken.add(id);
      }
    }
    const refused = left.filter(({ delivery }) => !taken.has(delivery));
    return json(refused.length > 0 ? 409 : 200, {
      ...(refused.length > 0 && { code: "OLD_LEASE", message: OLD_LEASE }),
      acknowledged: [...taken, ...before],
      refused: refused.map(({ delivery }) => delivery),
    });
  }
}
