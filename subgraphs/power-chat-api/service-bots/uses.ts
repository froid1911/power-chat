/**
 * Takes note of what is written and changed with keys. No call waits for that
 * or costs a query more: it is kept in memory and written down for all bots
 * together, about a second after the first of them and before it is read. A
 * server that stops loses that second, also when it is told to stop: a
 * Switchboard is gone a few milliseconds later, before anything is written.
 */
import type { OutgoingDeps } from "../outgoing.js";
import { reasonOf } from "../webhook-intake.js";
import type { KeyUse } from "./keys-store.js";
import { addUses, type KeyUseRow, usesOf } from "./uses-store.js";
import type { Noting } from "./writing.js";

/** As many as deliveries, for as long. */
const MOST = 50;
const KEEP_MS = 30 * 24 * 60 * 60_000;
/** While the database is away. */
const MOST_IN_MEMORY = 1000;
/** What comes within this time is written down in one go. */
const SAVE_AFTER_MS = 1_000;

export class KeyUses {
  private noted = new Map<string, KeyUseRow>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private saving: Promise<void> = Promise.resolve();

  constructor(
    private readonly deps: Pick<OutgoingDeps, "db" | "now" | "warn">,
  ) {}

  note(
    { row, key }: KeyUse,
    what: Parameters<Noting>[0],
    { id, channelId }: Parameters<Noting>[1],
  ): void {
    const at = new Date(this.deps.now()).toISOString();
    const before = this.noted.get(id);
    this.noted.set(id, {
      ...{ message_id: id, webhook_id: row.id, channel_id: channelId },
      ...{ hint: key.hint, at },
      wrote_at: what === "WROTE" ? at : (before?.wrote_at ?? null),
      changed_at: what === "CHANGED" ? at : (before?.changed_at ?? null),
    });
    if (this.timer) return;
    this.timer = setTimeout(() => void this.save(), SAVE_AFTER_MS);
    this.timer.unref();
  }

  /**
   * Writes down what there is. Never throws: what fails is tried again with
   * the next round of outgoing.ts, or before it is read. One after another:
   * whoever reads then also finds what was already on its way.
   */
  save(): Promise<void> {
    return (this.saving = this.saving.then(() => this.write()));
  }

  private async write(): Promise<void> {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (this.noted.size === 0) return;
    const saving = this.noted;
    this.noted = new Map();
    try {
      await addUses(await this.deps.db(), [...saving.values()]);
    } catch (error) {
      this.deps.warn(`couldn't note what keys did: ${reasonOf(error)}`);
      for (const [id, newer] of this.noted) {
        const { wrote_at = null } = saving.get(id) ?? {};
        saving.set(id, { ...newer, wrote_at: newer.wrote_at ?? wrote_at });
      }
      this.noted = new Map([...saving].slice(-MOST_IN_MEMORY));
    }
  }

  /** What was done with the keys of a service lately, the newest first. */
  async of(webhookId: string) {
    await this.save();
    const since = new Date(this.deps.now() - KEEP_MS).toISOString();
    const rows = await usesOf(await this.deps.db(), webhookId, since, MOST);
    return rows.map((row) => ({
      messageId: row.message_id,
      channelId: row.channel_id,
      hint: row.hint,
      writtenAt: row.wrote_at,
      changedAt: row.changed_at,
    }));
  }
}
