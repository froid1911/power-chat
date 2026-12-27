/**
 * What the program of a service does with its key: it looks who it is, writes,
 * changes what it wrote, and gets its orders. A key says which service calls;
 * what that may do is asked anew at each call (may-act.ts).
 *
 * A key is in no log, no error and no list. Neither is a text.
 */
import type { WebhookReply } from "@powerhousedao/shared/processors";
import type { OutgoingDeps } from "../outgoing.js";
import type { Answering } from "../outgoing-answering.js";
import { quietIn, turnedPrivate, channelsOf } from "../outgoing-standing.js";
import { isPulled } from "../outgoing-store.js";
import { Pace } from "../voice.js";
import { visible } from "../webhook-formats.js";
import { comeBack, json, reasonOf } from "../webhook-intake.js";
import { BAD_KEY, keyIn } from "../write-requests.js";
import { hashIn } from "./keys.js";
import { type KeyUse, noteUse, serviceByKey } from "./keys-store.js";
import { isNo, mayAct, type No, no } from "./may-act.js";
import { MOST_WAIT_S, Pulling, type PullingParts } from "./pulling.js";
import type { Lease } from "./pulling-store.js";
import type { PassingOn } from "./passing.js";
import type { ReadingAlong } from "./reading.js";
import { scopesOf } from "./scopes.js";
import { KeyUses } from "./uses.js";
import {
  badText,
  NOT_ITS,
  refusal,
  ServiceWriting,
  type Noting,
  type Who,
} from "./writing.js";

const NOTE_USE_EVERY_MS = 5 * 60_000;
const MOST_LEASES = 100;
/** Of all calls of a bot together; what it writes has a limit of its own. */
const CALLS_A_MINUTE = 240;
const A_MINUTE = 60_000;

const UNKNOWN_KEY = no(401, "BAD_KEY", "This key isn't good.");
const OFF = no(503, "TRY_AGAIN", "This server isn't ready. Come back later.");
const FAILED = no(503, "TRY_AGAIN", "That didn't work. Send the same again.");
const TOO_FAST = no(
  ...([429, "TOO_MANY"] as const),
  `A bot can call ${CALLS_A_MINUTE} times a minute. A request can wait: see wait.`,
);
const invalid = (message: string) => no(400, "INVALID", message);

/** A call as it came in. */
export type Call = {
  headers: Record<string, string>;
  body: Record<string, unknown>;
  signal?: AbortSignal;
};

export class ServiceBots {
  private readonly writing: ServiceWriting;
  private readonly pulling: Pulling;
  /** What was written with keys lately. */
  readonly uses: KeyUses;
  private readonly pace = new Pace(CALLS_A_MINUTE, A_MINUTE);

  constructor(
    private readonly deps: OutgoingDeps,
    /** Whether anything is taken: not while this server starts or stops. */
    private readonly isOn: () => boolean,
    answering: Answering,
    private readonly parts: PullingParts & {
      readonly reading: Pick<ReadingAlong, "readAgain" | "onIn">;
      readonly passing: Pick<PassingOn, "readAgain" | "onIn">;
    },
  ) {
    this.writing = new ServiceWriting(deps, answering);
    this.pulling = new Pulling(deps, parts);
    this.uses = new KeyUses(deps);
  }

  // ── the calls ───────────────────────────────────────────────────────────

  /** What the service is, and where. */
  me(call: Call): Promise<WebhookReply> {
    return this.with(call, async (who) => {
      const row = await who();
      if (isNo(row)) return refusal(row);
      const may = await mayAct(this.deps, row, null, "LOOK");
      if (isNo(may)) return refusal(may);
      const { state } = may;
      await this.parts.reading.readAgain();
      const reads = await this.parts.reading.onIn(row, state);
      await this.parts.passing.readAgain();
      const passes = await this.parts.passing.onIn(row, state);
      const closed = [...quietIn(row), ...turnedPrivate(row, state)];
      const channels = channelsOf(row, state).map((id) => ({
        id,
        name: state.channels.find((one) => one.id === id)?.name ?? "",
        open: !closed.includes(id),
        readsAlong: reads.includes(id),
        passesOn: passes.includes(id),
      }));
      return json(200, {
        ...{ id: row.id, name: row.name, word: row.word },
        chat: { id: row.server_id, name: state.name },
        ...{ channels, scopes: scopesOf(row), answers: row.answers },
        pulls: isPulled(row),
      });
    });
  }

  post(call: Call): Promise<WebhookReply> {
    return this.with(call, async (who, note) => {
      const { channelId, text, replyToId = null } = call.body;
      if (!isId(channelId)) {
        return refusal(invalid("channelId is missing."));
      }
      if (replyToId !== null && !isId(replyToId)) {
        return refusal(invalid("replyToId is no id of a message."));
      }
      if (typeof text !== "string") return refusal(invalid("text is missing."));
      const shown = visible(text);
      const bad = badText(shown);
      if (bad) return refusal(bad);
      const key = keyIn(call.headers);
      if (key === undefined) return refusal(invalid(BAD_KEY));
      return this.writing.post(who, {
        ...{ channelId, text: shown, replyToId, key, note },
      });
    });
  }

  edit(call: Call, messageId: string): Promise<WebhookReply> {
    return this.with(call, async (who, note) => {
      const { text } = call.body;
      if (typeof text !== "string") return refusal(invalid("text is missing."));
      if (!isId(messageId)) return refusal(NOT_ITS);
      const shown = visible(text);
      const bad = badText(shown);
      if (bad) return refusal(bad);
      return this.writing.edit(who, messageId, shown, note);
    });
  }

  take(call: Call): Promise<WebhookReply> {
    return this.with(call, async (who) => {
      const { wait = 0 } = call.body;
      if (typeof wait !== "number" || !(wait >= 0 && wait <= MOST_WAIT_S)) {
        const why = `wait is a number of seconds, up to ${MOST_WAIT_S}.`;
        return refusal(invalid(why));
      }
      return this.pulling.take(who, wait, call.signal);
    });
  }

  acknowledge(call: Call): Promise<WebhookReply> {
    return this.with(call, async (who) => {
      const { events } = call.body;
      if (
        !Array.isArray(events) ||
        events.length === 0 ||
        events.length > MOST_LEASES ||
        !events.every(isLease)
      ) {
        const why = `events is a list of 1 to ${MOST_LEASES}, each with delivery and lease.`;
        return refusal(invalid(why));
      }
      return this.pulling.acknowledge(who, events);
    });
  }

  // ── who calls ───────────────────────────────────────────────────────────

  /**
   * Does something for whoever has a good key. What can't be one is refused
   * before anything is read, and before the rest of the call is looked at.
   */
  private async with(
    { headers }: Call,
    task: (who: Who, note: Noting) => Promise<WebhookReply>,
  ): Promise<WebhookReply> {
    const hash = hashIn(headers.authorization);
    if (hash === null) return refusal(UNKNOWN_KEY, ASK_FOR_KEY);
    let isCounted = false;
    let use: KeyUse | undefined;
    const note: Noting = (what, message) => {
      if (use) this.uses.note(use, what, message);
    };
    const who = async () => {
      const found = await this.caller(hash);
      if (!isNo(found)) use = found;
      const row = isNo(found) ? found : found.row;
      if (isCounted || isNo(row)) return row;
      isCounted = true;
      return this.pace.allows(row.id, this.deps.now()) ? row : TOO_FAST;
    };
    try {
      const { headers: said, ...reply } = await task(who, note);
      const more =
        reply.status === 401
          ? ASK_FOR_KEY
          : reply.status === 429 || reply.status === 503
            ? comeBack()
            : {};
      return { ...reply, headers: { ...more, ...said } };
    } catch (error) {
      this.deps.warn(`a bot's call failed: ${reasonOf(error)}`);
      return refusal(FAILED, comeBack());
    }
  }

  private async caller(hash: string): Promise<KeyUse | No> {
    if (!this.isOn()) return OFF;
    const use = await serviceByKey(await this.deps.db(), hash);
    if (!use) return UNKNOWN_KEY;
    await this.noteUse(use);
    return use;
  }

  /** Not at each call: that would be a write for each. */
  private async noteUse({ key }: KeyUse): Promise<void> {
    const now = this.deps.now();
    const last = key.last_used_at ? Date.parse(key.last_used_at) : 0;
    if (now - last < NOTE_USE_EVERY_MS) return;
    try {
      const db = await this.deps.db();
      await noteUse(db, key.id, new Date(now).toISOString());
    } catch (error) {
      this.deps.warn(`couldn't note that a key was used: ${reasonOf(error)}`);
    }
  }
}

const ASK_FOR_KEY = { "www-authenticate": "Bearer" };

/** Whoever makes a chat chooses its ids, so nearly anything is one. */
const isId = (it: unknown): it is string =>
  typeof it === "string" && /^[^\p{C}]{1,255}$/u.test(it);

const isLease = (it: unknown): it is Lease => {
  const { delivery, lease } = (it ?? {}) as Partial<Record<string, unknown>>;
  return isId(delivery) && isId(lease);
};
