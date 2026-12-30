/** A page that runs only while its reader wants it to. */
import { beforeEach, expect, it, vi } from "vitest";
import { draw } from "../lib/test-draw.js";

const server = vi.hoisted(() => ({
  asked: [] as { yes: (url: string) => void; no: (e: Error) => void }[],
}));
vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("../lib/test-draw.js")).hooks,
}));
const api = {
  runUrl: () =>
    new Promise<string>((yes, no) => void server.asked.push({ yes, no })),
};
vi.mock("../lib/chat.js", () => ({ useChat: () => ({ api }) }));
const { useRun } = await import("./FileRun.js");

beforeEach(() => void (server.asked = []));

const settled = () => new Promise((done) => setTimeout(done, 0));
const wants = { scripts: true, internet: false, base: false };
function page() {
  let now!: ReturnType<typeof useRun>;
  const view = draw(() => {
    now = useRun(wants);
    return null;
  }, {});
  return () => {
    view.now();
    return now;
  };
}

it("doesn't run a page that was stopped before its address came", async () => {
  const run = page();
  void run().run();
  run().stop();
  for (const { yes } of server.asked) yes("https://a.b/run");
  await settled();
  expect(run()).toMatchObject({ url: "https://a.b/run", running: false });
  // It does once somebody asks again.
  await run().run();
  expect(run().running).toBe(true);
});

it("runs a page at the first answer, however often they pressed", async () => {
  const run = page();
  void run().run();
  void run().run();
  server.asked[1].yes("https://a.b/run");
  await settled();
  expect(run()).toMatchObject({ url: "https://a.b/run", running: true });
});

it("says nothing of a start that failed after it was stopped", async () => {
  const run = page();
  void run().run();
  run().stop();
  for (const { no } of server.asked) no(new Error("offline"));
  await settled();
  expect(run()).toMatchObject({ state: "runs", running: false });
  void run().run();
  server.asked.at(-1)!.no(new Error("offline"));
  await settled();
  expect(run().state).toBe("failed");
});
