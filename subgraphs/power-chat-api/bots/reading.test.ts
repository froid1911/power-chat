import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import { expect, it, onTestFinished } from "vitest";
import { up } from "../../../processors/message-index/migrations.js";
import { MessageIndex } from "../../../processors/message-index/processor.js";
import type { DB } from "../../../processors/message-index/schema.js";
import { timesOf } from "./reading.js";

it("reads only the asker's last 500 visible times before the question", async () => {
  const store = createTestRelationalDb();
  onTestFinished(() => store.destroy());
  const raw = await store.createNamespace<DB>(MessageIndex.getNamespace("x"));
  await up(raw);
  const at = (i: number) => new Date(i * 1000).toISOString();
  await raw
    .insertInto("messages")
    .values(
      Array.from({ length: 510 }, (_, i) => ({
        message_id: String(i),
        document_id: "bucket",
        server_id: i === 505 ? "other" : "team",
        channel_id: i === 504 ? "private" : i === 503 ? "help" : "general",
        author_id: i === 506 ? "dan" : "cleo",
        author_name: "Cleo",
        author_color: null,
        content: "",
        created_at: at(i),
        edited_at: null,
        deleted: i === 507,
        reply_to_id: null,
        attachments: null,
      })),
    )
    .execute();
  const index = MessageIndex.query<DB>("x", store);
  const times = await timesOf(index, {
    serverId: "team",
    channels: new Map([
      ["general", null],
      ["help", at(503)],
    ]),
    authorId: "cleo",
    since: at(-1),
    before: at(508),
  });
  expect(times).toEqual(Array.from({ length: 500 }, (_, i) => at(502 - i)));
});
