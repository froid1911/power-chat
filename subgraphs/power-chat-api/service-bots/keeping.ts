/**
 * Who runs a service, and with which keys. Only its owner makes keys and
 * hands it on, and whoever accepts it does so with a sign-in. When its owner
 * is no administrator any more, another one can take it over: what led to
 * the old one's machine is wiped then. Its id and its history stay.
 */
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { generateId } from "document-model";
import { createHash } from "node:crypto";
import type { Keys } from "../bots/deps.js";
import { refused } from "../bots/input.js";
import { atLeast, can, channelLevel, isMember } from "../permissions.js";
import type { OutgoingBy, OutgoingDeps } from "../outgoing.js";
import { forAnswers, newAnswerKey } from "../outgoing-answers.js";
import {
  channelsOf,
  hasOwner,
  privateAmong,
  quietIn,
} from "../outgoing-standing.js";
import {
  changeOutgoing,
  changeWay,
  isPulled,
  type OutgoingDB,
  type OutgoingRow,
} from "../outgoing-store.js";
import { putAddress, putAddressIn } from "./addresses-store.js";
import { MOST_KEYS, newKey } from "./keys.js";
import {
  addKey,
  keysOf,
  removeKey,
  removeKeysOf,
  type ServiceKeyRow,
} from "./keys-store.js";

type Db = IRelationalDb<OutgoingDB>;

/** What Outgoing does for this. */
export type KeepingParts = {
  assertOn(): Keys;
  own(db: Db, serverId: string, webhookId: string): Promise<OutgoingRow>;
  changing(serverId: string, change: (db: Db) => Promise<void>): Promise<void>;
};

const ANOTHER_OWNER = {
  sure: "Somebody else runs it now.",
  unclear:
    "It isn't clear whether this arrived: somebody else runs this bot now.",
};

const ANSWERS_ENDED = {
  sure: "Its addresses for answers were ended meanwhile. Send it again.",
  unclear:
    "It isn't clear whether this arrived: its addresses for answers were ended meanwhile.",
};

const notYours = () =>
  refused("Only whoever runs this bot can do that.", "NOT_YOURS");

/**
 * Stands for what a service is set to do and where its messages go. Whoever
 * accepts one sends back the mark that they saw. It isn't told that its
 * picture is another one now, or that it was paused: that leads nowhere.
 */
export const markOf = (row: OutgoingRow): string =>
  createHash("sha256")
    .update(
      JSON.stringify([
        ...[row.made_by, row.name, row.word, row.purpose],
        ...[row.channel_ids, row.private_given, row.via, row.host],
        // Sealed anew whenever they are set, and what stays is kept as it is.
        ...[row.address_sealed, row.secret_sealed],
        ...[row.who, row.people, row.answers, row.scopes],
      ]),
    )
    .digest("base64url");

export const shownKey = (row: ServiceKeyRow) => ({
  id: row.id,
  hint: row.hint,
  madeAt: row.made_at,
  lastUsedAt: row.last_used_at,
});

export class Keeping {
  constructor(
    private readonly deps: OutgoingDeps,
    private readonly parts: KeepingParts,
  ) {}

  /** Whether keys and pulling are offered: only where people are known. */
  get isOffered(): boolean {
    return this.deps.provesPeople();
  }

  /** What has to do with keys needs to know who asks, not who says so. */
  assertProved({ proved }: Pick<OutgoingBy, "proved">): void {
    if (!this.isOffered) {
      throw refused(
        "Your workspace doesn't check who is writing, so there are no keys here.",
        "NEEDS_SIGN_IN",
      );
    }
    if (proved) return;
    throw refused("Sign in with Renown for this.", "SIGN_IN_REQUIRED");
  }

  // ── keys ────────────────────────────────────────────────────────────────

  /** Makes a key. It is told here and never again. */
  async makeKey(by: OutgoingBy, webhookId: string) {
    this.parts.assertOn();
    this.assertProved(by);
    const { key, hash, hint } = newKey();
    const row: ServiceKeyRow = {
      ...{ id: generateId(), webhook_id: webhookId, hash, hint },
      ...{ made_by: by.actor, made_at: this.at(), last_used_at: null },
    };
    await this.parts.changing(by.serverId, async (db) => {
      const hook = await this.owned(db, by, webhookId);
      if ((await keysOf(db, [webhookId])).length >= MOST_KEYS) {
        throw refused(
          `A bot has at most ${MOST_KEYS} keys. Take one away first.`,
          "TOO_MANY_KEYS",
        );
      }
      if (hook.private_given === null) {
        // From before there were keys: its owner has just seen its channels.
        const private_given = privateAmong(
          channelsOf(hook, by.state),
          by.state,
        );
        await changeOutgoing(db, webhookId, { private_given });
      }
      await addKey(db, row);
    });
    return { key: shownKey(row), secret: key };
  }

  /**
   * Takes a key away. With `endsAnswers`, for one that somebody else may have,
   * also every address to answer at that is out there, as at a hand-over: what
   * waits has such an address in it, and ends with a note.
   */
  async revokeKey(
    by: OutgoingBy,
    webhookId: string,
    keyId: string,
    endsAnswers = false,
  ) {
    this.assertProved(by);
    let isGone = false;
    await this.parts.changing(by.serverId, async (db) => {
      await this.owned(db, by, webhookId);
      isGone = await removeKey(db, webhookId, keyId);
      if (!endsAnswers) return;
      const change = this.newAnswers(webhookId);
      const now = this.deps.now();
      await changeWay(db, webhookId, change, ANSWERS_ENDED, now);
    });
    return isGone;
  }

  // ── quiet ───────────────────────────────────────────────────────────────

  /** As for AI bots: who may write there can stop it, administrators undo it. */
  async quiet(
    { serverId, state, actor }: Omit<OutgoingBy, "proved">,
    webhookId: string,
    channelId: string,
    isQuiet: boolean,
  ): Promise<void> {
    const channel = state.channels.find(({ id }) => id === channelId);
    const may = isQuiet
      ? atLeast(channelLevel(state, actor, channel), "WRITE")
      : can(state, actor, "ADMINISTRATOR");
    if (!may) {
      throw refused(
        isQuiet
          ? "Only people who can write in this channel can do that."
          : "Only the chat's administrators can have it answer here again.",
        "FORBIDDEN",
      );
    }
    await this.parts.changing(serverId, async (db) => {
      const row = await this.parts.own(db, serverId, webhookId);
      const others = quietIn(row).filter(
        (id) => id !== channelId && state.channels.some((one) => one.id === id),
      );
      const quiet = isQuiet ? [...others, channelId] : others;
      await changeOutgoing(db, webhookId, { quiet_in: JSON.stringify(quiet) });
    });
  }

  // ── another owner ───────────────────────────────────────────────────────

  /**
   * Offers it to an administrator. Null takes the offer back, and whoever it
   * is offered to declines it with that.
   */
  async offer(by: OutgoingBy, webhookId: string, to: string | null) {
    this.assertProved(by);
    const { serverId, state, actor } = by;
    const person = to?.trim().toLowerCase() ?? null;
    await this.parts.changing(serverId, async (db) => {
      const row = await this.parts.own(db, serverId, webhookId);
      const declines = person === null && row.offered_to === actor;
      if (row.made_by !== actor && !declines) throw notYours();
      if (person !== null) {
        const isKeeper =
          isMember(state, person) && can(state, person, "ADMINISTRATOR");
        if (person === actor || !isKeeper) {
          throw refused(
            "Pick another administrator of this chat.",
            "INVALID_OWNER",
          );
        }
      }
      await changeOutgoing(db, webhookId, { offered_to: person });
    });
  }

  /**
   * Accepts it. Address and secret stay, which the new owner agrees to; the
   * keys go, and an address of its own does, as whoever ran it before may
   * still have them. For one that is
   * pulled, so do the addresses to answer at, and what their program may
   * have begun with ends: the new owner's would do it once more. `mark` is of
   * what they saw: the old owner could change it and offer it again meanwhile.
   */
  async accept(by: OutgoingBy, webhookId: string, mark: string): Promise<void> {
    this.assertProved(by);
    const { serverId, state, actor } = by;
    await this.parts.changing(serverId, async (db) => {
      const row = await this.parts.own(db, serverId, webhookId);
      const isOffered = row.offered_to === actor;
      if (!isOffered || !(await hasOwner(this.deps, row, state))) {
        throw refused("This bot isn't offered to you.", "NOT_OFFERED");
      }
      if (mark !== markOf(row)) {
        const goes = isPulled(row)
          ? "a program of its owner fetches its messages"
          : `its messages go to ${row.host || "no address"}`;
        throw refused(
          `This bot was changed since you opened it. As it is now, ${goes}. Look at its page again before you accept it.`,
          "CHANGED_SINCE",
        );
      }
      if (!isPulled(row)) {
        await db.transaction().execute(async (trx) => {
          await changeOutgoing(trx, webhookId, this.ownedBy(by));
          await removeKeysOf(trx, webhookId);
          await putAddressIn(trx, webhookId, null, ANOTHER_OWNER);
        });
        return;
      }
      const change = { ...this.ownedBy(by), ...this.newAnswers(webhookId) };
      await removeKeysOf(db, webhookId);
      await putAddress(db, webhookId, null, ANOTHER_OWNER);
      const now = this.deps.now();
      await changeWay(db, webhookId, change, ANOTHER_OWNER, now);
    });
  }

  /** For one whose owner is gone. It is paused until its new one is ready. */
  async takeOver(by: OutgoingBy, webhookId: string): Promise<void> {
    this.parts.assertOn();
    this.assertProved(by);
    const { serverId, state } = by;
    await this.parts.changing(serverId, async (db) => {
      const row = await this.parts.own(db, serverId, webhookId);
      if (await hasOwner(this.deps, row, state)) {
        throw refused(
          "Whoever runs this bot is still an administrator. They can hand it over.",
          "HAS_OWNER",
        );
      }
      // First, so that nothing of theirs works should this stop in between.
      await removeKeysOf(db, webhookId);
      await putAddress(db, webhookId, null, ANOTHER_OWNER);
      const wiped = {
        ...this.ownedBy(by),
        ...{ address_sealed: "", host: "", secret_sealed: null },
        ...this.newAnswers(webhookId),
        ...{ scopes: "[]", paused: true },
        // Without its host, one that 1.18 gave an address would be pulled.
        ...(!isPulled(row) && { via: "PUSH" as const }),
      };
      const now = this.deps.now();
      await changeWay(db, webhookId, wiped, ANOTHER_OWNER, now);
    });
  }

  /** Whoever ran it has addresses to answer at, too: they end with this. */
  private newAnswers(webhookId: string) {
    const box = this.parts.assertOn();
    return {
      answers_sealed: box.seal(newAnswerKey(), forAnswers(webhookId)),
    };
  }

  private ownedBy({ state, actor }: OutgoingBy) {
    return {
      made_by: actor,
      made_by_name: state.members.find(({ id }) => id === actor)?.name ?? "",
      offered_to: null,
    };
  }

  private async owned(db: Db, { serverId, actor }: OutgoingBy, id: string) {
    const row = await this.parts.own(db, serverId, id);
    if (row.made_by !== actor) throw notYours();
    return row;
  }

  private at(): string {
    return new Date(this.deps.now()).toISOString();
  }
}
