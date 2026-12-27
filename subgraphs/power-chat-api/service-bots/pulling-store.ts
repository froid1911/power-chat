/**
 * The deliveries of a service whose program asks for them.
 *
 * | It is   | And then                    | Becomes                           |
 * |---------|-----------------------------|-----------------------------------|
 * | waiting | it is taken in time         | lent for a minute, with a lease   |
 * | lent    | its lease comes back        | done, and for a day the same says |
 * |         |                             | yes again                         |
 * | lent    | the minute is over          | waiting                           |
 * | waiting | 15 minutes are over         | over, with a note                 |
 * | either  | its orders go another way   | over, with a note                 |
 *
 * All of them are rows with the result WAITING and no `next_at`: whatever
 * sends deliveries, 1.18 too, never sees them.
 */
import type { Kysely } from "kysely";
import type { OutgoingDB, OutgoingDeliveryRow } from "../outgoing-store.js";

type Db = Kysely<OutgoingDB>;

export const LENT_MS = 60_000;
/** For so long the same acknowledgement is answered with yes. */
const KNOWN_MS = 24 * 60 * 60_000;

export type Lease = { delivery: string; lease: string };

const at = (ms: number) => new Date(ms).toISOString();

/** What waits for a service and what is lent, the oldest first. */
export function toPull(
  db: Db,
  webhookId: string,
  since: number,
  most: number,
): Promise<Array<OutgoingDeliveryRow>> {
  return db
    .selectFrom("outgoing_deliveries")
    .selectAll()
    .where("webhook_id", "=", webhookId)
    .where("result", "=", "WAITING")
    .where("next_at", "is", null)
    .where("at", ">=", at(since))
    .orderBy("at", "asc")
    .orderBy("id", "asc")
    .limit(most)
    .execute();
}

/** Lends those that nobody else has, and says which. */
export async function lend(
  db: Db,
  ids: readonly string[],
  lease: string,
  now: number,
): Promise<OutgoingDeliveryRow[]> {
  if (ids.length === 0) return [];
  return db
    .updateTable("outgoing_deliveries")
    .set((eb) => ({
      ...{ lease, lent_until: at(now + LENT_MS) },
      tries: eb("tries", "+", 1),
    }))
    .where("id", "in", [...ids])
    .where("result", "=", "WAITING")
    .where("next_at", "is", null)
    .where((eb) =>
      eb.or([eb("lent_until", "is", null), eb("lent_until", "<=", at(now))]),
    )
    .returningAll()
    .execute();
}

/**
 * Notes that the service has them: those that are lent to it right now, by
 * this lease. They are due to be told of in the chat after `until`.
 */
export async function acknowledge(
  db: Db,
  webhookId: string,
  leases: readonly Lease[],
  now: number,
  until: number,
): Promise<OutgoingDeliveryRow[]> {
  if (leases.length === 0) return [];
  return db.transaction().execute(async (trx) => {
    const done = await trx
      .updateTable("outgoing_deliveries")
      .set({
        ...{ result: "SENT", reason: null, body_sealed: null },
        ...{ acked_at: at(now), lent_until: null, next_at: at(until) },
      })
      .where("webhook_id", "=", webhookId)
      .where("result", "=", "WAITING")
      .where("next_at", "is", null)
      .where("lent_until", ">", at(now))
      .where((eb) =>
        eb.or(
          leases.map(({ delivery, lease }) =>
            eb.and([eb("id", "=", delivery), eb("lease", "=", lease)]),
          ),
        ),
      )
      .returningAll()
      .execute();
    const last = done
      .map((row) => row.at)
      .sort()
      .at(-1);
    if (last) {
      await trx
        .updateTable("outgoing_webhooks")
        .set({ last_at: last, last_result: "SENT" })
        .where("id", "=", webhookId)
        .where((eb) =>
          eb.or([eb("last_at", "is", null), eb("last_at", "<=", last)]),
        )
        .execute();
    }
    return done;
  });
}

/** Which of these were acknowledged before, by the same lease. */
export async function acknowledgedBefore(
  db: Db,
  webhookId: string,
  leases: readonly Lease[],
  now: number,
): Promise<Set<string>> {
  if (leases.length === 0) return new Set();
  const rows = await db
    .selectFrom("outgoing_deliveries")
    .select(["id", "lease"])
    .where("webhook_id", "=", webhookId)
    .where(
      "id",
      "in",
      leases.map(({ delivery }) => delivery),
    )
    .where("acked_at", ">=", at(now - KNOWN_MS))
    .execute();
  const known = new Map(rows.map(({ id, lease }) => [id, lease]));
  return new Set(
    leases
      .filter(({ delivery, lease }) => known.get(delivery) === lease)
      .map(({ delivery }) => delivery),
  );
}
