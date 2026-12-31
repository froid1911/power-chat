import { useEffect, useRef, useState } from "react";
import type { ChatStats } from "../lib/api.js";
import { useChat } from "../lib/chat.js";
import { count, number } from "../lib/format.js";
import { plainError } from "../lib/plain-error.js";
import { can, type ServerState } from "../lib/server.js";
import { CloseIcon } from "./icons.js";
import { IconButton, PrimaryButton } from "./ui.js";

/** Counts toward a target so jumps in the total read as motion, not flicker. */
function useCountUp(target: number): number {
  const [shown, setShown] = useState(target);
  const from = useRef(target);
  useEffect(() => {
    const start = performance.now();
    const origin = from.current;
    let frame = 0;
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / 700);
      const eased = 1 - (1 - t) ** 3;
      const value = Math.round(origin + (target - origin) * eased);
      setShown(value);
      from.current = value;
      if (t < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [target]);
  return shown;
}

type SeedRun = {
  target: number;
  written: number;
  startedAt: number;
  stop: boolean;
  rate: number | null;
};

export function ScaleLab({
  state,
  stats,
  lastPageMs,
  onRefresh,
  onClose,
}: {
  state: ServerState;
  stats: ChatStats | null;
  lastPageMs: number | null;
  onRefresh: () => void;
  onClose: () => void;
}) {
  const { api, me, serverId } = useChat();
  const messages = useCountUp(stats?.messages ?? 0);
  const [run, setRun] = useState<SeedRun | null>(null);
  const runRef = useRef<SeedRun | null>(null);
  const [error, setError] = useState<string | null>(null);
  const canSeed = can(state, me.id, "MANAGE_SERVER");
  const channelName = (id: string) =>
    state.channels.find((c) => c.id === id)?.name ?? "deleted channel";

  const seed = async (target: number) => {
    const current: SeedRun = {
      target,
      written: 0,
      startedAt: Date.now(),
      stop: false,
      rate: null,
    };
    runRef.current = current;
    setRun({ ...current });
    setError(null);
    try {
      while (current.written < target && !current.stop) {
        const batch = Math.min(5000, target - current.written);
        const result = await api.seed(serverId, batch, me.id);
        if (result.written === 0) {
          throw new Error("This server has no text channel to write to.");
        }
        current.written += result.written;
        current.rate = Math.round(
          current.written / ((Date.now() - current.startedAt) / 1000),
        );
        setRun({ ...current });
        onRefresh();
      }
    } catch (e) {
      setError(plainError(e, "write the history"));
    }
    runRef.current = null;
    setRun(null);
    onRefresh();
  };

  useEffect(
    () => () => {
      if (runRef.current) runRef.current.stop = true;
    },
    [],
  );

  const buckets = stats?.recentBuckets ?? [];
  const maxChannel = Math.max(
    1,
    ...(stats?.channels.map((c) => c.messages) ?? [1]),
  );
  const rate = run?.rate ?? null;

  return (
    <aside
      aria-label="Scale Lab"
      className="pc-panel-in pc-scroll flex w-[460px] shrink-0 flex-col overflow-y-auto border-l border-black/25 bg-[#1d1829]"
    >
      <div className="flex items-start justify-between px-6 pt-5">
        <div>
          <h2 className="pc-display text-[20px] font-semibold">Scale Lab</h2>
          <p className="mt-1 max-w-[340px] text-[13.5px] leading-snug text-[var(--pc-text-2)]">
            What this server holds, live. Each tile is a document of up to{" "}
            {stats?.bucketCapacity ?? 500} messages.
          </p>
        </div>
        <IconButton label="Close the Scale Lab" onClick={onClose}>
          <CloseIcon size={18} />
        </IconButton>
      </div>

      <div className="px-6 pt-6">
        <div className="pc-display text-[52px] font-semibold leading-none tabular-nums text-[var(--pc-amber)]">
          {stats ? number.format(messages) : "–"}
        </div>
        <div className="mt-2 text-[14px] text-[var(--pc-text-2)]">
          messages stored as signed operations
        </div>
      </div>

      <dl className="mx-6 mt-6 grid grid-cols-3 gap-px overflow-hidden rounded-xl bg-[var(--pc-line)]">
        {[
          ["documents", stats ? number.format(stats.buckets) : "–"],
          ["sealed", stats ? number.format(stats.sealedBuckets) : "–"],
          ["reactions", stats ? number.format(stats.reactions) : "–"],
          [
            "history page",
            lastPageMs !== null ? `${lastPageMs.toFixed(1)} ms` : "–",
          ],
          ["stats query", stats ? `${stats.tookMs.toFixed(1)} ms` : "–"],
          ["per document", `${stats?.bucketCapacity ?? 500} max`],
        ].map(([label, value]) => (
          <div key={label} className="bg-[#221d31] px-3 py-3">
            <dd className="text-[17px] font-semibold tabular-nums">{value}</dd>
            <dt className="text-[12px] text-[var(--pc-text-3)]">{label}</dt>
          </div>
        ))}
      </dl>

      <section className="px-6 pt-7">
        <h3 className="text-[14px] font-semibold">Newest documents</h3>
        <p className="mb-3 mt-0.5 text-[12.5px] text-[var(--pc-text-3)]">
          Full ones are sealed. A new message only ever touches a glowing one.
        </p>
        <div className="grid grid-cols-[repeat(16,minmax(0,1fr))] gap-[5px]">
          {buckets.map((bucket) => (
            <div
              key={bucket.id}
              className="pc-tile"
              data-open={!bucket.sealed}
              title={`#${channelName(bucket.channelId)}, document ${bucket.sequence}: ${bucket.messageCount} of ${bucket.capacity} messages${bucket.sealed ? ", sealed" : ", open"}`}
            >
              <span
                style={{
                  height: `${Math.min(100, (bucket.messageCount / bucket.capacity) * 100)}%`,
                }}
              />
            </div>
          ))}
          {buckets.length === 0 && (
            <p className="col-span-16 text-[13px] text-[var(--pc-text-3)]">
              {stats ? "No documents yet. Post a message." : "Loading…"}
            </p>
          )}
        </div>
      </section>

      <section className="px-6 pt-7">
        <h3 className="mb-3 text-[14px] font-semibold">By channel</h3>
        <ul className="space-y-2.5">
          {(stats?.channels ?? [])
            .slice()
            .sort((a, b) => b.messages - a.messages)
            .map((c) => (
              <li key={c.channelId}>
                <div className="mb-1 flex justify-between text-[13px]">
                  <span className="truncate">#{channelName(c.channelId)}</span>
                  <span className="tabular-nums text-[var(--pc-text-2)]">
                    {count(c.messages, "message")},{" "}
                    {count(c.buckets, "document")}
                  </span>
                </div>
                <div className="h-1.5 rounded-full bg-[var(--pc-raised)]">
                  <div
                    className="h-full rounded-full bg-[var(--pc-amber-dim)]"
                    style={{ width: `${(c.messages / maxChannel) * 100}%` }}
                  />
                </div>
              </li>
            ))}
        </ul>
      </section>

      <section className="mx-6 mb-8 mt-8 rounded-xl border border-[var(--pc-line)] p-4">
        <h3 className="text-[14px] font-semibold">Generate history</h3>
        <p className="mb-3 mt-1 text-[12.5px] leading-snug text-[var(--pc-text-2)]">
          Writes synthetic messages into new sealed documents, older than
          anything in each channel, through the same reactor path as real posts.
        </p>
        {run ? (
          <div>
            <div className="mb-1.5 flex justify-between text-[13px] tabular-nums">
              <span>
                {number.format(run.written)} of {number.format(run.target)}
              </span>
              <span className="text-[var(--pc-text-2)]">
                {rate ? `${number.format(rate)} per second` : "starting"}
              </span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-[var(--pc-raised)]">
              <div
                className="h-full rounded-full bg-[var(--pc-amber)] transition-[width] duration-500"
                style={{ width: `${(run.written / run.target) * 100}%` }}
              />
            </div>
            <button
              type="button"
              onClick={() => {
                if (runRef.current) runRef.current.stop = true;
              }}
              className="mt-3 text-[13px] font-medium text-[var(--pc-text-2)] underline-offset-2 hover:text-[var(--pc-text)] hover:underline"
            >
              Stop after this batch
            </button>
          </div>
        ) : canSeed ? (
          <div className="flex flex-wrap gap-2">
            <PrimaryButton onClick={() => void seed(10_000)}>
              Add 10,000 messages
            </PrimaryButton>
            <button
              type="button"
              onClick={() => void seed(50_000)}
              className="rounded-lg border border-[var(--pc-line)] px-4 py-2 text-sm font-semibold hover:bg-[var(--pc-hover)]"
            >
              Add 50,000
            </button>
          </div>
        ) : (
          <p className="text-[13px] text-[var(--pc-text-3)]">
            Only people who manage the server can generate history.
          </p>
        )}
        {error && (
          <p className="mt-2 text-[13px] text-[var(--pc-danger)]">{error}</p>
        )}
      </section>
    </aside>
  );
}
