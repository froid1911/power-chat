import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import { expect, it, vi } from "vitest";
import { up } from "../../../processors/message-index/migrations.js";
import { MessageIndex } from "../../../processors/message-index/processor.js";
import type { DB } from "../../../processors/message-index/schema.js";
import {
  CONVERSATIONS_NAMESPACE,
  type PersonalDB,
  setUpPersonal,
} from "../conversations.js";
import { PUSH_NAMESPACE, type PushDB, setUpPush } from "../push-store.js";
import { READS_NAMESPACE, type ReadsDB, setUpReads } from "../reads.js";
import { TalkList, type TalkListDeps } from "./listing.js";

const ANN = `0x${"a".repeat(40)}`;
const BOB = `0x${"b".repeat(40)}`;

it("asks Renown for people with a wallet only, not for bots or guests", async () => {
  const store = createTestRelationalDb();
  const raw = await store.createNamespace<DB>(MessageIndex.getNamespace("x"));
  await up(raw);
  const personal = await store.createNamespace<PersonalDB>(
    CONVERSATIONS_NAMESPACE,
  );
  await setUpPersonal(personal);
  const pushes = await store.createNamespace<PushDB>(PUSH_NAMESPACE);
  await setUpPush(pushes);
  const reads = await store.createNamespace<ReadsDB>(READS_NAMESPACE);
  await setUpReads(reads);
  const at = "2026-12-30T10:00:00.000Z";
  await raw
    .insertInto("conversations")
    .values({
      ...{ document_id: "group", kind: "GROUP" },
      ...{ created_by: ANN, created_at: at },
    })
    .execute();
  const everyone = [ANN, BOB, "bot:helper", "guest-1"];
  await raw
    .insertInto("participants")
    .values(
      everyone.map((id) => ({
        ...{ document_id: "group", user_id: id, name: id },
        ...{ avatar_color: null, joined_at: at },
      })),
    )
    .execute();
  const refresh = vi.fn((_ids: string[]) => Promise.resolve());
  const list = new TalkList({
    tables: {
      index: () => MessageIndex.query("x", store),
      catchingUp: { unlisted: () => Promise.resolve([]) },
      personal: () => Promise.resolve(personal),
      pushes: () => Promise.resolve(pushes),
      reads: () => Promise.resolve(reads),
    },
    callers: { checksIdentity: () => true },
    names: { book: { refresh } },
    lockouts: { shutOutAmong: () => Promise.resolve(new Set<string>()) },
  } as unknown as TalkListDeps);
  const [group] = await list.listConversations(ANN);
  expect(group.participants.map((p) => p.userId).sort()).toEqual(
    [...everyone].sort(),
  );
  expect([...refresh.mock.calls[0][0]].sort()).toEqual([ANN, BOB]);
});
