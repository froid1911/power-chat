/** Dialog for forwarding a message to a channel, conversation, person or bot. */
import { type FormEvent, useMemo, useState } from "react";
import type { BotFace, ChatFeatures, ChatMessage, Talk } from "../lib/api.js";
import { isBot } from "../lib/bots.js";
import { filesLabel } from "../lib/files.js";
import {
  type ForwardSource,
  type ForwardTarget,
  forwardTargets,
  type IdFor,
  idsForTries,
  parseForwarded,
  partitionAttachments,
  privacyWarning,
} from "../lib/forward.js";
import { plainText } from "../lib/message-text.js";
import { plainError } from "../lib/plain-error.js";
import { useBotFaces, useNames } from "../lib/profiles.js";
import type { ServerState } from "../lib/server.js";
import { otherIn } from "../lib/talks.js";
import { ChannelIcon } from "./ChannelIcon.js";
import { UsersIcon } from "./icons.js";
import {
  AuthorBadge,
  Avatar,
  Field,
  GhostButton,
  inputClass,
  Modal,
  PrimaryButton,
} from "./ui.js";

const MAX_NOTE_LENGTH = 1000;

function TargetGlyph({
  target,
  meId,
}: {
  target: ForwardTarget;
  meId: string;
}) {
  if (target.kind === "channel") {
    return (
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-[var(--pc-raised)] text-[var(--pc-text-2)]">
        <ChannelIcon channel={target.channel} size={16} />
      </span>
    );
  }
  if (target.kind === "person") {
    return (
      <Avatar
        userId={target.member.id}
        name={target.member.name}
        color={target.member.avatarColor}
        size={28}
      />
    );
  }
  const other = otherIn(target.talk, meId);
  if (other) {
    return (
      <Avatar
        userId={other.userId}
        name={other.userName}
        color={other.avatarColor}
        size={28}
      />
    );
  }
  return (
    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--pc-raised)] text-[var(--pc-text-2)]">
      <UsersIcon size={15} />
    </span>
  );
}

export function ForwardDialog({
  message,
  source,
  server,
  talks,
  meId,
  canTalk,
  checksIdentity,
  features,
  botFaces: givenFaces,
  onSend,
  onClose,
}: {
  message: ChatMessage;
  source: ForwardSource;
  server: ServerState;
  talks: readonly Talk[];
  meId: string;
  canTalk: boolean;
  checksIdentity: boolean;
  features: ChatFeatures | null;
  /** Optional override for tests; defaults to the server's loaded bot faces. */
  botFaces?: ReadonlyMap<string, BotFace>;
  onSend: (target: ForwardTarget, note: string, idFor: IdFor) => Promise<void>;
  onClose: () => void;
}) {
  const loadedFaces = useBotFaces();
  const botFaces = givenFaces ?? loadedFaces;
  const nameOf = useNames();
  const [query, setQuery] = useState("");
  const [pickedKey, setPickedKey] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [idFor] = useState(idsForTries);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const targets = useMemo(
    () =>
      forwardTargets({
        server,
        talks,
        meId,
        canTalk,
        checksIdentity,
        botFaces,
        query,
      }),
    [server, talks, meId, canTalk, checksIdentity, botFaces, query],
  );

  const picked = useMemo(
    () => targets.find((target) => target.key === pickedKey) ?? null,
    [targets, pickedKey],
  );

  const warning = useMemo(
    () =>
      picked
        ? privacyWarning({ source, target: picked, server, meId, botFaces })
        : null,
    [source, picked, server, meId, botFaces],
  );

  const { sendable, skipped } = useMemo(
    () => partitionAttachments(message.attachments, features),
    [message.attachments, features],
  );

  const origin = useMemo(
    () => parseForwarded(message.content),
    [message.content],
  );
  const previewAuthor = origin
    ? origin.author
    : nameOf(message.authorId, message.authorName);
  const previewText = plainText(origin ? origin.body : message.content);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!picked || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onSend(picked, note, idFor);
      onClose();
    } catch (err) {
      setError(plainError(err, "forward this message"));
      setBusy(false);
    }
  };

  return (
    <Modal title="Forward message" onClose={onClose} width={480} fixed>
      <form onSubmit={(e) => void submit(e)}>
        <Field label="Forward to">
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search channels, messages, people or bots"
            className={inputClass}
          />
        </Field>

        <div
          role="listbox"
          aria-label="Destinations"
          className="pc-scroll mb-4 max-h-52 overflow-y-auto rounded-lg border border-[var(--pc-line)] bg-[var(--pc-rail)] p-1"
        >
          {targets.length === 0 ? (
            <p className="px-3 py-4 text-center text-[13px] text-[var(--pc-text-3)]">
              {query.trim()
                ? "Nothing matches that search."
                : "No channels or conversations you can send to."}
            </p>
          ) : (
            targets.map((target) => {
              const selected = target.key === pickedKey;
              const botId =
                target.kind === "person" && isBot(target.member.id)
                  ? target.member.id
                  : target.kind === "talk"
                    ? (() => {
                        const other = otherIn(target.talk, meId);
                        return other && isBot(other.userId)
                          ? other.userId
                          : null;
                      })()
                    : null;
              return (
                <button
                  key={target.key}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onClick={() => setPickedKey(target.key)}
                  className={`flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left transition-colors ${
                    selected
                      ? "bg-[var(--pc-amber)] text-[var(--pc-amber-ink)]"
                      : "text-[var(--pc-text)] hover:bg-[var(--pc-hover)]"
                  }`}
                >
                  <TargetGlyph target={target} meId={meId} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5">
                      <span className="truncate text-[14px] font-medium">
                        {target.label}
                      </span>
                      {botId && !selected && <AuthorBadge authorId={botId} />}
                    </span>
                    <span
                      className={`block truncate text-[12px] ${
                        selected
                          ? "text-[var(--pc-amber-ink)]/80"
                          : "text-[var(--pc-text-3)]"
                      }`}
                    >
                      {target.subtitle}
                    </span>
                  </span>
                </button>
              );
            })
          )}
        </div>

        {warning && (
          <p
            role="note"
            className="mb-4 rounded-lg border border-[var(--pc-amber)]/45 bg-[var(--pc-mention)] px-3 py-2 text-[13px] leading-5 text-[var(--pc-text)]"
          >
            {warning}
          </p>
        )}

        <div className="mb-4 rounded-lg border border-[var(--pc-line)] bg-[var(--pc-side)] px-3 py-2.5">
          <p className="text-[12px] font-semibold text-[var(--pc-text-2)]">
            From {previewAuthor}
          </p>
          {previewText && (
            <p className="mt-0.5 line-clamp-3 whitespace-pre-wrap text-[13.5px] text-[var(--pc-text)]/90">
              {previewText}
            </p>
          )}
          {sendable.length > 0 && (
            <p className="mt-1 truncate text-[12px] text-[var(--pc-text-3)]">
              {filesLabel(sendable)}
            </p>
          )}
          {skipped.length > 0 && (
            <p className="mt-1 text-[12px] text-[var(--pc-text-2)]">
              {skipped.length === 1
                ? "1 file can't be forwarded directly; the message will link to the original instead."
                : `${skipped.length} files can't be forwarded directly; the message will link to the original instead.`}
            </p>
          )}
        </div>

        <Field label="Add a note (optional)">
          <textarea
            rows={2}
            maxLength={MAX_NOTE_LENGTH}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Add a few words of your own…"
            className={`${inputClass} resize-none`}
          />
        </Field>

        {error && (
          <p role="alert" className="mb-3 text-[13px] text-[var(--pc-danger)]">
            {error}
          </p>
        )}

        <div className="flex justify-end gap-2">
          <GhostButton onClick={onClose} disabled={busy}>
            Cancel
          </GhostButton>
          <PrimaryButton type="submit" disabled={!picked || busy}>
            {busy ? "Sending…" : "Send"}
          </PrimaryButton>
        </div>
      </form>
    </Modal>
  );
}
