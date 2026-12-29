/**
 * What the links in messages lead to: the previews that a reader sees, closing
 * one, and the pictures in them. How a page is read lies in previews.ts.
 */
import type { Subgraph } from "@powerhousedao/reactor-api";
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { GraphQLError } from "graphql";
import {
  chatLinkIn,
  linksIn,
} from "../../../editors/power-chat/lib/links-in.js";
import { meetingLinkIn } from "../../../editors/power-chat/lib/meeting-link.js";
import type { Access } from "../access/access.js";
import type { Callers } from "../access/callers.js";
import { isBotMember } from "../bots/index.js";
import { publish } from "../bus.js";
import { cache } from "../core/cache.js";
import { now } from "../core/time.js";
import type { MessageDto } from "../core/types.js";
import type { Finding } from "../messages/finding.js";
import {
  type Looked,
  looksUpLinks,
  makePreview,
  NO_PREVIEW,
  pictureHeaders,
  pictureKey,
  Pictures,
  type Preview,
  Previews,
  PREVIEWS_NAMESPACE,
  type PreviewsDB,
  setUpPreviews,
} from "../previews.js";
import { fetchPublic } from "../public-fetch.js";
import { Pace } from "../voice.js";

/** A preview as the app gets it: its picture by a path on this Switchboard. */
type ShownPreview = Omit<Preview, "picture"> & {
  link: string;
  picture:
    | (Omit<NonNullable<Preview["picture"]>, "url"> & { path: string })
    | null;
  message: MessageDto | null;
};

/** Messages whose links one request may ask about. */
const MAX_PREVIEWED = 100;

/** How long such a request waits for sites that answer slowly. */
const PREVIEW_WAIT_MS = 2500;

/**
 * How many previews one person closes or puts back in a minute. By hand
 * nobody gets there: it is one a second for a minute, each on another ×.
 * A script does, and each change makes everyone who sees the message ask.
 */
const PREVIEW_CHANGES_A_MINUTE = 60;

/**
 * Whether this server goes to a link that somebody wrote. Not to one of a bot,
 * which may have made it up, or been talked into it: looking there would tell
 * whoever runs that site what is in the address.
 */
const mayLookUp = (authorId: string, link: string): boolean =>
  chatLinkIn(link) === null && !isBotMember(authorId);

/**
 * The preview of a guest link to the Calendar whose page can't be opened from
 * here. That is so on its own Switchboard, where the server may not reach
 * itself by its public address. The app adds which meeting it is.
 */
const MEETING: Preview = {
  ...NO_PREVIEW,
  site: "Calendar",
  title: "Join the call",
  text: "Type your name and ask to join. You need no account.",
};

/** What {@link LinkPreviews} needs of the rest of the chat. */
export type LinkPreviewsDeps = {
  readonly relationalDb: Subgraph["relationalDb"];
  readonly callers: Pick<Callers, "actorFor">;
  readonly finding: Pick<Finding, "findMessage" | "findMessages">;
  readonly access: Pick<Access, "readerOf">;
  readonly picturesPath: () => string | null;
};

/** Shows what links lead to. */
export class LinkPreviews {
  constructor(private readonly deps: LinkPreviewsDeps) {}

  /** What the links in these messages lead to, for someone who may read them. */
  async previewsOf(
    messageIds: readonly string[],
    address: string | undefined,
    claimed: string,
  ) {
    const mayRead = this.deps.access.readerOf(address, claimed);
    const readable = async (ids: readonly string[]) => {
      const messages = await this.deps.finding.findMessages([...new Set(ids)]);
      const may = await Promise.all(
        messages.map((message) => mayRead(message).catch(() => false)),
      );
      return messages.filter((_, i) => may[i]);
    };
    const asked = await readable(messageIds.slice(0, MAX_PREVIEWED));
    const closed = await this.previews
      .closedFor(
        asked.map(({ id }) => id),
        this.deps.callers.actorFor(address, claimed),
      )
      .catch(() => null);
    if (!closed) {
      // Rather none for now than one that its author took away: the app
      // asks again for what is pending.
      return asked.map(({ id, content }) => ({
        messageId: id,
        pending: linksIn(content).length > 0,
        previews: [],
      }));
    }
    const messages = asked.map(({ id, authorId, content }) => ({
      id,
      authorId,
      links: linksIn(content).filter(
        (link) =>
          !closed(id, link) &&
          (chatLinkIn(link) !== null || mayLookUp(authorId, link)),
      ),
    }));
    // A link into a chat leads to a message here, or to nothing one can see.
    const web = new Map<string, string>();
    const intoChat = new Map<string, string | null>();
    for (const { authorId, links } of messages) {
      for (const link of links) {
        const chat = chatLinkIn(link);
        if (chat) intoChat.set(link, chat.messageId);
        else if (!web.has(link)) web.set(link, authorId);
      }
    }
    const [pages, linked] = await Promise.all([
      looksUpLinks()
        ? this.previews.of(web, PREVIEW_WAIT_MS)
        : new Map<string, Looked>(),
      readable([...intoChat.values()].filter((id) => id !== null)),
    ]);
    const byId = new Map(linked.map((message) => [message.id, message]));
    return messages.map(({ id, links }) => ({
      messageId: id,
      pending: links.some((link) => pages.get(link)?.pending),
      previews: links.flatMap((link): ShownPreview[] => {
        const looked = pages.get(link);
        const page =
          looked?.found ?? (looked && meetingLinkIn(link) ? MEETING : null);
        if (page) return [this.shownPreview(id, link, page)];
        const message = byId.get(intoChat.get(link) ?? "");
        return message ? [{ ...NO_PREVIEW, link, picture: null, message }] : [];
      }),
    }));
  }

  /**
   * Closes the preview of a link, or puts it back: for everyone on the
   * caller's own message, and only for the caller on someone else's. Says
   * whether that changed anything; only then are the others told.
   */
  async closePreview(
    messageId: string,
    link: string,
    closed: boolean,
    address: string | undefined,
    claimed: string,
  ): Promise<boolean> {
    const caller = this.deps.callers.actorFor(address, claimed);
    const pace = (cache().previewChanges ??= new Pace(
      PREVIEW_CHANGES_A_MINUTE,
      60_000,
    ));
    if (caller && !pace.allows(caller, Date.now())) {
      throw new GraphQLError(
        "That's a lot of previews in a minute. Try again a little later.",
        { extensions: { code: "TOO_MANY_PREVIEWS" } },
      );
    }
    const message = await this.deps.finding.findMessage(messageId);
    // A chat that can't be loaded is one that can't be read.
    const mayRead = (of: MessageDto) =>
      this.deps.access
        .readerOf(
          address,
          claimed,
        )(of)
        .catch(() => false);
    if (
      !caller ||
      !message ||
      !(await mayRead(message)) ||
      !linksIn(message.content).includes(link)
    ) {
      throw new GraphQLError("This preview isn't there any more.", {
        extensions: { code: "PREVIEW_NOT_FOUND" },
      });
    }
    const own = message.authorId === caller;
    const changed = await this.previews.close(
      messageId,
      link,
      own ? "" : caller,
      closed,
    );
    if (!changed) return false;
    const { serverId, channelId } = message;
    publish({
      kind: "PREVIEWS",
      serverId,
      channelId,
      messageId,
      at: now(),
      ...(own ? {} : { only: caller }),
    });
    return true;
  }

  /** What was closed on a message goes with it. */
  async forgetPreviewsOf(messageId: string): Promise<void> {
    // It is only tidying: the message is deleted whether this works or not.
    await this.previews.forget(messageId).catch(() => undefined);
  }

  private shownPreview(
    messageId: string,
    link: string,
    { picture, ...page }: Preview,
  ): ShownPreview {
    const shown = { ...page, link, picture: null, message: null };
    if (!picture || !this.deps.picturesPath()) return shown;
    const { url, ...shape } = picture;
    const path = [this.deps.picturesPath(), encodeURIComponent(messageId)];
    path.push(pictureKey(url));
    return { ...shown, picture: { ...shape, path: path.join("/") } };
  }

  /**
   * The picture of a page that a message links to, for its readers: whoever
   * runs the site doesn't learn who they are.
   */
  async serveLinkPicture(
    messageId: string,
    key: string,
    address: string | undefined,
    claimed: string,
  ): Promise<Response> {
    const missing = () =>
      Response.json({ error: "No such picture." }, { status: 404 });
    const message = await this.deps.finding.findMessage(messageId);
    if (!message || !looksUpLinks()) return missing();
    if (!(await this.deps.access.readerOf(address, claimed)(message)))
      return missing();
    const web = new Map(
      linksIn(message.content)
        .filter((link) => mayLookUp(message.authorId, link))
        .map((link) => [link, message.authorId]),
    );
    const url = [...(await this.previews.of(web, PREVIEW_WAIT_MS)).values()]
      .map(({ found }) => found?.picture?.url)
      .find((address) => address && pictureKey(address) === key);
    const picture = url
      ? await this.linkPictures.of(url).catch(() => null)
      : null;
    if (!picture) return missing();
    // The same bytes for everyone who asks: a copy each would stay for as
    // long as someone is slow to read theirs.
    const bytes = new ReadableStream<Uint8Array>({
      start(stream) {
        stream.enqueue(picture.bytes);
        stream.close();
      },
    });
    return new Response(bytes, { headers: pictureHeaders(picture) });
  }

  private previewsDb: Promise<IRelationalDb<PreviewsDB>> | null = null;

  private readonly linkPictures = new Pictures();

  private readonly previews = new Previews(
    () => {
      this.previewsDb ??= (async () => {
        const db =
          await this.deps.relationalDb.createNamespace<PreviewsDB>(
            PREVIEWS_NAMESPACE,
          );
        await setUpPreviews(db);
        return db;
      })().catch((error: unknown) => {
        this.previewsDb = null;
        throw error;
      });
      return this.previewsDb;
    },
    (link) =>
      makePreview(link, {
        get: fetchPublic,
        picture: (url) => this.linkPictures.of(url),
      }),
  );
}
