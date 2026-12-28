import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import type { SearchResult } from "../lib/api.js";
import { useChat, useMeetsBots } from "../lib/chat.js";
import { useClock24h } from "../lib/clock.js";
import { number, stamp } from "../lib/format.js";
import { anyOf, fromFound, searchWords } from "../lib/found.js";
import { useNames } from "../lib/profiles.js";
import type { ServerState } from "../lib/server.js";
import { ChannelIcon } from "./ChannelIcon.js";
import { CloseIcon, HashIcon } from "./icons.js";
import { Avatar, IconButton, AuthorBadge } from "./ui.js";

function highlight(text: string, words: string[]): ReactNode[] {
  if (words.length === 0) return [text];
  return text.split(anyOf(words)).map((part, i) =>
    i % 2 === 1 ? (
      <mark
        key={i}
        className="rounded bg-[var(--pc-amber)]/30 px-0.5 text-[var(--pc-text)]"
      >
        {part}
      </mark>
    ) : (
      part
    ),
  );
}

export function SearchPanel({
  query,
  state,
  onClose,
  onJump,
}: {
  query: string;
  state: ServerState;
  onClose: () => void;
  onJump: (channelId: string, messageId: string) => void;
}) {
  const { api, serverId } = useChat();
  const nameOf = useNames();
  const is24h = useClock24h();
  const [result, setResult] = useState<SearchResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  useMeetsBots(result?.messages);
  const words = query
    .split(/\s+/)
    .filter((w) => w && !w.toLowerCase().startsWith("from:"))
    .map((w) => w.replace(/[^\p{L}\p{N}_]/gu, ""))
    .filter(Boolean);

  useEffect(() => {
    let alive = true;
    api
      .search(serverId, query)
      .then((r) => alive && setResult(r))
      .catch((e: Error) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, [api, serverId, query]);

  return (
    <aside
      aria-label="Search results"
      className="pc-panel-in flex w-[420px] shrink-0 flex-col border-l border-black/25 bg-[var(--pc-side)]"
    >
      <div className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-black/25 px-4">
        <div className="min-w-0">
          <h2 className="truncate text-[15px] font-semibold">
            Results for “{query}”
          </h2>
          <p className="text-[12.5px] text-[var(--pc-text-2)]">
            {result
              ? `${number.format(result.total)}${result.totalCapped ? "+" : ""} messages, found in ${result.tookMs.toFixed(1)} ms`
              : error
                ? "Search failed"
                : "Searching every message…"}
          </p>
        </div>
        <IconButton label="Close search" onClick={onClose}>
          <CloseIcon size={18} />
        </IconButton>
      </div>
      <div className="pc-scroll flex-1 space-y-2 overflow-y-auto p-3">
        {error && <p className="text-sm text-[var(--pc-danger)]">{error}</p>}
        {result?.messages.length === 0 && (
          <p className="px-1 text-[14px] text-[var(--pc-text-2)]">
            Nothing matches. Try fewer words, or <code>from:name</code> to see
            one person's messages.
          </p>
        )}
        {result?.messages.map((message) => {
          const channel = state.channels.find(
            (c) => c.id === message.channelId,
          );
          return (
            <button
              key={message.id}
              type="button"
              onClick={() => onJump(message.channelId, message.id)}
              className="block w-full rounded-lg bg-[var(--pc-chat)] p-3 text-left transition hover:bg-[var(--pc-hover)]"
            >
              <span className="mb-1.5 flex items-center gap-1 text-[12px] font-semibold text-[var(--pc-text-3)]">
                {channel ? (
                  <ChannelIcon
                    channel={channel}
                    size={13}
                    fallback={HashIcon}
                  />
                ) : (
                  <HashIcon size={13} />
                )}
                {channel?.name ?? "unknown channel"}
              </span>
              <span className="flex gap-3">
                <Avatar
                  userId={message.authorId}
                  name={nameOf(message.authorId, message.authorName)}
                  color={message.authorColor}
                  size={32}
                />
                <span className="min-w-0">
                  <span className="flex items-baseline gap-2">
                    <span className="truncate text-[14px] font-semibold">
                      {nameOf(message.authorId, message.authorName)}
                    </span>
                    <AuthorBadge
                      authorId={message.authorId}
                      messageId={message.id}
                    />
                    <span className="shrink-0 text-[11.5px] text-[var(--pc-text-3)]">
                      {stamp(message.createdAt, is24h)}
                    </span>
                  </span>
                  <span className="pc-message-text line-clamp-3 text-[14px] text-[var(--pc-text-2)]">
                    {highlight(
                      fromFound(searchWords(message.content, words), words),
                      words,
                    )}
                  </span>
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </aside>
  );
}
