/**
 * What the links in messages lead to: the page's name, a few words of it and
 * a picture. Switchboard fetches them, once for everyone, so that a site
 * learns nothing about who reads a message that links to it.
 */
import { createHash } from "node:crypto";
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { CallBudget } from "./attachments.js";
import {
  decodeEntities,
  pageText,
  pictureIn,
  type PictureFacts,
  readPage,
  tidy,
  webUrl,
} from "./page.js";
import { fetchPublic } from "./public-fetch.js";
import { Pace } from "./voice.js";

export const PLAYER_KINDS = ["X", "YOUTUBE", "VIMEO", "LOOM", "FILE"] as const;
export type Player = {
  /** Whose player; FILE is a video by itself, with its address for an id. */
  kind: (typeof PLAYER_KINDS)[number];
  id: string;
  /** The second to start at. */
  start: number | null;
  /** Filmed upright. */
  tall: boolean;
};
export type Preview = {
  site: string | null;
  author: string | null;
  title: string | null;
  text: string | null;
  /** When it was published, where that is known. */
  at: string | null;
  picture: {
    url: string;
    width: number;
    height: number;
    /** Shown under the text, not as a small one beside it. */
    large: boolean;
  } | null;
  /** What plays it in the chat. */
  player: Player | null;
};

/** Whether links are looked up at all: `POWER_CHAT_LINK_PREVIEWS=off` says no. */
export function looksUpLinks(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return !/^(?:off|false|no|0)$/i.test(
    env.POWER_CHAT_LINK_PREVIEWS?.trim() ?? "",
  );
}

type Get = typeof fetchPublic;
export type Sources = {
  get: Get;
  picture: (url: string) => Promise<PictureFacts | null>;
};

/** What a whole Switchboard may look up, whoever writes the links. */
const PER_HOUR = 1000;
/** And of one person's links, so that nobody uses it up for everyone. */
const PER_AUTHOR = 200;
const PAGE_MS = 10_000;
const MAX_PAGE = 1_500_000;
const MAX_PICTURE = 8_000_000;

export const NO_PREVIEW: Preview = {
  site: null,
  author: null,
  title: null,
  text: null,
  at: null,
  picture: null,
  player: null,
};

/** Whether a site answered; not now is no answer, and asked for again. */
function answered(status: number): boolean {
  if (status === 429 || status >= 500 || status < 200) {
    throw new Error(`answered ${status}`);
  }
  return status === 200;
}

const text = (value: unknown) => (typeof value === "string" ? value : null);

/** What a site says about one of its pages by the oEmbed standard. */
async function oEmbed(
  { get }: Sources,
  endpoint: string,
  asked: Record<string, string>,
): Promise<Record<string, unknown> | null> {
  const got = await get(`${endpoint}?${new URLSearchParams(asked)}`, {
    accept: "application/json",
    most: () => 200_000,
    signal: AbortSignal.timeout(PAGE_MS),
  });
  if (!answered(got.status)) return null;
  const said: unknown = JSON.parse(got.body.toString("utf8"));
  return typeof said === "object" ? (said as Record<string, unknown>) : null;
}

async function pictureAt(
  { picture }: Sources,
  url: string | null,
  large: boolean | null,
): Promise<Preview["picture"]> {
  const found = url && (await picture(url));
  if (!url || !found) return null;
  const { width, height } = found;
  // Wide enough to be worth the room, and not a logo or a portrait.
  const fits = width >= 400 && width / height >= 1.2;
  return { url, width, height, large: fits && large !== false };
}

// ── sites with videos ─────────────────────────────────────────────────────

/** An X post's id says when it was written, from this one on. */
const FIRST_TIMED_ID = 29_700_859_247n;
const X_EPOCH = 1_288_834_974_657n;

function xTimeOf(id: string): string | null {
  const number = BigInt(id);
  if (number < FIRST_TIMED_ID) return null;
  return new Date(Number((number >> 22n) + X_EPOCH)).toISOString();
}

export function xPostIn({ hostname, pathname }: URL): string | null {
  if (!/^(?:(?:www|m|mobile)\.)?(?:x|twitter)\.com$/.test(hostname))
    return null;
  return (
    /^\/(?:\w{1,20}|i\/web)\/status(?:es)?\/(\d{1,20})(?:\/|$)/.exec(
      pathname,
    )?.[1] ?? null
  );
}

/** The post, from the one place where X gives it to anyone: for embedding. */
async function xPost(sources: Sources, id: string): Promise<Preview | null> {
  const said = await oEmbed(sources, "https://publish.x.com/oembed", {
    url: `https://x.com/i/status/${id}`,
    omit_script: "1",
    dnt: "true",
  });
  const html = text(said?.html);
  if (!said || !html) return null;
  const post = /<p\b[^>]*>([\s\S]*?)<\/p>/.exec(html)?.[1] ?? "";
  const words = decodeEntities(
    post.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]*>/g, ""),
  );
  // A photo or a video shows as a link to itself at the end.
  const media = /\bpic\.(?:x|twitter)\.com\/\w+\s*$/;
  const name = tidy(text(said.author_name), 60);
  const handle = /\/(\w{1,20})$/.exec(text(said.author_url) ?? "")?.[1];
  return {
    ...NO_PREVIEW,
    site: "X",
    author: name && handle ? `${name} (@${handle})` : name,
    text: tidy(words.replace(media, ""), 1000, true),
    at: xTimeOf(id),
    // X shows its pictures to nobody but the reader's own browser.
    player: media.test(words)
      ? { kind: "X", id, start: null, tall: false }
      : null,
  };
}

/** "90", "1m30s" or "1h2m" as in YouTube's links. */
function secondsIn(time: string | null): number | null {
  const parts = /^(?:(\d{1,3})h)?(?:(\d{1,4})m)?(?:(\d{1,6})s?)?$/.exec(
    time ?? "",
  );
  if (!parts) return null;
  const [hours, minutes, seconds] = parts.slice(1).map((n) => Number(n ?? 0));
  return hours * 3600 + minutes * 60 + seconds || null;
}

export function youTubeIn(url: URL): Player | null {
  const host = url.hostname.replace(/^(?:www|m|music)\./, "");
  const [, first, second] = url.pathname.split("/");
  const id =
    host === "youtu.be"
      ? first
      : host !== "youtube.com"
        ? null
        : first === "watch"
          ? url.searchParams.get("v")
          : /^(?:shorts|live|embed)$/.test(first)
            ? second
            : null;
  if (!id || !/^[\w-]{11}$/.test(id)) return null;
  const { searchParams } = url;
  return {
    kind: "YOUTUBE",
    id,
    start: secondsIn(searchParams.get("t") ?? searchParams.get("start")),
    tall: first === "shorts",
  };
}

const isVimeo = ({ hostname, pathname }: URL) =>
  /^(?:www\.|player\.)?vimeo\.com$/.test(hostname) && /\/\d{5,}/.test(pathname);

function vimeoIn(html: string): string | null {
  const found =
    /player\.vimeo\.com\/video\/(\d+)(?:\?(?:[^"]*?&(?:amp;)?)?h=([\da-f]+))?/.exec(
      html,
    );
  // An unlisted one plays only with its key.
  return found && [found[1], found[2]].filter(Boolean).join("/");
}

function loomIn({ hostname, pathname }: URL): string | null {
  return /^(?:www\.)?loom\.com$/.test(hostname)
    ? (/^\/share\/(?:[\w-]*-)?([\da-f]{32})$/.exec(pathname)?.[1] ?? null)
    : null;
}

/** A video that its site tells about, or null where only its page does. */
async function video(sources: Sources, url: URL): Promise<Preview | null> {
  const film = (kind: Player["kind"], id: string) =>
    ({ kind, id, start: null, tall: false }) satisfies Player;
  const onYouTube = youTubeIn(url);
  const onLoom = loomIn(url);
  const [said, player] = onYouTube
    ? [
        await oEmbed(sources, "https://www.youtube.com/oembed", {
          url: `https://www.youtube.com/watch?v=${onYouTube.id}`,
          format: "json",
        }),
        onYouTube,
      ]
    : onLoom
      ? [
          await oEmbed(sources, "https://www.loom.com/v1/oembed", {
            url: `https://www.loom.com/share/${onLoom}`,
          }),
          film("LOOM", onLoom),
        ]
      : isVimeo(url)
        ? [
            await oEmbed(sources, "https://vimeo.com/api/oembed.json", {
              url: url.href,
              width: "1280",
            }),
            null,
          ]
        : [null, null];
  if (!said) return null;
  const vimeo = !player && vimeoIn(text(said.html) ?? "");
  const plays = player ?? (vimeo ? film("VIMEO", vimeo) : null);
  if (!plays) return null;
  const still = webUrl(text(said.thumbnail_url), url.href);
  const poster =
    // YouTube has a sharper one of most videos, without black bars.
    (onYouTube &&
      (await pictureAt(
        sources,
        `https://i.ytimg.com/vi/${onYouTube.id}/maxresdefault.jpg`,
        true,
      ))) ||
    (await pictureAt(sources, still, true));
  return {
    ...NO_PREVIEW,
    site: tidy(text(said.provider_name), 60),
    author: tidy(text(said.author_name), 60),
    title: tidy(text(said.title), 200),
    picture: poster && { ...poster, large: true },
    player: plays,
  };
}

// ── any page ──────────────────────────────────────────────────────────────

const isPage = (type: string) =>
  type === "text/html" || type === "application/xhtml+xml";
const PLAYS = new Set(["video/mp4", "video/webm", "video/quicktime"]);

function fileNameIn(url: URL): string {
  const last = url.pathname.split("/").at(-1) ?? "";
  try {
    return decodeURIComponent(last) || url.hostname;
  } catch {
    return last;
  }
}

/** Endings of two parts, such as .co.uk: what stands before is the name. */
const TWO_PARTS = /\.(?:ac|co|com|edu|gob|gov|gv|ne|net|or|org)\.[a-z]{2}$/;

const siteNameIn = (host: string) =>
  TWO_PARTS.test(host) ? host.split(".").at(-3) : host.split(".").at(-2);

async function page(sources: Sources, link: string): Promise<Preview | null> {
  const got = await sources.get(link, {
    accept: "text/html,application/xhtml+xml,image/*;q=0.9,*/*;q=0.5",
    most: (type) => (isPage(type) ? MAX_PAGE : 0),
    enough: (tail, type) => isPage(type) && /<\/head|<body/i.test(tail),
    signal: AbortSignal.timeout(PAGE_MS),
  });
  if (!answered(got.status)) return null;
  const at = new URL(got.url);
  const host = at.hostname.replace(/^www\./, "");
  if (got.type.startsWith("image/")) {
    const picture = await pictureAt(sources, got.url, true);
    return picture && { ...NO_PREVIEW, picture };
  }
  if (PLAYS.has(got.type)) {
    // From a page that is safe, a browser plays nothing that isn't.
    const file = at.protocol === "https:" ? webUrl(at.href, link) : null;
    if (!file) return null;
    return {
      ...NO_PREVIEW,
      site: host,
      title: tidy(fileNameIn(at), 200),
      player: { kind: "FILE", id: file, start: null, tall: false },
    };
  }
  if (!isPage(got.type)) return null;
  const said = readPage(pageText(got.body, got.charset), got.url);
  const picture = await pictureAt(
    sources,
    said.picture?.url ?? null,
    said.picture?.large ?? null,
  );
  // Only its own name: such a page tells nothing to someone who doesn't
  // open it, as where one has to sign in.
  const name = said.title?.toLowerCase();
  const names = [host, siteNameIn(host), said.site?.toLowerCase()];
  if (!said.text && !picture && (!name || names.includes(name))) return null;
  return {
    ...NO_PREVIEW,
    site: said.site ?? host,
    title: said.title,
    text: said.text === said.title ? null : said.text,
    picture,
  };
}

/** What looking up a link came to. */
export type Made = {
  preview: Preview | null;
  /** Its picture didn't come, this time. */
  partial: boolean;
};

export async function makePreview(link: string, web: Sources): Promise<Made> {
  let partial = false;
  const sources: Sources = {
    get: web.get,
    // Without its picture a page still has its words.
    picture: (url) =>
      web.picture(url).catch(() => {
        partial = true;
        return null;
      }),
  };
  const url = new URL(link);
  const post = xPostIn(url);
  const preview = post
    ? await xPost(sources, post)
    : ((await video(sources, url)) ?? (await page(sources, link)));
  // With nothing else to it, that is like a site that doesn't answer.
  if (!preview && partial) throw new Error("the picture didn't come");
  return { preview, partial };
}

// ── pictures ──────────────────────────────────────────────────────────────

/** Lets only so many work at once; the others wait for their turn. */
class Turns {
  private readonly waiting: Array<() => void> = [];
  constructor(private free: number) {}

  async take<T>(work: () => Promise<T>): Promise<T> {
    if (this.free > 0) this.free--;
    else await new Promise<void>((go) => this.waiting.push(go));
    try {
      return await work();
    } finally {
      const next = this.waiting.shift();
      if (next) next();
      else this.free++;
    }
  }
}

export type Picture = PictureFacts & { bytes: Buffer };

/** Names a picture in an address without repeating its own. */
export const pictureKey = (url: string) => fingerprint(url).slice(0, 24);

/** As with files: a picture here can't run as a page on Switchboard's origin. */
export function pictureHeaders({ mime, bytes }: Picture) {
  return {
    "content-type": mime,
    "content-length": String(bytes.length),
    "cache-control": "private, max-age=86400",
    "x-content-type-options": "nosniff",
    "content-security-policy": "default-src 'none'; sandbox",
    "cross-origin-resource-policy": "cross-origin",
  };
}

/** One that wasn't there may be by the next look at its page. */
const MISSING_MS = 60 * 60_000;

/** Pictures of previews, kept for a while: many people look at the same. */
export class Pictures {
  private readonly kept = new Map<string, Promise<Picture | null>>();
  /** Until when it counts that there was none. */
  private readonly missing = new Map<string, number>();
  private readonly sizes = new Map<string, number>();
  private readonly turns = new Turns(6);
  private readonly budget: CallBudget;

  constructor(
    private readonly get: Get = fetchPublic,
    private readonly room = 32_000_000,
    perHour = 3 * PER_HOUR,
    private readonly now: () => number = Date.now,
  ) {
    this.budget = new CallBudget(perHour);
  }

  /** Null for one that isn't there, isn't a picture or is too big. */
  of(url: string): Promise<Picture | null> {
    if ((this.missing.get(url) ?? Infinity) <= this.now()) this.drop(url);
    const known = this.kept.get(url);
    if (known) {
      this.kept.delete(url);
      this.kept.set(url, known);
      return known;
    }
    if (!this.budget.take()) return Promise.reject(new Error("not now"));
    const loading = this.turns.take(() => this.load(url));
    this.kept.set(url, loading);
    loading.then(
      (picture) => {
        this.sizes.set(url, picture?.bytes.length ?? 0);
        if (!picture) this.missing.set(url, this.now() + MISSING_MS);
        this.makeRoom(url);
      },
      // It may be there the next time.
      () => this.kept.delete(url),
    );
    return loading;
  }

  private async load(url: string): Promise<Picture | null> {
    const got = await this.get(url, {
      accept: "image/avif,image/webp,image/*",
      most: (type) => (isPage(type) ? 0 : MAX_PICTURE),
      signal: AbortSignal.timeout(PAGE_MS),
    });
    if (!answered(got.status) || got.cut) return null;
    const facts = pictureIn(got.body);
    return facts && { ...facts, bytes: got.body };
  }

  private makeRoom(newest: string): void {
    let used = [...this.sizes.values()].reduce((sum, size) => sum + size, 0);
    for (const url of this.kept.keys()) {
      if (used <= this.room && this.kept.size <= 500) return;
      if (url === newest || !this.sizes.has(url)) continue;
      used -= this.sizes.get(url) ?? 0;
      this.drop(url);
    }
  }

  private drop(url: string): void {
    this.kept.delete(url);
    this.sizes.delete(url);
    this.missing.delete(url);
  }
}

// ── what is known ─────────────────────────────────────────────────────────

export const PREVIEWS_NAMESPACE = "power-chat-previews";

export interface PreviewsDB {
  previews: {
    /** The link's fingerprint: links can be long. */
    link: string;
    /** The preview as JSON; "null" for a link that has none. */
    found: string;
    checked_at: string;
  };
  /** Previews that were closed, each on the message it belongs to. */
  closed_previews: {
    message_id: string;
    /** The link's fingerprint. */
    link: string;
    /** Who doesn't want to see it, or "" for everyone. */
    user_id: string;
  };
}

export async function setUpPreviews(
  db: IRelationalDb<PreviewsDB>,
): Promise<void> {
  await db.schema
    .createTable("previews")
    .ifNotExists()
    .addColumn("link", "varchar(64)", (col) => col.primaryKey())
    .addColumn("found", "text", (col) => col.notNull())
    .addColumn("checked_at", "varchar(32)", (col) => col.notNull())
    .execute();
  await db.schema
    .createTable("closed_previews")
    .ifNotExists()
    .addColumn("message_id", "varchar(255)", (col) => col.notNull())
    .addColumn("link", "varchar(64)", (col) => col.notNull())
    .addColumn("user_id", "varchar(255)", (col) => col.notNull())
    .addPrimaryKeyConstraint("closed_previews_pk", [
      "message_id",
      "link",
      "user_id",
    ])
    .execute();
}

/** Looked up again after this, while the old one still shows. */
const FRESH_MS = 7 * 24 * 60 * 60_000;
/** A page whose picture didn't come, after this. */
const PARTIAL_MS = 60 * 60_000;
/** A site that didn't answer is left alone for so long. */
const REST_MS = 5 * 60_000;
/** Nobody has seen a link for weeks that wasn't looked up for so long. */
const FORGET_MS = 30 * 24 * 60 * 60_000;
const SWEEP_MS = 24 * 60 * 60_000;
const MAX_KNOWN = 2000;
type Known = { found: Preview | null; checkedAt: number };
export type Looked = { found: Preview | null; pending: boolean };

const fingerprint = (link: string) =>
  createHash("sha256").update(link).digest("hex");

export class Previews {
  private readonly known = new Map<string, Known>();
  private readonly jobs = new Map<string, Promise<void>>();
  private readonly resting = new Map<string, number>();
  private readonly turns = new Turns(4);
  private readonly budget: CallBudget;
  private readonly pace: Pace;
  private sweptAt = 0;

  constructor(
    private readonly db: () => Promise<IRelationalDb<PreviewsDB>>,
    private readonly make: (link: string) => Promise<Made>,
    private readonly now: () => number = Date.now,
    perHour = PER_HOUR,
    perAuthor = PER_AUTHOR,
  ) {
    this.budget = new CallBudget(perHour, now);
    this.pace = new Pace(perAuthor, 60 * 60_000);
  }

  /**
   * What links lead to, as far as that is known after `waitMs`. `written`:
   * each link, with who wrote it.
   */
  async of(
    written: ReadonlyMap<string, string>,
    waitMs: number,
  ): Promise<Map<string, Looked>> {
    const links = [...written.keys()];
    const unknown: string[] = [];
    for (const link of links) {
      const known = this.known.get(link);
      if (!known) {
        unknown.push(link);
        continue;
      }
      // To the end: what is asked for now isn't what makes room.
      this.known.delete(link);
      this.known.set(link, known);
    }
    await this.remember(unknown);
    const jobs = [...written].flatMap(([link, author]) => {
      const known = this.known.get(link);
      if (known && this.now() - known.checkedAt < FRESH_MS) return [];
      const job = this.look(link, author);
      return known || !job ? [] : [job];
    });
    if (jobs.length > 0) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const enough = new Promise((done) => {
        timer = setTimeout(done, waitMs);
      });
      await Promise.race([Promise.all(jobs), enough]);
      clearTimeout(timer);
    }
    return new Map(
      links.map((link) => {
        const known = this.known.get(link);
        const pending = !known && this.jobs.has(link);
        return [link, { found: known?.found ?? null, pending }];
      }),
    );
  }

  /**
   * Tells which previews of these messages someone doesn't get to see. When
   * that can't be read it fails: nobody is shown what was taken away.
   */
  async closedFor(
    messageIds: string[],
    userId: string,
  ): Promise<(messageId: string, link: string) => boolean> {
    if (messageIds.length === 0) return () => false;
    const db = await this.db();
    const rows = await db
      .selectFrom("closed_previews")
      .select(["message_id", "link"])
      .where("message_id", "in", messageIds)
      .where("user_id", "in", ["", userId])
      .execute();
    const closed = new Set(rows.map((row) => `${row.message_id} ${row.link}`));
    return (messageId, link) => closed.has(`${messageId} ${fingerprint(link)}`);
  }

  /**
   * Closes one for this person, or for everyone with "", or opens it again.
   * Says whether that changed anything.
   */
  async close(
    messageId: string,
    link: string,
    userId: string,
    closed: boolean,
  ): Promise<boolean> {
    const row = {
      message_id: messageId,
      link: fingerprint(link),
      user_id: userId,
    };
    const db = await this.db();
    if (closed) {
      // The rows themselves say so: PGlite doesn't count them.
      const added = await db
        .insertInto("closed_previews")
        .values(row)
        .onConflict((oc) => oc.doNothing())
        .returning("link")
        .executeTakeFirst();
      return added !== undefined;
    }
    const gone = await db
      .deleteFrom("closed_previews")
      .where("message_id", "=", row.message_id)
      .where("link", "=", row.link)
      .where("user_id", "=", row.user_id)
      .returning("link")
      .execute();
    return gone.length > 0;
  }

  /** A message is gone: what was closed on it is of no use any more. */
  async forget(messageId: string): Promise<void> {
    const db = await this.db();
    await db
      .deleteFrom("closed_previews")
      .where("message_id", "=", messageId)
      .execute();
  }

  private look(link: string, author: string): Promise<void> | null {
    const running = this.jobs.get(link);
    if (running) return running;
    if ((this.resting.get(link) ?? 0) > this.now()) return null;
    if (!this.pace.allows(author, this.now())) return null;
    if (!this.budget.take()) return null;
    const job = this.turns
      .take(() => this.make(link))
      .then((made) => this.keep(link, made))
      .catch(() => {
        this.resting.delete(link);
        this.resting.set(link, this.now() + REST_MS);
        trim(this.resting);
      })
      .finally(() => this.jobs.delete(link));
    this.jobs.set(link, job);
    return job;
  }

  private async keep(
    link: string,
    { preview: found, partial }: Made,
  ): Promise<void> {
    // As if it were that old already.
    const checkedAt = this.now() - (partial ? FRESH_MS - PARTIAL_MS : 0);
    this.known.delete(link);
    this.known.set(link, { found, checkedAt });
    trim(this.known);
    const row = {
      found: JSON.stringify(found),
      checked_at: new Date(checkedAt).toISOString(),
    };
    // Without the table it is looked up again after a restart, no more.
    await this.db()
      .then(async (db) => {
        await db
          .insertInto("previews")
          .values({ link: fingerprint(link), ...row })
          .onConflict((oc) => oc.column("link").doUpdateSet(row))
          .execute();
        await this.sweep(db);
      })
      .catch((error: Error) =>
        console.warn(`[power-chat] a preview isn't kept: ${error.message}`),
      );
  }

  /** Once a day, forgets what nobody looks at any more. */
  private async sweep(db: IRelationalDb<PreviewsDB>): Promise<void> {
    const now = this.now();
    if (now - this.sweptAt < SWEEP_MS) return;
    this.sweptAt = now;
    await db
      .deleteFrom("previews")
      .where("checked_at", "<", new Date(now - FORGET_MS).toISOString())
      .execute();
  }

  private async remember(links: string[]): Promise<void> {
    if (links.length === 0) return;
    const byPrint = new Map(links.map((link) => [fingerprint(link), link]));
    const rows = await this.db()
      .then((db) =>
        db
          .selectFrom("previews")
          .selectAll()
          .where("link", "in", [...byPrint.keys()])
          .execute(),
      )
      .catch(() => []);
    for (const { link: print, found, checked_at } of rows) {
      const link = byPrint.get(print);
      if (!link || this.known.has(link)) continue;
      this.known.set(link, {
        found: JSON.parse(found) as Preview | null,
        checkedAt: Date.parse(checked_at),
      });
    }
    trim(this.known);
  }
}

function trim(map: Map<string, unknown>): void {
  for (const key of map.keys()) {
    if (map.size <= MAX_KNOWN) return;
    map.delete(key);
  }
}
