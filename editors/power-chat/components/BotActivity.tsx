/** What was asked of a bot lately and what came of it, without the words. */
import { useCallback, useEffect, useRef, useState } from "react";
import type { BotResult, BotRun } from "../lib/api.js";
import { isOver } from "../lib/bot-tasks.js";
import { RESULT_ORDER, resultText, usd, wentWrong } from "../lib/bots.js";
import { useChatEvents } from "../lib/chat.js";
import { useClock24h } from "../lib/clock.js";
import { stamp } from "../lib/format.js";
import type { ServerState } from "../lib/server.js";
import { lasted } from "../lib/task-words.js";
import type { BotPageProps } from "./bot-parts.js";
import { countOf, listed, Note, smallSelect } from "./settings-parts.js";
import { GhostButton } from "./ui.js";

/** As many as the server tells at once. */
const PAGE = 50;

export function BotActivity({
  state,
  me,
  api,
  serverId,
  run,
  busy,
  bot,
}: BotPageProps) {
  const [runs, setRuns] = useState<BotRun[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [only, setOnly] = useState<BotResult | "">("");
  const { id } = bot;
  const read = useCallback(
    (before: string | null) => api.botRuns(serverId, me.id, id, before),
    [api, serverId, me.id, id],
  );
  const loadFirst = useCallback(() => {
    void run(async () => {
      const first = await read(null);
      setRuns(first);
      setMore(first.length >= PAGE);
    }).then((ok) => setFailed(!ok));
  }, [run, read]);
  useEffect(loadFirst, [loadFirst]);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  useChatEvents(({ kind, botWork, botTask }) => {
    // The end of a task that has a card is told only as the task's.
    const ended =
      kind === "BOT_WORK" && botWork?.state === "DONE"
        ? botWork
        : kind === "BOT_TASK" && botTask && isOver(botTask)
          ? botTask
          : null;
    if (ended?.botId !== bot.memberId) return;
    // It is written down right after it is done.
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      void read(null)
        .then((first) =>
          setRuns((all) => {
            const known = new Set(first.map((r) => r.id));
            return [...first, ...(all ?? []).filter((r) => !known.has(r.id))];
          }),
        )
        .catch(() => undefined);
    }, 700);
  });
  const showMore = () => {
    const last = runs?.at(-1);
    if (!last || loading) return;
    setLoading(true);
    void run(async () => {
      const next = await read(last.at);
      setRuns((all) => {
        const known = new Set(all?.map((r) => r.id));
        return [...(all ?? []), ...next.filter((r) => !known.has(r.id))];
      });
      setMore(next.length >= PAGE);
    }).finally(() => setLoading(false));
  };
  if (!runs)
    return failed && !busy ? (
      <GhostButton onClick={loadFirst}>Try again</GhostButton>
    ) : (
      <Note>Loading…</Note>
    );
  const shown = only ? runs.filter((r) => r.result === only) : runs;
  return (
    <>
      <Note>
        What people asked isn't shown here, only what came of it. It is kept for
        90 days.
      </Note>
      {runs.length === 0 ? (
        <Note>Nobody has asked it anything yet.</Note>
      ) : (
        <>
          <label className="mb-3 flex items-center gap-2 text-[13.5px]">
            Show
            <select
              className={smallSelect}
              value={only}
              onChange={(e) => setOnly(e.target.value as BotResult | "")}
            >
              <option value="">Everything</option>
              {RESULT_ORDER.map((result) => (
                <option key={result} value={result}>
                  {resultText(result)}
                </option>
              ))}
            </select>
          </label>
          {shown.length === 0 ? (
            <Note>
              {more ? "None among these. Older ones may follow." : "None."}
            </Note>
          ) : (
            <ul className="divide-y divide-[var(--pc-line)] rounded-xl border border-[var(--pc-line)]">
              {shown.map((r) => (
                <Row key={r.id} run={r} state={state} />
              ))}
            </ul>
          )}
          {more && (
            <GhostButton className="mt-2" disabled={loading} onClick={showMore}>
              {loading ? "Loading…" : "Show more"}
            </GhostButton>
          )}
        </>
      )}
    </>
  );
}

function Row({ run, state }: { run: BotRun; state: ServerState }) {
  const is24h = useClock24h();
  const channel = state.channels.find((c) => c.id === run.channelId);
  const where = run.channelId
    ? channel
      ? `in ${channel.name}`
      : "in a channel that is gone"
    : "in a private conversation";
  const facts = [
    run.task && "a longer task",
    run.read > 0 && `read ${countOf(run.read, "message")}`,
    !!run.documents &&
      `read ${countOf(run.documents, "document")}${run.apps?.length ? ` in ${listed(run.apps)}` : ""}`,
    run.files > 0 && `made ${countOf(run.files, "file")}`,
    run.costUsd > 0 && usd(run.costUsd),
    run.seconds > 0 &&
      (run.task && run.seconds >= 60
        ? lasted(run.seconds)
        : `${Math.max(1, Math.round(run.seconds))} s`),
  ].filter(Boolean);
  return (
    <li className="px-3 py-2 text-[13.5px]">
      <span className="flex items-baseline gap-x-3 max-md:flex-wrap!">
        <span
          className={`shrink-0 font-medium ${wentWrong(run.result) ? "text-[var(--pc-danger)]" : ""}`}
        >
          {resultText(run.result)}
        </span>
        <span className="min-w-0 truncate text-[var(--pc-text-2)] max-md:order-last! max-md:basis-full!">
          {run.byWebhook ? `A webhook ${where}` : `${run.askerName} ${where}`}
        </span>
        <time
          dateTime={run.at}
          className="ml-auto shrink-0 text-[12.5px] text-[var(--pc-text-3)]"
        >
          {stamp(run.at, is24h)}
        </time>
      </span>
      {run.reason && (
        <span className="block text-[12.5px] break-words text-[var(--pc-text-2)]">
          {run.reason}
        </span>
      )}
      {facts.length > 0 && (
        <span className="block text-[12.5px] text-[var(--pc-text-3)] first-letter:uppercase">
          {facts.join(", ")}
        </span>
      )}
    </li>
  );
}
