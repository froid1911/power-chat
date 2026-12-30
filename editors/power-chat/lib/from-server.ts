/**
 * The drives of this app live on the Switchboard. Connect asks for what it
 * shows and keeps no copy of the documents in the browser.
 *
 * - The drive's sync brings only the drive itself (its name and its list of
 *   files), and only when it is asked to. On a first visit too: the drive that
 *   is opened shows before Connect has fetched all the others.
 * - While such a drive is open, Connect's hooks and actions read and write its
 *   documents on the server. Every other document stays where it was: a drive
 *   that still syncs, or a private one that exists only in this browser
 *   (Billing). When another drive opens, Connect has its own client back.
 * - One small live connection says what changed. After sleep, a lost network
 *   or a restart of the server, what is on the screen is compared with it.
 *
 * This file is the same in every app of workOS. The page runs one of them.
 */
import {
  ambientRenownTokenProvider,
  DocumentCache,
  DriveCollectionId,
  extractDriveSlugFromPath,
  fetchDriveInfo,
  findDriveBySlug,
  getCurrentPathname,
  getPHStore,
  GraphQLReactorClient,
  invalidateDriveNodes,
  makeAuthConnectionParams,
  setDocumentCache,
  setDrives,
  setFullReactorClient,
  setReactorClient,
  subscribeToPHValue,
  subscriptionsUrlFromGraphqlUrl,
} from "@powerhousedao/reactor-browser";

type Fn = (...args: unknown[]) => unknown;
type Part = Record<string, unknown>;
type Revisions = Record<string, number>;
interface Header {
  id: string;
  slug?: string;
  documentType?: string;
  revision?: Revisions;
  meta?: { preferredEditor?: string };
}
interface Doc {
  header: Header;
  state?: { global?: { nodes?: { id: string }[] } };
}
interface Change {
  type: string;
  documents: Doc[];
  context?: { parentId?: string; childId?: string };
}
interface Remote {
  meta: {
    name: string;
    collectionId: { driveId: string };
    channelConfig: { parameters: { url?: unknown } };
    filter: { documentId: string[]; scope: string[]; branch: string };
    options: Record<string, unknown>;
  };
  channel: {
    inbox?: { items: unknown[] };
    outbox: { items: unknown[]; onAdded?: (heard: () => void) => unknown };
    poller?: { isPaused?: () => boolean; pause?: () => void };
  };
}
interface Sync {
  list(): Remote[];
  add(name: string, collection: unknown, ...rest: unknown[]): Promise<unknown>;
  remove(name: string): Promise<void>;
  triggerPull(name: string): void;
}
interface Module {
  client: Part;
  reactorModule?: {
    syncModule?: { syncManager?: Sync };
    documentModelRegistry?: { getAllModules(): unknown[] };
  };
}

const store = () =>
  getPHStore() as unknown as
    | {
        reactorClientModule?: Module;
        reactorClient?: unknown;
        fullReactorClient?: unknown;
        documentCache?: unknown;
        selectedDriveId?: string;
        drives?: Doc[];
        renown?: { signer?: unknown };
      }
    | undefined;
const sync = () =>
  store()?.reactorClientModule?.reactorModule?.syncModule?.syncManager;
const remoteOf = (driveId: string) =>
  sync()
    ?.list()
    .find(({ meta }) => meta.collectionId.driveId === driveId);
/** Whether the sync of this drive brings nothing but the drive itself. */
const isNarrow = ({ meta }: Remote) =>
  meta.filter.documentId.length === 1 &&
  meta.filter.documentId[0] === meta.collectionId.driveId;
/** `<server>/graphql` of the drive, from the address of its sync. */
const graphqlOf = ({ meta }: Remote) =>
  typeof meta.channelConfig.parameters.url === "string"
    ? meta.channelConfig.parameters.url.replace(/\/r\/?$/, "")
    : undefined;

/** Whether `here` has all that `there` has. */
const isUpToDate = (here: Revisions = {}, there: Revisions = {}) =>
  Object.entries(there).every(([scope, n]) => (here[scope] ?? 0) >= n);

const isMissing = (error: unknown) => /not found|purged/i.test(String(error));

const PULL_AGAIN_MS = 400;
/** How often a page that has just loaded looks for drives that are coming. */
const MEET_MS = 250;
const MEET_FOR_MS = 120_000;
const QUIET_MS = 20_000;
const LOOK_AGAIN_MS = 2_000;
const COMPARE_MS = 60_000;
const MOST_AT_ONCE = 50;
/** So many documents of closed drives are remembered. */
const MOST_LEFT = 100;

/** One Switchboard, asked as the person who is signed in. */
class Server {
  readonly light: GraphQLReactorClient;
  private whole: Promise<Part> | undefined;

  constructor(
    readonly url: string,
    private readonly onChange: (change: Change) => void,
    private readonly settle: () => void,
  ) {
    this.light = new GraphQLReactorClient({
      url,
      realtime: false,
      documentModels: () =>
        (store()?.reactorClientModule?.reactorModule?.documentModelRegistry?.getAllModules() ??
          []) as never,
    });
    // Without its own live connection it tells only what it wrote itself.
    this.light.subscribe({}, onChange as never);
  }

  /** Calls `path.name` of the light client, or of the whole one if it lacks it. */
  call(path: string[], name: string, args: unknown[]): unknown {
    const light = at(this.light as unknown as Part, path);
    if (typeof light?.[name] === "function")
      return (light[name] as Fn)(...args);
    return this.all().then((client) => {
      const part = at(client, path)!;
      return (part[name] as Fn)(...args);
    });
  }

  /** Connect's own whole client for a server: files of a drive, copies, upgrades. */
  private all(): Promise<Part> {
    this.whole ??= import("@powerhousedao/connect-core/runtime")
      .then(({ selectAppReactorClient }) =>
        selectAppReactorClient({
          mode: "remote",
          module: undefined,
          remoteDriveUrl: undefined,
          remoteBackends: [
            {
              name: "workos",
              url: `${this.url.replace(/\/graphql$/, "")}/d/workos`,
              realtime: false,
            },
          ],
          signer: store()?.renown?.signer,
          documentModelModules: () =>
            store()?.reactorClientModule?.reactorModule?.documentModelRegistry?.getAllModules() ??
            [],
        } as never),
      )
      .then((client) => {
        // It puts itself into Connect's slot. That is ours to decide.
        setFullReactorClient(undefined);
        this.settle();
        const whole = client as unknown as Part & { subscribe: Fn };
        whole.subscribe({}, this.onChange);
        return whole;
      })
      .catch((error: unknown) => {
        this.whole = undefined;
        throw error;
      });
    return this.whole;
  }

  async ask<T>(query: string, variables: Part): Promise<T> {
    const token = await ambientRenownTokenProvider();
    const answer = await fetch(this.url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ query, variables }),
    });
    return ((await answer.json()) as { data?: T }).data ?? ({} as T);
  }

  /**
   * Which of these documents the server has a newer version of, and `orGone`
   * those that it doesn't give to this person any more.
   */
  async changed(held: Doc[], orGone = false): Promise<string[]> {
    const ids: string[] = [];
    for (let from = 0; from < held.length; from += MOST_AT_ONCE) {
      const some = held.slice(from, from + MOST_AT_ONCE);
      const answers = await this.ask<
        Record<
          string,
          { document?: { revisionsList?: ScopeRevision[] } } | null
        >
      >(
        `query WhatIsNewer(${some.map((_, i) => `$i${i}: String!`).join(", ")}) { ${some
          .map(
            (_, i) =>
              `d${i}: document(idOrSlug: $i${i}) { document { revisionsList { scope revision } } }`,
          )
          .join(" ")} }`,
        Object.fromEntries(some.map(({ header }, i) => [`i${i}`, header.id])),
      );
      some.forEach(({ header }, i) => {
        const there = answers[`d${i}`]?.document;
        if (
          there
            ? !isUpToDate(header.revision, byScope(there.revisionsList))
            : orGone
        )
          ids.push(header.id);
      });
    }
    return ids;
  }
}

type ScopeRevision = { scope: string; revision: number };
const byScope = (list: ScopeRevision[] = []): Revisions =>
  Object.fromEntries(list.map((r) => [r.scope, r.revision]));
const at = (client: Part, path: string[]) =>
  path.reduce<Part | undefined>((part, key) => part?.[key] as Part, client);

/** The document or drive a call is about; undefined if it names none. */
function targetOf(name: string, args: unknown[]): string | undefined {
  const [first, second] = args as [unknown, unknown];
  const id =
    name === "create"
      ? second
      : name === "find"
        ? ((first as Part | undefined)?.parentId ??
          (first as { ids?: string[] } | undefined)?.ids?.[0])
        : name === "executeBatch"
          ? (first as { jobs?: { documentId: string }[] }).jobs?.[0]?.documentId
          : first;
  return typeof id === "string" ? id : undefined;
}

type Search = { type?: string; parentId?: string; ids?: string[] };

class Page {
  readonly apps = new Set<string>();
  private readonly servers = new Map<string, Server>();
  private readonly listeners = new Set<{
    search: Search;
    on: (change: Change) => void;
  }>();
  /** The newest version of a drive that the server gave. */
  private readonly newest = new Map<string, Doc>();
  /** Documents made just now: the drive doesn't list them yet. */
  private readonly made = new Map<string, string>();
  /** Drives that Connect goes on syncing whole, as they could not be moved. */
  private readonly kept = new Set<string>();
  private readonly finishing = new WeakSet<Remote>();
  readonly narrowing = new Set<string>();
  private readonly pulled = new Set<string>();
  /** The drives that Connect fetches, and whether they are ours. */
  private readonly met = new Map<string, boolean>();
  /** For whom they were asked about. */
  private who: string | undefined;
  /** Shown from the server until Connect lists its own. */
  private readonly ahead = new Map<string, Doc>();
  private readonly put = new WeakSet<Doc>();
  /** What was shown of our drives as they closed. */
  private readonly left = new Map<string, Doc>();
  /** Of the drive that just opened: shown until the server has answered. */
  private known = new Map<string, Doc>();
  private askedAgain = 0;
  private readonly pulling = new Map<string, boolean>();
  private mine: { client: Part; cache: DocumentCache } | undefined;
  /** All that was ever put into Connect's slots here. */
  private readonly ours = new WeakSet<object>();
  /** What another app had in the slots, to be given back. */
  private found: { client?: unknown; cache?: unknown } = {};
  private connectCache: unknown;
  private settling = false;
  /** The drive that was open before, and its app. */
  private last: { driveId?: string; app?: string } = {};
  private index: { of?: Doc[]; at: Map<string, string> } = { at: new Map() };
  private hush: (() => void) | undefined;

  start() {
    for (const key of [
      "drives",
      "selectedDriveId",
      "reactorClientModule",
      "reactorClient",
      "documentCache",
    ] as const)
      subscribeToPHValue(key, () => this.settle());
    const look = () => this.listen();
    document.addEventListener("visibilitychange", look);
    window.addEventListener("online", () => void this.compare());
    this.settle();
    const begin = Date.now();
    let busy = begin;
    const timer = setInterval(() => {
      if (this.isComing()) {
        busy = Date.now();
        this.settle();
      }
      if (Date.now() - busy > QUIET_MS || Date.now() - begin > MEET_FOR_MS)
        clearInterval(timer);
    }, MEET_MS);
  }

  /** Whether Connect lists this drive itself. */
  private isListed(driveId: string): boolean {
    const drive = store()?.drives?.find((d) => d.header.id === driveId);
    return !!drive && !this.put.has(drive);
  }

  /** Whether Connect still fetches a drive, or somebody else signed in. */
  private isComing(): boolean {
    if (!store()?.drives) return false;
    if (this.who !== whoIsHere()) return true;
    return !!sync()
      ?.list()
      .some(({ meta }) => !this.isListed(meta.collectionId.driveId));
  }

  /**
   * On a first visit Connect fetches every drive with all its documents, one
   * after another, and shows an app when its drive is there: the last one had to
   * wait for half a minute. So a drive of ours brings only itself from the
   * start, and the one that is opened is listed as the server has it.
   */
  private meet() {
    const who = whoIsHere();
    if (this.who !== who) {
      // What the one before could read isn't for this person.
      this.who = who;
      this.met.clear();
      this.ahead.clear();
      this.left.clear();
      this.known = new Map();
      const drives = store()?.drives;
      if (drives?.some((d) => this.put.has(d)))
        setDrives(drives.filter((d) => !this.put.has(d)) as never);
    }
    if (!store()?.drives) return;
    const again = Date.now() - this.askedAgain > QUIET_MS / 2;
    for (const remote of sync()!.list()) {
      const { driveId } = remote.meta.collectionId;
      if (this.isListed(driveId)) this.ahead.delete(driveId);
      else if (!this.met.has(driveId)) void this.ask(remote);
      else if (this.met.get(driveId)) {
        this.narrow(driveId);
        // The one time it was asked may have failed.
        if (again && isNarrow(remote) && !remote.channel.inbox?.items.length) {
          sync()!.triggerPull(remote.meta.name);
          this.askedAgain = Date.now();
        }
      }
    }
    for (const driveId of this.ahead.keys())
      if (!remoteOf(driveId) && !this.narrowing.has(driveId))
        this.ahead.delete(driveId); // Taken out of Connect meanwhile.
    const drives = store()?.drives ?? [];
    const missing = [...this.ahead].filter(
      ([id]) => this.isServed(id) && !drives.some((d) => d.header.id === id),
    );
    // Connect lists what it holds itself whenever another drive arrives.
    if (missing.length > 0)
      setDrives([...drives, ...missing.map(([, drive]) => drive)] as never);
  }

  /** Asks the server which app a drive opens with, long before it is here. */
  private async ask(remote: Remote): Promise<void> {
    const { driveId } = remote.meta.collectionId;
    const url = graphqlOf(remote);
    const { who } = this;
    this.met.set(driveId, false);
    if (url === undefined) return;
    try {
      const info = await fetchDriveInfo(
        `${url.replace(/\/graphql$/, "")}/d/${driveId}`,
      );
      const { preferredEditor } = (info.meta ?? {}) as {
        preferredEditor?: string;
      };
      if (this.who !== who || !this.apps.has(preferredEditor ?? "")) return;
      this.met.set(driveId, true);
      this.settle();
      const { slug, name } = info;
      const asked = extractDriveSlugFromPath(getCurrentPathname());
      const known = {
        header: { id: driveId, slug, name },
        state: { global: { name } },
      };
      if (!findDriveBySlug([known] as never, asked)) return;
      const drive = (await this.serverAt(url).light.get(
        driveId,
      )) as unknown as Doc;
      if (this.who !== who || this.isListed(driveId)) return;
      this.put.add(drive);
      this.ahead.set(driveId, drive);
      if (!this.newest.has(driveId)) this.newest.set(driveId, drive);
      this.settle();
    } catch {
      // Then it comes as Connect brings it; the next look asks again.
      setTimeout(() => {
        if (this.who === who && !this.met.get(driveId))
          this.met.delete(driveId);
      }, LOOK_AGAIN_MS);
    }
  }

  /** Puts everything where it belongs now. Called again, it changes nothing. */
  readonly settle = () => {
    const ph = store();
    const own = ph?.reactorClientModule?.client;
    // What is put in place here comes back as a change.
    if (this.settling || !ph || !own || !sync()) return;
    this.settling = true;
    try {
      this.meet();
      for (const { header } of ph.drives ?? [])
        if (this.apps.has(header.meta?.preferredEditor ?? ""))
          this.narrow(header.id);
      this.keepNewest();
      const open = ph.selectedDriveId;
      if (open !== undefined && this.isServed(open)) {
        const opens = !this.mine || open !== this.last.driveId;
        if (opens) this.remember(open);
        this.install(own);
        if (opens) {
          void this.pull(open);
          void this.check(open);
        }
      } else this.leave(own);
      if (open !== this.last.driveId) {
        const drive = ph.drives?.find((d) => d.header.id === open);
        this.last = { driveId: open, app: drive?.header.meta?.preferredEditor };
      }
      this.listen();
    } finally {
      this.settling = false;
    }
  };

  isServed(driveId: string): boolean {
    const remote = remoteOf(driveId);
    return remote !== undefined && isNarrow(remote);
  }

  /** From now on the sync of this drive brings only the drive itself. */
  private narrow(driveId: string) {
    const remote = remoteOf(driveId);
    if (!remote || this.narrowing.has(driveId) || this.kept.has(driveId))
      return;
    if (isNarrow(remote)) {
      // Connect forgets with each load of the page that it isn't to ask.
      const { poller } = remote.channel;
      if (poller?.isPaused?.() === false) poller.pause?.();
      // Once per page: its name and files may have changed since.
      if (!this.pulled.has(driveId)) sync()!.triggerPull(remote.meta.name);
      this.pulled.add(driveId);
      this.finish(remote);
      return;
    }
    this.narrowing.add(driveId);
    // What a person changed here must reach the server first.
    if (remote.channel.outbox.items.length > 0) {
      setTimeout(() => {
        this.narrowing.delete(driveId);
        this.settle();
      }, LOOK_AGAIN_MS);
      return;
    }
    const { name, channelConfig, filter, options } = remote.meta;
    const branch = filter.branch || "main";
    const add = (documentId: string[], more: object) =>
      sync()!.add(
        name,
        DriveCollectionId.forDrive(driveId, branch),
        channelConfig,
        { ...filter, branch, documentId },
        { ...options, ...more },
      );
    const move = async () => {
      await sync()!.remove(name);
      for (let wait = SOONEST_MS; ; wait = Math.min(wait * 2, LATEST_MS))
        try {
          return await add([driveId], { pollBehavior: "manual" });
        } catch (error) {
          try {
            await add(filter.documentId, {});
            this.kept.add(driveId);
            return console.warn("This drive goes on syncing:", driveId, error);
          } catch {
            // No connection: without another try Connect would have lost it.
            await new Promise((again) => setTimeout(again, wait));
          }
        }
    };
    void move()
      .catch((error: unknown) => {
        this.kept.add(driveId);
        console.warn("This drive goes on syncing:", driveId, error);
      })
      .finally(() => {
        this.narrowing.delete(driveId);
        this.settle();
      });
  }

  /**
   * What Connect itself changes on the drive (its name, its picture) is sent at
   * once, but only the next asking tells that it arrived: ask until it did.
   */
  private finish(remote: Remote) {
    if (this.finishing.has(remote)) return;
    this.finishing.add(remote);
    const { outbox } = remote.channel;
    let wait = LOOK_AGAIN_MS;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = () => {
      timer = undefined;
      if (outbox.items.length === 0 || !sync()?.list().includes(remote)) return;
      sync()!.triggerPull(remote.meta.name);
      wait = Math.min(wait * 2, LATEST_MS);
      timer = setTimeout(look, wait);
    };
    const start = () => {
      wait = LOOK_AGAIN_MS;
      timer ??= setTimeout(look, wait);
    };
    outbox.onAdded?.(start);
    if (outbox.items.length > 0) start();
  }

  private install(own: Part) {
    const ph = store()!;
    if (!this.mine) {
      const client = this.route(own, []);
      const cache = new DocumentCache(client as never);
      this.mine = { client, cache };
      this.ours.add(client).add(cache);
      this.found = {};
    }
    const { client, cache } = this.mine;
    // The Knowledge Vault puts in a client of its own for the whole page, and
    // relies on finding it again. It takes it out itself when it closes.
    const closes = this.last.app === "knowledge-vault";
    if (ph.reactorClient !== client) {
      const other = ph.reactorClient !== own && !this.isOurs(ph.reactorClient);
      if (ph.reactorClient === own) this.connectCache ??= ph.documentCache;
      else if (other && !closes)
        this.found = {
          client: ph.reactorClient,
          cache: this.isOurs(ph.documentCache) ? undefined : ph.documentCache,
        };
      setReactorClient(client as never);
    }
    if (ph.documentCache !== cache) {
      if (this.found.client && !this.isOurs(ph.documentCache) && !closes)
        this.found.cache = ph.documentCache;
      setDocumentCache(cache);
    }
    if (ph.fullReactorClient !== client) setFullReactorClient(client as never);
  }

  /**
   * An app that opens shows at once what it showed last, and the drive as it is
   * listed. Without that, each change of app would wait for the server.
   */
  private remember(driveId: string) {
    this.serverOf(driveId); // Brings the index up to date.
    const listed = store()?.drives?.find((d) => d.header.id === driveId);
    this.known = new Map(
      [...this.left.values(), ...(listed ? [listed] : [])]
        .filter(({ header }) => this.index.at.get(header.id) === driveId)
        .map((doc) => [doc.header.id, doc]),
    );
  }

  /** Loads anew what changed since then; from now on the server is asked. */
  private async check(driveId: string): Promise<void> {
    const { known } = this;
    const others = [...known.values()].filter((d) => d.header.id !== driveId);
    const server = this.openServer();
    if (!server || others.length === 0) return;
    const changed = await server
      .changed(others, true)
      .catch((): string[] => []); // The next look tries again.
    for (const { header } of others) known.delete(header.id);
    for (const id of changed) this.renew(id);
  }

  /** Loads a document anew, where it is in use. */
  private renew(id: string) {
    this.left.delete(id);
    const cache = this.mine?.cache as
      | { documents?: Map<string, unknown>; get: DocumentCache["get"] }
      | undefined;
    if (cache?.documents?.has(id)) cache.get(id, true).catch(() => undefined);
  }

  /** Gives back what was found, wherever something of ours still is. */
  private leave(own: Part) {
    const ph = store()!;
    const { found, mine } = this;
    for (const doc of this.held()) {
      this.left.delete(doc.header.id);
      this.left.set(doc.header.id, doc);
    }
    for (const id of this.left.keys())
      if (this.left.size > MOST_LEFT) this.left.delete(id);
    this.known = new Map();
    this.found = {};
    this.mine = undefined;
    if (this.isOurs(ph.fullReactorClient)) setFullReactorClient(undefined);
    if (this.isOurs(ph.reactorClient))
      setReactorClient((found.client ?? own) as never);
    if (this.isOurs(ph.documentCache))
      setDocumentCache(
        (found.cache ??
          (this.connectCache ??= new DocumentCache(own as never))) as never,
      );
    mine?.cache.dispose();
  }

  private isOurs(value: unknown): boolean {
    return typeof value === "object" && value !== null && this.ours.has(value);
  }

  /** Where a document lives: its server, or undefined for this browser. */
  private serverOf(id: string): Server | undefined {
    const drives = store()?.drives;
    if (this.index.of !== drives) {
      const all = new Map<string, string>();
      for (const { header, state } of drives ?? []) {
        all.set(header.id, header.id);
        if (header.slug) all.set(header.slug, header.id);
        for (const node of state?.global?.nodes ?? [])
          all.set(node.id, header.id);
      }
      this.index = { of: drives, at: all };
    }
    const driveId = this.index.at.get(id) ?? this.made.get(id);
    return driveId === undefined ? undefined : this.serverOfDrive(driveId);
  }

  private serverOfDrive(driveId: string): Server | undefined {
    const remote = remoteOf(driveId);
    const url = remote && isNarrow(remote) ? graphqlOf(remote) : undefined;
    return url === undefined ? undefined : this.serverAt(url);
  }

  private serverAt(url: string): Server {
    let server = this.servers.get(url);
    if (!server) {
      server = new Server(url, this.tell, this.settle);
      this.servers.set(url, server);
    }
    return server;
  }

  private openServer(): Server | undefined {
    const open = store()?.selectedDriveId;
    return open === undefined ? undefined : this.serverOfDrive(open);
  }

  /** Connect's client, with the documents of our drives read and written there. */
  private route(own: Part, path: string[]): Part {
    const parts = new Map<string, Part>();
    return new Proxy(own, {
      get: (target, key) => {
        const mine = Reflect.get(target, key) as unknown;
        if (typeof key !== "string") return mine;
        if (key === "read" || key === "write" || key === "drives") {
          if (!mine) return mine;
          if (!parts.has(key))
            parts.set(key, this.route(mine as Part, [...path, key]));
          return parts.get(key);
        }
        if (typeof mine !== "function") return mine;
        return (...args: unknown[]) =>
          this.call(path, key, args, (these = args) =>
            (mine as Fn).apply(target, these),
          );
      },
    });
  }

  private call(
    path: string[],
    name: string,
    args: unknown[],
    own: (args?: unknown[]) => unknown,
  ): unknown {
    if (name === "subscribe") return this.subscribe(args, own);
    if (name === "getMany") return this.getMany(path, args, own);
    const id = targetOf(name, args);
    const server = id === undefined ? undefined : this.serverOf(id);
    if (!server) {
      const open = name === "get" ? this.openServer() : undefined;
      if (!open) return own();
      // Made a moment ago by somebody else: the drive here doesn't list it yet.
      return (own() as Promise<unknown>).catch((error: unknown) => {
        if (isMissing(error)) return open.call(path, name, args);
        throw error;
      });
    }
    const known = name === "get" && this.known.get(id!);
    if (known) return Promise.resolve(known);
    const result = server.call(path, name, args);
    if (name === "get")
      return (result as Promise<unknown>).catch((error: unknown) => {
        // It never reached the server. Better old than gone.
        if (isMissing(error))
          return (own() as Promise<unknown>).catch(() => {
            throw error;
          });
        throw error;
      });
    const drive = this.index.at.get(id!) === id ? id : undefined;
    if (drive !== undefined && !path.includes("read"))
      this.afterWrite(drive, name, args, result);
    return result;
  }

  /** A file was added, moved or removed: the drive shows it at once. */
  private afterWrite(
    driveId: string,
    name: string,
    args: unknown[],
    result: unknown,
  ) {
    const made = (args[name === "create" ? 0 : 1] as Partial<Doc> | undefined)
      ?.header?.id;
    if (made) this.made.set(made, driveId);
    void Promise.resolve(result)
      .then(
        (handle) => (handle as { readable?: unknown } | undefined)?.readable,
      )
      .then(() => this.pull(driveId))
      .catch(() => undefined); // Who wrote hears of it.
  }

  private async getMany(
    path: string[],
    args: unknown[],
    own: (args: unknown[]) => unknown,
  ): Promise<unknown[]> {
    const [ids, ...rest] = args as [string[], ...unknown[]];
    const groups = new Map<Server | undefined, string[]>();
    const found = new Map<string, unknown>();
    for (const id of ids) {
      const known = this.known.get(id);
      if (known) found.set(id, known);
      else {
        const server = this.serverOf(id);
        groups.set(server, [...(groups.get(server) ?? []), id]);
      }
    }
    await Promise.all(
      [...groups].map(async ([server, some]) => {
        const documents = (await (server
          ? server.call(path, "getMany", [some, ...rest])
          : own([some, ...rest]))) as unknown[];
        some.forEach((id, i) => found.set(id, documents[i]));
      }),
    );
    return ids.map((id) => found.get(id));
  }

  private subscribe(args: unknown[], own: () => unknown): () => void {
    const [search, on] = args as [Search | undefined, (c: Change) => void];
    const one = { search: search ?? {}, on };
    this.listeners.add(one);
    const stop = own() as (() => void) | undefined;
    return () => {
      this.listeners.delete(one);
      stop?.();
    };
  }

  /** Passes on what changed on a server. */
  private readonly tell = (change: Change) => {
    for (const { header } of change.documents)
      if (this.index.at.get(header.id) === header.id) void this.pull(header.id);
    for (const { search, on } of [...this.listeners]) {
      const { type, parentId, ids } = search;
      const fits =
        (!type ||
          change.documents.some((d) => d.header.documentType === type)) &&
        (!ids || change.documents.some((d) => ids.includes(d.header.id))) &&
        (!parentId ||
          change.context?.parentId === parentId ||
          change.documents.some(
            (d) => this.index.at.get(d.header.id) === parentId,
          ));
      if (!fits) continue;
      try {
        on(change);
      } catch (error) {
        console.error(error);
      }
    }
  };

  /** Loads the open drive anew: its name and its list of files. */
  private async pull(driveId: string): Promise<void> {
    if (driveId !== store()?.selectedDriveId) return;
    // One at a time, and once more if something changed meanwhile.
    if (this.pulling.has(driveId)) {
      this.pulling.set(driveId, true);
      return;
    }
    this.pulling.set(driveId, false);
    const { known } = this;
    const listed = known.get(driveId);
    try {
      const fresh = await this.serverOfDrive(driveId)?.light.get(driveId);
      known.delete(driveId);
      if (fresh) {
        this.newest.set(driveId, fresh as unknown as Doc);
        this.keepNewest();
        invalidateDriveNodes(driveId);
        if (
          listed &&
          !isUpToDate(listed.header.revision, fresh.header.revision)
        )
          this.renew(driveId);
      }
    } catch {
      known.delete(driveId);
      // The next change or the next look tries again.
    }
    const again = this.pulling.get(driveId);
    this.pulling.delete(driveId);
    if (again) setTimeout(() => void this.pull(driveId), PULL_AGAIN_MS);
  }

  /** The drive's own sync may be behind what the server just said. */
  private keepNewest() {
    const drives = store()?.drives;
    if (!drives || this.newest.size === 0) return;
    let behind = false;
    const next = drives.map((drive) => {
      const { id, meta, revision } = drive.header;
      const fresh = this.newest.get(id);
      if (!fresh || !this.isServed(id)) return drive;
      if (isUpToDate(revision, fresh.header.revision)) return drive;
      behind = true;
      const newer = {
        ...fresh,
        header: { ...fresh.header, meta: { ...fresh.header.meta, ...meta } },
      };
      if (this.put.has(drive)) {
        this.put.add(newer);
        this.ahead.set(id, newer);
      }
      return newer;
    });
    if (behind) setDrives(next as never);
  }

  /** The live connection: only while one of our drives is open and seen. */
  private listen() {
    const server =
      this.mine && !document.hidden ? this.openServer() : undefined;
    if (!server) {
      this.hush?.();
      this.hush = undefined;
      return;
    }
    if (this.hush) return;
    const stop = hear(
      server.url,
      (change) => {
        if (!this.has(change)) this.tell(change);
      },
      () => void this.compare(),
    );
    const timer = setInterval(() => void this.compare(), COMPARE_MS);
    this.hush = () => {
      stop();
      clearInterval(timer);
    };
  }

  private held(): Doc[] {
    const documents = (
      this.mine?.cache as unknown as {
        documents?: Map<string, { value?: Doc }>;
      }
    )?.documents;
    return [...(documents?.values() ?? [])].flatMap(({ value }) =>
      value?.header?.id ? [value] : [],
    );
  }

  /** What this page wrote itself comes back over the live connection too. */
  private has({ type, documents }: Change): boolean {
    if (type.toLowerCase() !== "updated") return false;
    const known = [...this.held(), ...(store()?.drives ?? [])];
    return documents.every(({ header }) => {
      const here = known.find((d) => d.header.id === header.id);
      return !!here && isUpToDate(here.header.revision, header.revision);
    });
  }

  /** Loads anew what changed on the server while nobody told us. */
  private async compare(): Promise<void> {
    const server = this.openServer();
    const open = store()?.selectedDriveId;
    if (!this.mine || !server || document.hidden) return;
    const drive = store()?.drives?.find((d) => d.header.id === open);
    const held = this.held().filter(
      (d) => this.serverOf(d.header.id) === server,
    );
    const changed = await server
      .changed([...(drive ? [drive] : []), ...held])
      .catch((): string[] => []); // The next look tries again.
    if (open !== undefined && changed.includes(open)) void this.pull(open);
    await Promise.allSettled(
      changed.map((id) => id !== open && this.mine?.cache.get(id, true)),
    );
  }
}

const WHAT_CHANGED = `subscription WhatChanged { documentChanges {
  type documents { id documentType revisionsList { scope revision } } context { parentId childId }
} }`;
const SOONEST_MS = 1_000;
const LATEST_MS = 30_000;

/** One live connection to a server, for everybody on the page who hears it. */
interface Line {
  heard: Set<{ onChange: (change: Change) => void; onUp: () => void }>;
  up: boolean;
  stop: () => void;
}

const LINES = Symbol.for("workos.from-server.lines.1");

/**
 * Hears which documents changed, by id only, for as long as it isn't stopped:
 * Connect's own live connection sends whole documents and gives up after half
 * a minute without the server. `onUp` runs each time it is connected. All who
 * hear the same server share one connection.
 */
export function hear(
  url: string,
  onChange: (change: Change) => void,
  onUp: () => void,
): () => void {
  const all = globalThis as { [LINES]?: Map<string, Line> };
  const lines = (all[LINES] ??= new Map());
  let line = lines.get(url);
  if (!line) lines.set(url, (line = lineTo(url)));
  const { heard, stop } = line;
  const one = { onChange, onUp };
  heard.add(one);
  if (line.up) queueMicrotask(() => heard.has(one) && onUp());
  return () => {
    if (!heard.delete(one) || heard.size > 0) return;
    lines.delete(url);
    stop();
  };
}

const whoIsHere = () => {
  const renown = store()?.renown as { user?: { address?: string } } | undefined;
  return renown?.user?.address;
};

function lineTo(url: string): Line {
  let socket: WebSocket | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  let wait = SOONEST_MS;
  let who: string | undefined;
  const connect = async () => {
    who = whoIsHere();
    const payload = await makeAuthConnectionParams(
      ambientRenownTokenProvider,
    )().catch(() => ({}));
    if (stopped) return;
    const to = subscriptionsUrlFromGraphqlUrl(url);
    if (!to) return;
    const mine = new WebSocket(to, "graphql-transport-ws");
    socket = mine;
    const say = (message: object) => mine.send(JSON.stringify(message));
    mine.onopen = () => say({ type: "connection_init", payload });
    mine.onmessage = ({ data }) => {
      const { type, payload: said } = JSON.parse(String(data)) as {
        type: string;
        payload?: { data?: { documentChanges?: RawChange } };
      };
      if (type === "ping") say({ type: "pong" });
      else if (type === "connection_ack") {
        wait = SOONEST_MS;
        line.up = true;
        say({ id: "1", type: "subscribe", payload: { query: WHAT_CHANGED } });
        for (const { onUp } of [...line.heard]) onUp();
      } else if (type === "next" && said?.data?.documentChanges) {
        const change = changeOf(said.data.documentChanges);
        for (const { onChange } of [...line.heard]) onChange(change);
      }
    };
    mine.onclose = () => {
      if (stopped || socket !== mine) return;
      line.up = false;
      timer = setTimeout(() => void connect(), wait);
      wait = Math.min(wait * 2, LATEST_MS);
    };
  };
  /** The server tells each person only what they may see: for somebody else it starts anew. */
  const look = setInterval(() => {
    if (!socket || who === whoIsHere()) return;
    clearTimeout(timer);
    const old = socket;
    socket = undefined;
    line.up = false;
    old.close();
    void connect();
  }, SOONEST_MS);
  const line: Line = {
    heard: new Set(),
    up: false,
    stop: () => {
      stopped = true;
      clearInterval(look);
      clearTimeout(timer);
      socket?.close();
    },
  };
  void connect();
  return line;
}

interface RawChange {
  type: string;
  documents: {
    id: string;
    documentType?: string;
    revisionsList?: ScopeRevision[];
  }[];
  context?: { parentId?: string | null; childId?: string | null } | null;
}

const changeOf = ({ type, documents, context }: RawChange): Change => ({
  type: type.toLowerCase(),
  documents: documents.map(({ id, documentType, revisionsList }) => ({
    header: { id, documentType, revision: byScope(revisionsList) },
  })),
  context: {
    parentId: context?.parentId ?? undefined,
    childId: context?.childId ?? undefined,
  },
});

const PAGE = Symbol.for("workos.from-server.1");

/**
 * Whether Connect's sync of this drive is just being replaced: for that moment
 * Connect names no server for it, though it has one.
 */
export const isMoving = (driveId: string): boolean =>
  (globalThis as { [PAGE]?: Page })[PAGE]?.narrowing.has(driveId) ?? false;

/**
 * Serves every drive that opens with one of these apps from its Switchboard.
 * Call it once when the package loads; it does nothing outside a Connect that
 * has a reactor of its own.
 */
export function serveFromServer(...apps: string[]): void {
  if (typeof document === "undefined") return;
  const all = globalThis as { [PAGE]?: Page };
  const page = (all[PAGE] ??= new Page());
  const isNew = page.apps.size === 0;
  for (const app of apps) page.apps.add(app);
  if (isNew) page.start();
  else page.settle();
}
