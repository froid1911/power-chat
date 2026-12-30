/** The conversations somebody is in, as the app lists them. */
import { RENOWN_ADDRESS } from "../access/addresses.js";
import type { Callers } from "../access/callers.js";
import {
  blocksOf,
  closedBy,
  conversationsOf,
  isListed,
  openedBy,
} from "../conversations.js";
import { online } from "../core/cache.js";
import { isMissingTable } from "../core/documents.js";
import type { Tables } from "../core/tables.js";
import { now } from "../core/time.js";
import type { Lockouts } from "../lockout.js";
import type { Names } from "../members/names.js";
import { mutedAmong } from "../push-store.js";
import { unreadInEach } from "../reads.js";

/** What {@link TalkList} needs of the rest of the chat. */
export type TalkListDeps = {
  readonly tables: Pick<
    Tables,
    "catchingUp" | "index" | "personal" | "pushes" | "reads"
  >;
  readonly callers: Pick<Callers, "checksIdentity">;
  readonly names: Pick<Names, "book">;
  readonly lockouts: Pick<Lockouts, "shutOutAmong">;
};

/** Lists conversations. */
export class TalkList {
  constructor(private readonly deps: TalkListDeps) {}

  /** The caller's conversations as the app lists them. */
  async listConversations(viewer: string) {
    const [listed, closed, opened, blocks] = await Promise.all([
      conversationsOf(this.deps.tables.index(), viewer).catch(
        (error: unknown) => {
          // Before the first message there is no index, and no conversation.
          if (isMissingTable(error)) return [];
          throw error;
        },
      ),
      this.deps.tables.personal().then((db) => closedBy(db, viewer)),
      this.deps.tables.personal().then((db) => openedBy(db, viewer)),
      this.deps.tables.personal().then((db) => blocksOf(db, viewer)),
    ]);
    // Whom a ban shuts out of each: the viewer doesn't see it, the others
    // see them marked.
    const out = new Map(
      await Promise.all(
        listed.map(
          async (c) =>
            [
              c.id,
              await this.deps.lockouts.shutOutAmong(
                c.participants.map((p) => p.id),
              ),
            ] as const,
        ),
      ),
    );
    const shown = listed.filter(
      (c) =>
        !out.get(c.id)?.has(viewer) &&
        isListed(c, opened.has(c.id), closed.get(c.id)),
    );
    const time = Date.now();
    const unlisted = await this.deps.tables.catchingUp.unlisted();
    const [unread, muted] = await Promise.all([
      unreadInEach(
        this.deps.tables.index(),
        await this.deps.tables.reads(),
        viewer,
        shown
          .filter((c) => c.lastMessageAt)
          .map((c) => ({
            id: c.id,
            joinedAt:
              c.participants.find((p) => p.id === viewer)?.joinedAt ?? now(),
          })),
        unlisted,
      ),
      mutedAmong(
        await this.deps.tables.pushes(),
        viewer,
        shown.map((c) => c.id),
        now(),
      ),
    ]);
    const people = this.deps.callers.checksIdentity()
      ? [
          ...new Set(shown.flatMap((c) => c.participants.map((p) => p.id))),
        ].filter((id) => RENOWN_ADDRESS.test(id))
      : [];
    void this.deps.names.book.refresh(people).catch(() => undefined);
    return shown.map((c) => ({
      id: c.id,
      kind: c.kind,
      name: c.name,
      createdBy: c.createdBy,
      createdAt: c.createdAt,
      lastMessageAt: c.lastMessageAt,
      unread: unread.get(c.id) ?? 0,
      muted: muted.has(c.id),
      participants: c.participants.map((p) => ({
        userId: p.id,
        userName: p.name,
        avatarColor: p.avatarColor,
        online: online().anywhere(p.id, time),
        blocked: blocks.byThem.has(p.id),
        banned: out.get(c.id)?.has(p.id) ?? false,
        picture: null,
      })),
    }));
  }
}
