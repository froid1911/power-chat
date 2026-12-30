import { existsSync, readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFileReader } from "./file-reader.js";
import type { Done, Work } from "./file-worker.js";
import { serve, work } from "./file-worker.js";
import { loadAgain, loadPart, NOT_LOADED } from "./load-part.js";
import type { Job } from "./readers/read.js";

const job = (name: string, as: Job["as"] = "text"): Job => ({
  file: new Blob([`in ${name}`]),
  name,
  as,
});

/** A worker that answers when it is told to. */
class Fake {
  static all: Fake[] = [];
  asked: Work[] = [];
  ended = false;
  onmessage: ((event: MessageEvent<Done>) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  constructor() {
    Fake.all.push(this);
  }
  say(data: Done) {
    this.onmessage?.({ data } as MessageEvent<Done>);
  }
  postMessage(asked: Work) {
    this.asked.push(asked);
  }
  terminate() {
    this.ended = true;
  }
  answer(answer: unknown) {
    this.say({ id: this.asked.at(-1)!.id, outcome: { answer } });
  }
}

const soon = () => vi.advanceTimersByTimeAsync(0);
const onPage = vi.fn(() => Promise.resolve({ answer: "read by the page" }));
const reader = (start = () => new Fake()) =>
  createFileReader(
    () => Promise.resolve({ workerUrl: "https://a.b/worker.js", work: onPage }),
    start,
  );

describe("the reader of files", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    Fake.all = [];
    onPage.mockClear();
  });
  afterEach(() => vi.useRealTimers());

  it("reads one file after another, the one just opened first, also while it starts", async () => {
    const { ask } = reader();
    const got = [ask(job("a")), ask(job("b")), ask(job("c"), { first: true })];
    await soon();
    const [worker] = Fake.all;
    worker.say("ready");
    await soon();
    for (const name of ["c", "a", "b"]) {
      expect(worker.asked.at(-1)!.job.name).toBe(name);
      worker.answer(name);
      await soon();
    }
    expect(await Promise.all(got)).toEqual([
      { answer: "a" },
      { answer: "b" },
      { answer: "c" },
    ]);
    expect(Fake.all).toHaveLength(1);
  });

  it("gives up a file that takes too long, and goes on with a new worker", async () => {
    const { ask } = reader();
    const slow = ask(job("slow"), { first: true });
    const good = ask(job("good"));
    await soon();
    Fake.all[0].say("ready");
    await vi.advanceTimersByTimeAsync(14_900);
    expect(Fake.all[0].ended).toBe(false);
    await vi.advanceTimersByTimeAsync(100);
    expect(await slow).toHaveProperty(
      "why",
      expect.stringContaining("too long"),
    );
    expect(Fake.all[0].ended).toBe(true);
    Fake.all[1].say("ready");
    await soon();
    Fake.all[1].answer("fine");
    expect(await good).toEqual({ answer: "fine" });
  });

  it("gives up one in a message sooner, as others wait behind it", async () => {
    const { ask } = reader();
    const slow = ask(job("slow"));
    await soon();
    Fake.all[0].say("ready");
    await vi.advanceTimersByTimeAsync(6_000);
    expect(await slow).toHaveProperty(
      "why",
      expect.stringContaining("Open it"),
    );
  });

  it("lets no slow file in a message hold up the one just opened", async () => {
    const { ask } = reader();
    const slow = ask(job("slow"));
    await soon();
    Fake.all[0].say("ready");
    await soon();
    const opened = ask(job("opened"), { first: true });
    await soon();
    expect(Fake.all[0].ended).toBe(true);
    Fake.all[1].say("ready");
    await soon();
    Fake.all[1].answer("here");
    expect(await opened).toEqual({ answer: "here" });
    // The other one is read after that, from its beginning.
    await soon();
    Fake.all[1].answer("at last");
    expect(await slow).toEqual({ answer: "at last" });
  });

  it("goes on after a file that broke the worker", async () => {
    const { ask } = reader();
    const bad = ask(job("bad"));
    await soon();
    Fake.all[0].say("ready");
    await soon();
    Fake.all[0].onerror?.({});
    expect(await bad).toHaveProperty(
      "why",
      expect.stringContaining("too much"),
    );
    const next = ask(job("next"));
    await soon();
    Fake.all[1].say("ready");
    await soon();
    Fake.all[1].answer("fine");
    expect(await next).toEqual({ answer: "fine" });
  });

  it("takes a new worker after one that couldn't load a part", async () => {
    const { ask } = reader();
    const first = ask(job("a.ts"));
    await soon();
    const [worker] = Fake.all;
    worker.say("ready");
    await soon();
    const why = "This file can't be shown.";
    worker.say({ id: worker.asked[0].id, outcome: { why, again: true } });
    expect(await first).toEqual({ why, again: true });
    expect(worker.ended).toBe(true);
    const second = ask(job("a.ts"));
    await soon();
    Fake.all[1].say("ready");
    await soon();
    // A file that is only damaged says nothing against the worker.
    Fake.all[1].say({ id: Fake.all[1].asked[0].id, outcome: { why } });
    expect(await second).toEqual({ why });
    expect(Fake.all[1].ended).toBe(false);
  });

  it("reads on the page where no worker starts", async () => {
    const forbidden = reader(() => {
      throw new Error("The security policy says no");
    });
    expect(await forbidden.ask(job("a"))).toEqual({
      answer: "read by the page",
    });
    // The page stays: it needs a way back to a part that didn't load.
    expect(onPage).toHaveBeenLastCalledWith(expect.anything(), loadAgain);
    const broken = reader();
    const first = broken.ask(job("a"));
    await soon();
    Fake.all[0].onerror?.({});
    expect(await first).toEqual({ answer: "read by the page" });
    // It doesn't try again with every file.
    await broken.ask(job("b"));
    expect(Fake.all).toHaveLength(1);
  });

  it("tries again after a while where no worker started", async () => {
    const { ask } = reader();
    const first = ask(job("a"));
    await soon();
    Fake.all[0].onerror?.(new Event("error"));
    expect(await first).toEqual({ answer: "read by the page" });
    // Not for each file, as every try may take long.
    await ask(job("b"));
    expect(Fake.all).toHaveLength(1);
    vi.advanceTimersByTime(60_000);
    const later = ask(job("c"));
    await soon();
    expect(Fake.all).toHaveLength(2);
    Fake.all[1].say("ready");
    await soon();
    Fake.all[1].answer("read by the worker");
    expect(await later).toEqual({ answer: "read by the worker" });
  });

  it("stops reading what was closed, so that the next one needn't wait", async () => {
    const { ask } = reader();
    const gone = new AbortController();
    const begins = vi.fn();
    const slow = ask(job("slow"), { first: true, signal: gone.signal, begins });
    const next = ask(job("next"));
    await soon();
    expect(begins).not.toHaveBeenCalled();
    Fake.all[0].say("ready");
    await soon();
    expect(begins).toHaveBeenCalledOnce();
    gone.abort();
    expect(await slow).toHaveProperty("why");
    await soon();
    expect(Fake.all[0].ended).toBe(true);
    Fake.all[1].say("ready");
    await soon();
    Fake.all[1].answer("next");
    expect(await next).toEqual({ answer: "next" });
  });

  it("doesn't read what was closed while the worker started", async () => {
    const { ask } = reader();
    const gone = new AbortController();
    const begins = vi.fn();
    const slow = ask(job("slow"), { first: true, signal: gone.signal, begins });
    const next = ask(job("next"));
    await soon();
    gone.abort();
    const [worker] = Fake.all;
    worker.say("ready");
    await soon();
    expect(worker.asked.map((asked) => asked.job.name)).toEqual(["next"]);
    expect(begins).not.toHaveBeenCalled();
    expect(await slow).toHaveProperty("why");
    worker.answer("next");
    expect(await next).toEqual({ answer: "next" });
  });

  it("leaves out what nobody waits for, and lets an idle worker go", async () => {
    const { ask } = reader();
    const first = ask(job("a"));
    const gone = new AbortController();
    void ask(job("b"), { signal: gone.signal });
    gone.abort();
    await soon();
    const [worker] = Fake.all;
    worker.say("ready");
    await soon();
    worker.answer("a");
    await first;
    await soon();
    expect(worker.asked.map((asked) => asked.job.name)).toEqual(["a"]);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(worker.ended).toBe(true);
  });
});

it("says in plain words that a part didn't load, and tries again", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  let offline = true;
  const { ask } = createFileReader(
    () =>
      loadPart(() =>
        offline
          ? Promise.reject(
              new TypeError("Failed to fetch dynamically imported module: x"),
            )
          : Promise.resolve({
              workerUrl: "x",
              work: () => Promise.resolve({ answer: "read" }),
            }),
      ),
    () => {
      throw new Error("no worker here");
    },
  );
  await expect(ask(job("a.txt"))).rejects.toThrow(NOT_LOADED);
  offline = false;
  expect(await ask(job("a.txt"))).toEqual({ answer: "read" });
});

describe("what the worker does", () => {
  it("answers with what is in a file, or why it can't be shown", async () => {
    expect(await work(job("a.txt"))).toMatchObject({
      answer: { is: "text", pieces: ["in a.txt"], lines: 1, cut: false },
    });
    expect(await work(job("a.docx", "word"))).toEqual({
      why: "This file is damaged or incomplete.",
    });
    const empty = { file: new Blob([]), name: "a.md", as: "markdown" as const };
    expect(await work(empty)).toEqual({ why: "This file is empty." });
  });

  it("loads the colours for code in the way it is given", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const load = vi
      .fn((part: () => Promise<unknown>) => part())
      .mockRejectedValueOnce(
        new Error("offline"),
      ) as unknown as typeof loadAgain;
    expect(await work(job("a.ts"), load)).toHaveProperty("again", true);
    expect(await work(job("a.ts"), load)).toHaveProperty("answer");
    const file = new Blob(["```ts\nlet a = 1;\n```"]);
    const text = { file, name: "a.md", as: "markdown" as const };
    expect(await work(text, load)).toHaveProperty("answer");
    expect(load).toHaveBeenCalledTimes(3);
  });

  it("says so where an answer can't be sent, and lets nobody wait", async () => {
    const sent: Done[] = [];
    await serve({ id: 7, job: job("a.txt") }, (done) => {
      if (sent.length === 0 && done !== "ready" && "answer" in done.outcome) {
        sent.push("ready");
        throw new DOMException("could not be cloned", "DataCloneError");
      }
      sent.push(done);
    });
    expect(sent.at(-1)).toEqual({
      id: 7,
      outcome: { why: "This file can't be shown." },
    });
  });
});

const moduleAt = (path: string) => new URL(path, import.meta.url).pathname;
const WORKER = moduleAt("./file-worker.ts");

/** All modules that one loads, now or later, but not what is behind the worker. */
function modulesFrom(start: string): Set<string> {
  const found = new Set<string>();
  const visit = (file: string) => {
    if (found.has(file) || (file === WORKER && start !== WORKER)) return;
    found.add(file);
    const code = readFileSync(file, "utf-8");
    const imports = [
      ...code.matchAll(
        /^(?:import|export)\s(?!type\b)[^;]*?from\s*"(\.[^"]+)"/gm,
      ),
      ...code.matchAll(/^import\s*"(\.[^"]+)"/gm),
      ...code.matchAll(/\bimport\("(\.[^"]+)"\)/g),
    ];
    for (const [, name] of imports) {
      const base = new URL(name.replace(/\.js$/, ""), `file://${file}`)
        .pathname;
      const path = [`${base}.ts`, `${base}.tsx`].find((each) =>
        existsSync(each),
      );
      if (path) visit(path);
    }
  };
  visit(start);
  return found;
}

it("shares no module between the chat and the worker", () => {
  const chat = modulesFrom(moduleAt("../editor.tsx"));
  const worker = modulesFrom(WORKER);
  expect(
    [...chat].filter((file) => file.endsWith("FileDialog.tsx")),
  ).toHaveLength(1);
  expect(chat.size).toBeGreaterThan(100);
  expect(worker.size).toBeGreaterThan(18);
  expect([...worker].filter((file) => chat.has(file))).toEqual([]);
});

it("loads later in the worker only what stands alone", () => {
  const later = [...modulesFrom(WORKER)].flatMap((file) =>
    [...readFileSync(file, "utf-8").matchAll(/\bimport\("(\.[^"]+)"\)/g)].map(
      ([, name]) =>
        new URL(name.replace(/js$/, "ts"), `file://${file}`).pathname,
    ),
  );
  // A comment names the worker itself like that.
  const others = [...new Set(later)].filter((file) => file !== WORKER);
  expect(others).toEqual([moduleAt("./readers/highlight.ts")]);
  // What it shared with another part would be a part of its own.
  expect([...modulesFrom(others[0])]).toEqual(others);
});
