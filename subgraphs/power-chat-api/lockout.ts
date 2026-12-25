/**
 * What a ban closes, decided in one place. Every query, mutation, subscription
 * and HTTP route of the API asks here first, whatever else it checks: a call
 * added later is behind the same door, and a test goes through all of them.
 *
 * A ban is kept per chat, and conversations belong to no chat. Beyond its own
 * chat it closes them by this rule: whoever is banned is out of a conversation
 * when someone else in it has been in that chat too, unless both were together
 * in another chat, which hasn't banned them, before the ban. With no chat left
 * where they are or were, they are out of Power Chat altogether.
 *
 * Anyone signed in can make up a chat and put on its members whom they like.
 * So nothing here believes a list of members but for the last question, and
 * "has been in a chat" means that they called the API there themselves. A chat
 * made up after a ban opens nothing, and a ban in one where somebody never was
 * closes nothing to them.
 */
import { GraphQLError } from "graphql";
import { LastKnown } from "./last-known.js";

export type LockoutDeps = {
  /** Every ban on this Switchboard. */
  bans(): Promise<
    Array<{
      serverId: string;
      userId: string;
      at: string;
      /** From before 1.17.0. */
      old: boolean;
    }>
  >;
  /** Every chat on this Switchboard. */
  chats(): Promise<string[]>;
  /** Whether a chat is still there that isn't among them, as while the index is built anew. */
  isThere(id: string): Promise<boolean>;
  /** The members of a chat, or the people in a conversation. */
  people(id: string): Promise<string[]>;
  /** Everyone who has been in these chats, or where any of these people have, and since when: by the API's own notes. */
  visits(
    chats: string[],
    people: string[],
  ): Promise<Array<{ serverId: string; userId: string; since: string }>>;
  isConversation(id: string): Promise<boolean>;
};

/** Wallets are spelled in lower case; a guest's id is taken as it is. */
const spelled = (id: string) =>
  /^0x[0-9a-f]{40}$/i.test(id) ? id.toLowerCase() : id;

/** The bans someone has, by chat. */
type Bans = ReadonlyMap<string, { at: string; old: boolean }>;
type Known = {
  bans: Map<string, Map<string, { at: string; old: boolean }>>;
  chats: ReadonlySet<string>;
  /** Whether each is out altogether, as far as someone asked. */
  locked: Map<string, Promise<boolean>>;
};

export class Lockouts {
  private readonly known: LastKnown<Known>;
  /** By chat, then person: since when. */
  private readonly visits: LastKnown<Map<string, Map<string, string>>>;
  /** Banned from there once, and no more to be found. */
  private readonly gone = new Set<string>();

  constructor(
    private readonly deps: LockoutDeps,
    keepMs = 5000,
  ) {
    this.known = new LastKnown(() => this.load(), keepMs);
    this.visits = new LastKnown(() => this.loadVisits(), keepMs);
  }

  /** After a ban was set or lifted, or a banned person joined a chat: the next question reads all of it again. */
  forget(): void {
    this.known.forget();
    this.visits.forget();
  }

  private async load(): Promise<Known> {
    const rows = await this.deps.bans();
    const chats = new Set(rows.length > 0 ? await this.deps.chats() : []);
    // A ban goes with its chat: nobody is left who could lift it.
    for (const id of new Set(rows.map((row) => row.serverId))) {
      if (chats.has(id) || this.gone.has(id)) continue;
      if (!(await this.deps.isThere(id))) this.gone.add(id);
    }
    const bans: Known["bans"] = new Map();
    for (const { serverId, userId, at, old } of rows) {
      if (this.gone.has(serverId)) continue;
      const id = spelled(userId);
      const theirs =
        bans.get(id) ?? new Map<string, { at: string; old: boolean }>();
      bans.set(id, theirs.set(serverId, { at, old }));
    }
    return { bans, chats, locked: new Map() };
  }

  private async loadVisits(): Promise<Map<string, Map<string, string>>> {
    const { bans } = await this.known.get();
    const byChat = new Map<string, Map<string, string>>();
    const banning = new Set([...bans.values()].flatMap((b) => [...b.keys()]));
    for (const { serverId, userId, since } of await this.deps.visits(
      [...banning],
      [...bans.keys()],
    )) {
      const there = byChat.get(serverId) ?? new Map<string, string>();
      byChat.set(serverId, there.set(spelled(userId), since));
    }
    return byChat;
  }

  /** The chats someone is banned from; undefined for nearly everyone. */
  async bannedIn(person: string): Promise<Bans | undefined> {
    if (!person) return undefined;
    return (await this.known.get()).bans.get(spelled(person));
  }

  /** Whether anyone is banned from a chat. */
  async bansAnyone(chat: string): Promise<boolean> {
    const { bans } = await this.known.get();
    return [...bans.values()].some((theirs) => theirs.has(chat));
  }

  /**
   * The bans that reach beyond their own chat: those from a chat where the
   * person has been. Otherwise any stranger could ban them from one of their
   * own. A ban from before 1.17.0 counts as it is, since nothing was won by
   * making one up.
   */
  private async reaching(me: string, banned: Bans) {
    const visits = await this.visits.get();
    return [...banned]
      .filter(([chat, { old }]) => old || visits.get(chat)?.has(me))
      .map(([chat, { at }]) => ({ at, been: visits.get(chat) }));
  }

  /**
   * Whether no chat is left that has them: as a member, or where they had
   * been before the ban and could join again. Without the second, a ban by a
   * stranger would lock out someone who is a member nowhere just then.
   */
  private lockedOut(me: string, known: Known, banned: Bans): Promise<boolean> {
    let locked = known.locked.get(me);
    if (!locked) {
      locked = (async () => {
        const bans = await this.reaching(me, banned);
        if (bans.length === 0) return false;
        const visits = await this.visits.get();
        for (const chat of known.chats) {
          if (banned.has(chat)) continue;
          const since = visits.get(chat)?.get(me);
          if (since && bans.every(({ at }) => since < at)) return false;
          // One that can't be read has nobody.
          const members = await this.deps.people(chat).catch(() => []);
          if (members.some((member) => spelled(member) === me)) return false;
        }
        return true;
      })();
      known.locked.set(me, locked);
      locked.catch(() => known.locked.delete(me));
    }
    return locked;
  }

  /**
   * Whether a ban shuts someone out of a chat or a conversation, or, without
   * a place, out of Power Chat as a whole: what belongs to no chat. A chat
   * that doesn't ban them decides for itself. A place that is neither a chat
   * nor a conversation counts as none.
   */
  async shutOut(person: string, place?: string): Promise<boolean> {
    const banned = await this.bannedIn(person);
    if (!banned) return false;
    if (place === undefined) return this.shutOutWith(person, null);
    if (banned.has(place)) return true;
    if (await this.deps.isConversation(place)) {
      return this.shutOutWith(person, await this.deps.people(place));
    }
    // One made a moment ago isn't in the list that is kept.
    if ((await this.known.get()).chats.has(place)) return false;
    if ((await this.deps.chats()).includes(place)) return false;
    return this.shutOutWith(person, null);
  }

  /**
   * Whether a ban keeps someone from a conversation of these people, by the
   * rule at the top: one of the others is enough. With null it asks about
   * Power Chat as a whole.
   */
  async shutOutWith(
    person: string,
    people: readonly string[] | null,
  ): Promise<boolean> {
    const me = spelled(person);
    const known = await this.known.get();
    const banned = known.bans.get(me);
    if (!banned) return false;
    if (await this.lockedOut(me, known, banned)) return true;
    if (people === null) return false;
    const reaching = await this.reaching(me, banned);
    const others = people.map(spelled).filter((id) => id !== me);
    if (reaching.length === 0 || others.length === 0) return false;
    const elsewhere = [...(await this.visits.get())].flatMap(([chat, been]) => {
      const since = been.get(me);
      return since && known.chats.has(chat) && !banned.has(chat)
        ? [{ since, been }]
        : [];
    });
    return others.some((other) =>
      reaching.some(
        ({ at, been }) =>
          been?.has(other) &&
          !elsewhere.some(
            (chat) => chat.since < at && (chat.been.get(other) ?? at) < at,
          ),
      ),
    );
  }

  /** Those of a conversation's people whom a ban shuts out of it. */
  async shutOutAmong(people: readonly string[]): Promise<Set<string>> {
    const { bans } = await this.known.get();
    const out = new Set<string>();
    for (const id of people) {
      if (!bans.has(spelled(id))) continue;
      if (await this.shutOutWith(id, people)) out.add(id);
    }
    return out;
  }
}

/** What a banned caller is told, by every call alike. */
export const banned = () =>
  new GraphQLError("You're banned from this chat.", {
    extensions: { code: "BANNED" },
  });

/** The same for a request that isn't GraphQL: a file, a picture, a recording. */
export const bannedResponse = () =>
  Response.json(
    { error: "You're banned from this chat.", code: "BANNED" },
    { status: 403, headers: { "cache-control": "no-store" } },
  );

/**
 * The id a caller says they have. A call names its caller in one of these
 * arguments; `userId` comes last, since where both are given it is someone
 * else: whom to ban, block or remove.
 */
const WHO = ["actorId", "authorId", "ownerId", "viewerId", "userId"] as const;
export function claimedIn(args: unknown): string {
  const given = (args ?? {}) as Record<string, unknown>;
  for (const name of WHO) {
    const value = given[name];
    if (typeof value === "string" && value) return value;
  }
  return "";
}

/** The chat, conversation or drive a call is about, as far as its arguments say. */
const WHERE = ["serverId", "conversationId", "driveId"] as const;
export function placesIn(args: unknown): string[] {
  const given = (args ?? {}) as Record<string, unknown>;
  return WHERE.flatMap((name) => {
    const value = given[name];
    return typeof value === "string" && value ? [value] : [];
  });
}

// ── the door in front of every call ───────────────────────────────────────

/**
 * Calls that hold nothing of any chat or person but the caller, so that
 * someone banned from one chat finds a whole app when they join another.
 */
export const OPEN_CALLS: ReadonlySet<string> = new Set([
  "powerChatFeatures",
  "powerChatOwnProfile",
]);

/** What the API's class does for the door. */
export type Doorkeeper<TRequest> = {
  /** Throws {@link banned} for a caller whom a ban keeps from this call. */
  letIn(request: TRequest, args: unknown, call: string): Promise<void>;
  /** What a live line says last, so that the app asks and learns why. */
  lastWord(args: unknown): unknown;
};

type Call<TRequest> = {
  readonly args: unknown;
  readonly request: TRequest;
  readonly subgraph: Doorkeeper<TRequest>;
};
type Spec<TRequest> = {
  resolve?: (call: Call<TRequest>) => unknown;
  subscribe?: (call: Call<TRequest>) => unknown;
};
type Builders = Record<
  "query" | "mutation" | "subscription",
  (name: string, spec: never) => unknown
>;

/**
 * The schema builders, with the door in front of whatever they declare. A
 * query or mutation asks before it runs. A subscription asks before it opens
 * and again with each event: banned meanwhile, its line says one last word
 * and ends.
 */
export function behindTheDoor<TBuilders extends Builders>(
  schema: TBuilders,
): TBuilders {
  const asked =
    <TRequest>(name: string, run: (call: Call<TRequest>) => unknown) =>
    async (call: Call<TRequest>) => {
      if (!OPEN_CALLS.has(name)) {
        await call.subgraph.letIn(call.request, call.args, name);
      }
      return run(call);
    };
  const guard =
    (kind: "query" | "mutation") => (name: string, spec: Spec<unknown>) =>
      schema[kind](name, {
        ...spec,
        resolve: asked(name, (call) => spec.resolve?.(call)),
      } as never);
  return {
    ...schema,
    query: guard("query"),
    mutation: guard("mutation"),
    subscription: (name: string, spec: Spec<unknown>) =>
      schema.subscription(name, {
        ...spec,
        subscribe: asked(name, async (call) =>
          untilShutOut(
            (await spec.subscribe?.(call)) as AsyncIterable<unknown>,
            () => call.subgraph.letIn(call.request, call.args, name),
            () => ({ [name]: call.subgraph.lastWord(call.args) }),
          ),
        ),
      } as never),
  };
}

/** A live line that ends once its reader is no longer let in. */
export function untilShutOut<T>(
  events: AsyncIterable<T>,
  letIn: () => Promise<void>,
  lastWord: () => T,
): AsyncIterableIterator<T> {
  const inner = events[Symbol.asyncIterator]();
  let over = false;
  const done = { value: undefined, done: true } as const;
  const iterator: AsyncIterableIterator<T> = {
    async next() {
      if (over) return done;
      const result = await inner.next();
      if (result.done) return done;
      try {
        await letIn();
      } catch {
        // Whatever the reason, nothing more goes out on this line.
        over = true;
        await inner.return?.();
        return { value: lastWord(), done: false };
      }
      return result;
    },
    async return() {
      over = true;
      await inner.return?.();
      return done;
    },
    [Symbol.asyncIterator]() {
      return iterator;
    },
  };
  return iterator;
}

/** What a route's handler gets, as far as the door needs it. */
type RouteCall = { user?: { address?: string } };
type Routes = Record<
  "get" | "post",
  (path: string, options: never, handler: never) => unknown
>;

/**
 * A subgraph's HTTP routes, with the door in front of each. A route that
 * knows no caller, by design, says so with `auth: "public"`, and the test
 * lists it.
 */
export function routesBehindTheDoor<TRoutes extends Routes>(
  http: TRoutes,
  shutOut: (address: string | undefined, claimed: string) => Promise<boolean>,
): Pick<TRoutes, "get" | "post"> {
  const guard =
    (method: "get" | "post") =>
    (
      path: string,
      options: { auth?: string },
      handler: (request: Request, ctx: RouteCall) => unknown,
    ) =>
      http[method].call(
        http,
        path,
        options as never,
        (async (request: Request, ctx: RouteCall) => {
          if (options.auth !== "public") {
            const claimed =
              new URL(request.url).searchParams.get("viewer") ?? "";
            if (await shutOut(ctx.user?.address, claimed)) {
              return bannedResponse();
            }
          }
          return handler(request, ctx);
        }) as never,
      );
  return { get: guard("get"), post: guard("post") };
}
