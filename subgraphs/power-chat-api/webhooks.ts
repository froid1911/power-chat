/**
 * Webhooks: an address of this Switchboard through which a service writes
 * into one channel of a chat. What administrators set for one is here; what
 * becomes of a delivery is in webhook-intake.ts.
 */
import type {
  IRelationalDb,
  IWebhookEndpoints,
  IWebhookScope,
  WebhookPolicy,
} from "@powerhousedao/shared/processors";
import { generateId } from "document-model";
import { GraphQLError } from "graphql";
import { createHash } from "node:crypto";
import type { DeliveryRow } from "./delivery-list.js";
import { can, isMember, type ServerState } from "./permissions.js";
import { webhookAuthor } from "./webhook-author.js";
import {
  Intake,
  type IntakeDeps,
  type NewMessage,
  reachable,
  reasonOf,
  shownDelivery,
} from "./webhook-intake.js";
import {
  channelFor,
  checkedInput,
  type WebhookInput,
} from "./webhook-input.js";
import {
  addWebhook,
  changeWebhook,
  deliveriesOf,
  facesOf,
  forgetOldDeliveries,
  noteDelivery,
  removeWebhook,
  serversWithWebhooks,
  wasTaken,
  webhookById,
  type WebhookRow,
  type WebhooksDB,
  webhooksOf,
} from "./webhook-store.js";

const MAX_WEBHOOKS = 25;
const TIDY_MS = 60 * 60 * 1000;

export type Standing = "ON" | "PAUSED" | "MAKER_GONE" | "CHANNEL_GONE";

/** What makes a webhook another one to whoever relies on what it writes. */
export type HookChange = "ADDRESS" | "CHANNEL" | "SIGNATURE" | "OWNER";

/** A webhook, for what is to follow from its messages. */
export type HookFacts = {
  id: string;
  serverId: string;
  name: string;
  channelId: string;
  standing: Standing;
  /** One for each part that counts: another value, and it was changed. */
  seals: Record<HookChange, string>;
};

export type WebhookDeps = IntakeDeps & {
  db(): Promise<IRelationalDb<WebhooksDB>>;
  /** Whether a chat is certainly gone, and not only out of reach. */
  isGone(serverId: string): Promise<boolean>;
  /** Whether someone can't use the chat, whatever its members say. */
  isShutOut(serverId: string, userId: string): Promise<boolean>;
  /** Names that members had before and nobody has now. */
  formerNames(serverId: string, state: ServerState): Promise<string[]>;
  /** See {@link Intake.coming}. */
  coming(message: NewMessage): Promise<() => Promise<void>>;
  /** Told before a webhook changes. Where it throws, nothing changes. */
  changing(webhookId: string, what: HookChange): Promise<void>;
  changed(serverId: string): void;
  lock<T>(key: string, task: () => Promise<T>): Promise<T>;
};

const NOT_ON: Record<Exclude<Standing, "ON">, string> = {
  PAUSED: "This webhook is paused.",
  MAKER_GONE:
    "Whoever is responsible for this webhook is no longer an administrator of the chat. Another administrator has to take it over.",
  CHANNEL_GONE:
    "The channel of this webhook doesn't exist any more. Choose another one in its settings.",
};
/** Its maker still has the role. */
const MAKER_OUT =
  "Whoever is responsible for this webhook can't open the chat any more. Another administrator has to take it over.";
const notFound = () =>
  new GraphQLError("This chat has no such webhook any more.", {
    extensions: { code: "WEBHOOK_NOT_FOUND" },
  });

export class Webhooks extends Intake<WebhookRow> {
  protected readonly family = "chat-webhooks";
  protected readonly noun = "webhook";
  private readonly tidying = new Set<string>();
  private tidyTimer: ReturnType<typeof setInterval> | undefined;

  constructor(protected override readonly deps: WebhookDeps) {
    super(deps);
  }

  /** Whether it is known here what webhooks there are, also at the end. */
  get hasBegun(): boolean {
    return this.addresses !== undefined;
  }

  override async start(scope: IWebhookScope): Promise<void> {
    clearInterval(this.tidyTimer);
    await super.start(scope);
    this.tidyTimer = setInterval(() => void this.tidy(), TIDY_MS);
    this.tidyTimer.unref();
  }

  override stop(): Promise<void> {
    clearInterval(this.tidyTimer);
    return super.stop();
  }

  // ── what the intake asks ────────────────────────────────────────────────

  protected async find(id: string): Promise<WebhookRow | undefined> {
    return webhookById(await this.deps.db(), id);
  }

  protected authorOf = ({ id }: WebhookRow) => webhookAuthor(id);

  protected async whyNot(hook: WebhookRow, state: ServerState) {
    const standing = await this.standing(hook, state);
    if (standing === "ON") return null;
    return standing === "MAKER_GONE" &&
      can(state, hook.made_by, "ADMINISTRATOR")
      ? MAKER_OUT
      : NOT_ON[standing];
  }

  protected verification = verification;

  protected coming(_: WebhookRow, message: NewMessage) {
    return this.deps.coming(message);
  }

  protected async note(row: DeliveryRow): Promise<void> {
    await noteDelivery(await this.deps.db(), row);
  }

  protected async wasTaken(id: string, key: string): Promise<boolean> {
    return wasTaken(await this.deps.db(), id, key);
  }

  protected override chatIsGone(serverId: string): void {
    void this.tidyAfter(serverId);
  }

  // ── the settings ────────────────────────────────────────────────────────

  async list(serverId: string, state: ServerState) {
    this.assertOn();
    const rows = await webhooksOf(await this.deps.db(), serverId);
    return Promise.all(rows.map((row) => this.shown(row, state)));
  }

  async save(
    serverId: string,
    state: ServerState,
    actor: string,
    webhookId: string | null,
    input: WebhookInput,
  ) {
    this.assertOn();
    const former = await this.deps.formerNames(serverId, state);
    const id = await this.changing(serverId, async (db) => {
      if (webhookId !== null) {
        const before = await this.own(db, serverId, webhookId);
        const after = checkedInput(input, state, former, before);
        if (after.channel_id !== before.channel_id) {
          await this.deps.changing(before.id, "CHANNEL");
        }
        if (signatureOf(after) !== signatureOf(before)) {
          await this.deps.changing(before.id, "SIGNATURE");
        }
        await changeWebhook(db, before.id, after);
        return before.id;
      }
      const checked = checkedInput(input, state, former);
      if ((await webhooksOf(db, serverId)).length >= MAX_WEBHOOKS) {
        throw new GraphQLError(
          `A chat has at most ${MAX_WEBHOOKS} webhooks. Delete one first.`,
          { extensions: { code: "TOO_MANY_WEBHOOKS" } },
        );
      }
      const id = generateId();
      await addWebhook(db, {
        id,
        server_id: serverId,
        ...checked,
        paused: false,
        ...madeBy(state, actor),
        created_at: this.at(),
        last_at: null,
        last_result: null,
      });
      return id;
    });
    return this.show(serverId, id, state);
  }

  async pause(
    serverId: string,
    state: ServerState,
    actor: string,
    webhookId: string,
    paused: boolean,
  ) {
    this.assertOn();
    await this.changing(serverId, async (db) => {
      const { id, made_by } = await this.own(db, serverId, webhookId);
      if (!paused && made_by !== actor) await this.deps.changing(id, "OWNER");
      // Whoever has it write again answers for it from now on.
      await changeWebhook(
        db,
        id,
        paused ? { paused } : { paused, ...madeBy(state, actor) },
      );
    });
    return this.show(serverId, webhookId, state);
  }

  /** Gives it a new address. The old one is dead at once. */
  async renew(serverId: string, state: ServerState, webhookId: string) {
    const endpoints = this.assertOn();
    await this.changing(serverId, async (db) => {
      const { id } = await this.own(db, serverId, webhookId);
      await this.deps.changing(id, "ADDRESS");
      await endpoints.revoke(id);
      await endpoints.endpointFor(id);
    });
    return this.show(serverId, webhookId, state);
  }

  async remove(serverId: string, webhookId: string): Promise<void> {
    this.assertOn();
    await this.changing(serverId, async (db) => {
      const { id } = await this.own(db, serverId, webhookId);
      await this.drop(db, id);
    });
  }

  async deliveries(serverId: string, webhookId: string) {
    this.assertOn();
    const db = await this.deps.db();
    const { id } = await this.own(db, serverId, webhookId);
    await this.writeDown();
    return (await deliveriesOf(db, id, this.deps.now())).map(shownDelivery);
  }

  /** What members see at the messages of a chat's webhooks. */
  async faces(serverId: string) {
    const rows = await facesOf(await this.deps.db(), serverId);
    return rows.map(({ id, name, color, picture }) => ({
      id: webhookAuthor(id),
      name,
      color,
      picture,
    }));
  }

  /** A webhook as it is this moment, or null once it is deleted. */
  async facts(webhookId: string): Promise<HookFacts | null> {
    const { addresses } = this;
    if (!addresses) throw new Error("webhooks haven't started");
    const row = await webhookById(await this.deps.db(), webhookId);
    const state = row && (await this.deps.chat(row.server_id));
    if (!row || !state) return null;
    return {
      id: row.id,
      serverId: row.server_id,
      name: row.name,
      channelId: row.channel_id,
      standing: await this.standing(row, state),
      seals: {
        ADDRESS: sealOf((await addresses.endpointFor(row.id)).token),
        CHANNEL: sealOf(row.channel_id),
        SIGNATURE: sealOf(signatureOf(row)),
        OWNER: sealOf(row.made_by),
      },
    };
  }

  /** Writes a message to try it out, by the same way as a real one. */
  async test(serverId: string, webhookId: string) {
    this.assertOn();
    const hook = await this.own(await this.deps.db(), serverId, webhookId);
    const text = "This is a test. The webhook can write into this channel.";
    const { row } = await this.take(
      hook,
      { is: "message", kind: "Test", text, answers: "OK" },
      { bytes: Buffer.byteLength(text), key: null, wait: false, isTest: true },
    );
    return shownDelivery(row);
  }

  private assertOn(): IWebhookEndpoints {
    if (this.endpoints) return this.endpoints;
    throw new GraphQLError("This Switchboard can't take webhooks.", {
      extensions: { code: "WEBHOOKS_OFF" },
    });
  }

  /** One change at a time in each chat, known to everyone at once. */
  private async changing<T>(
    serverId: string,
    change: (db: IRelationalDb<WebhooksDB>) => Promise<T>,
  ): Promise<T> {
    try {
      return await this.deps.lock(`webhooks:${serverId}`, async () =>
        change(await this.deps.db()),
      );
    } finally {
      this.forgetKnown();
      this.deps.changed(serverId);
    }
  }

  /** A webhook of this chat. Another chat's is as unknown as a made-up one. */
  private async own(
    db: IRelationalDb<WebhooksDB>,
    serverId: string,
    webhookId: string,
  ): Promise<WebhookRow> {
    const row = await webhookById(db, webhookId);
    if (row?.server_id !== serverId) throw notFound();
    return row;
  }

  private async drop(db: IRelationalDb<WebhooksDB>, id: string) {
    // The address first: whatever fails after that, nothing comes in any more.
    await this.endpoints?.revoke(id);
    this.forgetCounted(id);
    await removeWebhook(db, id);
  }

  private async show(serverId: string, id: string, state: ServerState) {
    return this.shown(
      await this.own(await this.deps.db(), serverId, id),
      state,
    );
  }

  private async shown(row: WebhookRow, state: ServerState) {
    const { url } = await this.assertOn().endpointFor(row.id);
    const maker = state.members.find((m) => m.id === row.made_by);
    return {
      id: row.id,
      name: row.name,
      color: row.color,
      picture: row.picture,
      channelId: row.channel_id,
      url: reachable(url),
      signature: row.signature,
      signatureHeader: row.signature_header,
      hasSecret: row.secret !== null,
      mentions: row.mentions,
      standing: await this.standing(row, state),
      madeBy: row.made_by,
      madeByName: maker?.name ?? row.made_by_name,
      createdAt: row.created_at,
      lastAt: row.last_at,
      lastResult: row.last_result,
    };
  }

  /** Whether it writes, and if not, why. */
  private async standing(
    row: WebhookRow,
    state: ServerState,
  ): Promise<Standing> {
    if (row.paused) return "PAUSED";
    if (
      !isMember(state, row.made_by) ||
      !can(state, row.made_by, "ADMINISTRATOR") ||
      (await this.deps.isShutOut(row.server_id, row.made_by))
    ) {
      return "MAKER_GONE";
    }
    return channelFor(state, row.channel_id) ? "ON" : "CHANNEL_GONE";
  }

  // ── cleaning up ─────────────────────────────────────────────────────────

  /** Forgets old deliveries, and the webhooks of chats that are gone. */
  async tidy(): Promise<void> {
    try {
      const db = await this.deps.db();
      await forgetOldDeliveries(db, this.deps.now());
      for (const id of await serversWithWebhooks(db)) await this.tidyAfter(id);
    } catch (error) {
      this.deps.warn(`couldn't tidy up webhooks: ${reasonOf(error)}`);
    }
  }

  private async tidyAfter(serverId: string): Promise<void> {
    // A flood to such an address asks only once.
    if (!this.isOn || this.tidying.has(serverId)) return;
    this.tidying.add(serverId);
    try {
      if (!(await this.deps.isGone(serverId))) return;
      await this.changing(serverId, async (db) => {
        for (const { id } of await webhooksOf(db, serverId)) {
          await this.drop(db, id);
        }
      });
    } catch (error) {
      this.deps.warn(
        `couldn't take away a deleted chat's webhooks: ${reasonOf(error)}`,
      );
    } finally {
      this.tidying.delete(serverId);
    }
  }
}

const madeBy = (state: ServerState, actor: string) => ({
  made_by: actor,
  made_by_name: state.members.find((m) => m.id === actor)?.name ?? "",
});

type Signed = Pick<WebhookRow, "signature" | "signature_header" | "secret">;
const signatureOf = (row: Signed) =>
  JSON.stringify([row.signature, row.signature_header, row.secret]);
const sealOf = (text: string) =>
  createHash("sha256").update(text).digest("hex").slice(0, 40);

/** How Switchboard checks a webhook's signature. */
function verification(hook: WebhookRow): WebhookPolicy["verify"] {
  const secret = hook.secret ?? undefined;
  const header = hook.signature_header ?? undefined;
  switch (hook.signature) {
    case "NONE":
      return undefined;
    case "GITHUB":
      return { scheme: "hmac-prefixed", secret };
    case "STRIPE":
      return { scheme: "hmac-timestamped", secret };
    case "HMAC":
      return { scheme: "hmac", secret, header };
    default:
      // Whatever it is, it is no reason to let everything in.
      return { scheme: "token", secret, header };
  }
}
