/**
 * A database for a test: one in memory, or, with the address of a real
 * PostgreSQL in POWER_CHAT_TEST_POSTGRES, a new one there. The one in memory
 * has a single connection, so nothing in it ever happens at the same time.
 */
import { getDbClient } from "@powerhousedao/reactor-api";
import {
  createRelationalDb,
  type IRelationalDb,
} from "@powerhousedao/shared/processors";
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import type { Kysely, KyselyPlugin } from "kysely";
import { randomUUID } from "node:crypto";

export const POSTGRES = process.env.POWER_CHAT_TEST_POSTGRES;

type TestDb = { store: IRelationalDb; close: () => Promise<unknown> };

export async function testDb(): Promise<TestDb> {
  if (!POSTGRES) {
    const store = createTestRelationalDb();
    return { store, close: () => store.destroy() };
  }
  const name = `test_${randomUUID().replaceAll("-", "")}`;
  const { knex: all } = getDbClient(POSTGRES);
  await all.raw(`create database ${name}`);
  const { db, knex } = getDbClient(
    Object.assign(new URL(POSTGRES), { pathname: `/${name}` }).href,
  );
  return {
    store: createRelationalDb(db as Kysely<unknown>),
    close: async () => {
      await knex.destroy();
      await all.raw(`drop database ${name} with (force)`);
    },
  };
}

/**
 * The power that a server runs on. Cut before or after the nth write, and
 * nothing of that server reaches the database or the documents any more.
 */
export class Power {
  private isOff = false;
  private writes = 0;

  constructor(
    private readonly cut?: { at: number; when: "before" | "after" },
  ) {}

  /** Whether it got as far as the write where it was to stop. */
  get wasCut(): boolean {
    return this.isOff;
  }

  private assertOn(): void {
    if (this.isOff) throw new Error("the power is off");
  }

  /** `write` is its number: others may have begun before it was over. */
  private off(when: "before" | "after", write: number): void {
    if (write !== this.cut?.at || this.cut.when !== when) return;
    this.isOff = true;
    this.assertOn();
  }

  /** A write into the documents. */
  async write<T>(task: () => T | Promise<T>): Promise<T> {
    this.assertOn();
    const write = ++this.writes;
    this.off("before", write);
    const result = await task();
    this.off("after", write);
    return result;
  }

  /** The same for each write into a database. */
  on(store: IRelationalDb): IRelationalDb {
    const writing = new WeakMap<object, number>();
    const plugin: KyselyPlugin = {
      transformQuery: ({ node, queryId }) => {
        this.assertOn();
        if (/^(?:Insert|Update|Delete)QueryNode$/.test(node.kind)) {
          const write = ++this.writes;
          this.off("before", write);
          writing.set(queryId, write);
        }
        return node;
      },
      transformResult: ({ queryId, result }) => {
        this.off("after", writing.get(queryId) ?? 0);
        this.assertOn();
        return Promise.resolve(result);
      },
    };
    const createNamespace = async (namespace: string) =>
      (await store.createNamespace(namespace)).withPlugin(plugin);
    return { createNamespace } as unknown as IRelationalDb;
  }
}

/** Goes on until a try got through without being stopped. */
export async function atEveryWrite(
  from: number,
  task: (power: Power, where: string) => Promise<void>,
): Promise<number> {
  for (let at = from; ; at++) {
    for (const when of ["before", "after"] as const) {
      const power = new Power({ at, when });
      await task(power, `${when} write ${at}`);
      if (!power.wasCut) return at - from;
    }
    if (at > 30) throw new Error("it never got through");
  }
}
