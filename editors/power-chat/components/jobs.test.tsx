/** How standing jobs look, drawn without a browser. */
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Bot, BotJob, ChatApi } from "../lib/api.js";
import { newWhen } from "../lib/bot-jobs.js";
import { NEW_BOT } from "../lib/bots.js";
import type { ServerState } from "../lib/server.js";

vi.mock("react", async (real) => ({
  ...(await real<object>()),
  useSyncExternalStore: (_watch: unknown, now: () => unknown) => now(),
}));
vi.mock("@powerhousedao/reactor-browser", async (real) => ({
  ...(await real<object>()),
  useRenown: () => null,
  useRenownUrl: () => undefined,
}));
vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });

let jobs: BotJob[] | null = [];
vi.mock("../lib/chat.js", async (real) => ({
  ...(await real<object>()),
  useChat: () => ({ api: {}, serverId: "s", features: { botJobs: true } }),
  useChatEvents: () => undefined,
  useJobs: () => ({ book: {}, jobs }),
  useJob: (id: string) => ({
    book: {},
    job: jobs?.find((job) => job.id === id) ?? (jobs ? null : undefined),
  }),
}));

vi.mock("../lib/back.js", () => ({ useBack: () => undefined }));

const { renderMessage } = await import("../lib/format.js");
const { Folded } = await import("./BotMessage.js");
const { JobCards } = await import("../lib/job-cards.js");
const { outcomeOf } = await import("./JobCard.js");
const { firstTime, JobForm } = await import("./JobForm.js");
const { JobTask } = await import("./JobFacts.js");
const { ChannelJobs } = await import("./JobsButton.js");
const { BotPage } = await import("./BotPage.js");

const draw = (what: ReactNode) => renderToStaticMarkup(what);
const nothing = () => undefined;
const job = (more: Partial<BotJob> = {}): BotJob => ({
  id: "j1",
  botId: "bot:1",
  serverId: "s",
  channelId: "general",
  title: "Weekly numbers",
  task: "Sum up the numbers",
  when: { ...newWhen(), days: ["FRI"], time: "16:00" },
  nextAt: new Date(Date.now() + 86_400_000).toISOString(),
  lastAt: null,
  lastResult: null,
  lastWhy: null,
  lastMessageId: null,
  state: "PROPOSED",
  pausedWhy: null,
  running: false,
  madeBy: "0x1",
  madeByName: "Tom",
  madeAt: "2026-12-26T10:00:00.000Z",
  mayChange: true,
  ...more,
});

describe("the card", () => {
  const content = "I can do that.\n\n[Weekly numbers](<?job=j1>)";
  const card = (now: BotJob[] | null, by: string | null = "bot:1") => {
    jobs = now;
    return draw(<JobCards value={by}>{renderMessage(content)}</JobCards>);
  };

  it("keeps the question, current work and problems outside folded details", () => {
    const folded = (now: BotJob) => {
      jobs = [now];
      return draw(
        <Folded value="preview">
          <JobCards value="bot:1">
            {renderMessage(content, undefined, undefined, true)}
          </JobCards>
        </Folded>,
      );
    };
    expect(folded(job())).toContain("Set it up");
    for (const now of [
      job(),
      job({ state: "ON" }),
      job({ state: "PAUSED" }),
      job({ state: "DONE", running: true }),
      job({ state: "DONE", pausedWhy: "Failed" }),
    ])
      expect(folded(now)).not.toContain('data-fold-limit="0"');
    expect(folded(job({ state: "DONE" }))).toMatch(
      /data-fold-limit="0" inert.*Sum up the numbers.*Done\./,
    );
  });

  it("says what and when, and asks whoever may", () => {
    const html = card([job()]);
    expect(html).toContain("Every Friday at");
    expect(html).toContain("Sum up the numbers");
    expect(html).toContain("Set it up");
    expect(html).toContain("Don&#x27;t");
  });

  it("tells the others who can", () => {
    const html = card([job({ mayChange: false })]);
    expect(html).not.toContain("Set it up");
    expect(html).toContain("An administrator can set it up.");
    const when = { ...newWhen(), kind: "ONCE" as const, date: "2099-01-01" };
    expect(card([job({ mayChange: false, when })])).toContain(
      "Tom or an administrator can set it up.",
    );
  });

  it("says what became of it, and has no buttons then", () => {
    expect(card([job({ nextAt: null })])).toContain("That time is over.");
    const on = card([job({ state: "ON" })]);
    expect(on).toContain("Set up by Tom. Next: tomorrow at");
    expect(on).not.toContain("<button");
    expect(card([])).toContain("This job is gone.");
    expect(card(null)).toContain('aria-label="Loading"');
    expect(outcomeOf(job({ state: "DONE" }), true)).toBe("Done.");
  });

  it("is only words where no bot wrote it", () => {
    const html = card([job()], null);
    expect(html).toContain("Weekly numbers");
    expect(html).not.toContain("<button");
    expect(html).not.toContain("Sum up");
  });
});

it("cuts a long task without a broken character at its end", () => {
  const task = (text: string) => draw(<JobTask task={text} />);
  const start = "a".repeat(239);
  expect(task(`${start}😀 and more`)).toContain(`${start}😀… <button`);
  expect(task(`${start}😀`)).not.toContain("Show all");
});

describe("the button at the top of a channel", () => {
  const button = (now: BotJob[] | null) => {
    jobs = now;
    return draw(
      <ChannelJobs
        channelId="general"
        notify={nothing}
        onJump={nothing}
        onLastGone={nothing}
      />,
    );
  };
  it("is there only where something stands", () => {
    expect(button(null)).toBe("");
    expect(button([job()])).toBe("");
    expect(button([job({ state: "ON", channelId: "ops" })])).toBe("");
    const html = button([
      job({ state: "ON" }),
      job({ id: "j2", state: "PAUSED" }),
    ]);
    expect(html).toContain("2 jobs of bots here");
  });
});

describe("in the settings", () => {
  const bot: Bot = {
    ...NEW_BOT,
    id: "1",
    memberId: "bot:1",
    name: "Ada",
    owner: "0x1",
    ownerName: "Tom",
    standing: "ON",
    createdAt: "2026-12-20T10:00:00.000Z",
    lastAt: null,
    ai: null,
    model: "a/b",
    modelName: "Sonnet",
    channels: [],
    spentMonthUsd: 1.5,
    spentTodayUsd: 0,
    questionsToday: 0,
  };
  const page = (hasJobs?: boolean) =>
    draw(
      <BotPage
        state={
          { members: [], channels: [], roles: [] } as unknown as ServerState
        }
        me={{ id: "0x1", name: "Tom", color: "", signedIn: true }}
        api={{} as ChatApi}
        serverId="s"
        driveId={null}
        run={() => Promise.resolve(true)}
        manage={() => Promise.resolve()}
        busy={false}
        change={() => Promise.resolve(true)}
        save={() => Promise.resolve(true)}
        bot={bot}
        tab="limits"
        keepsKeys
        linksComputers={false}
        reload={() => undefined}
        readsApps={false}
        hasJobs={hasJobs}
        onTab={nothing}
        onDelete={nothing}
        onBack={nothing}
      />,
    );
  it("have a tab, and none on an older server", () => {
    expect(page(true)).toMatch(/>Jobs<\/button>/);
    expect(page()).not.toMatch(/>Jobs<\/button>/);
  });

  it("are asked for with buttons for the days", () => {
    const form = (now: BotJob | null) =>
      draw(
        <JobForm
          botId="1"
          job={now}
          channels={
            [
              { id: "general", name: "general", private: false },
            ] as ServerState["channels"]
          }
          busy={false}
          onSave={nothing}
          onCancel={nothing}
        />,
      );
    const html = form(null);
    expect(html.match(/aria-label="\w+day" class/g)).toHaveLength(7);
    expect(html).toMatch(/Every Monday at .+Next: /);
    expect(html).toContain("Add job");
    // One from elsewhere keeps its clock, and says so.
    const away = form(
      job({ state: "ON", when: { ...job().when, zone: "Pacific/Chatham" } }),
    );
    expect(away).toContain("The time is that of Chatham.");
    expect(away).toContain("Save job");
  });

  it("aren't saved without a day or in the past", () => {
    const now = Date.parse("2026-12-26T10:00:00.000Z");
    const problem = (more: object) =>
      JSON.stringify(firstTime({ ...newWhen("UTC"), ...more }, now));
    expect(problem({ days: [] })).toMatch(/at least one day of the week/);
    expect(problem({ time: "" })).toMatch(/time of day/);
    expect(problem({ kind: "ONCE", date: "2026-12-25" })).toMatch(/over/);
    expect(problem({})).toBe('{"next":"2026-12-28T09:00:00.000Z"}');
  });
});
