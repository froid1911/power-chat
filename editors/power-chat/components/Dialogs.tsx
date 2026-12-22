import { useState } from "react";
import type { FormEvent } from "react";
import { AVATAR_COLORS } from "../lib/identity.js";
import type { ServerState } from "../lib/server.js";
import { MemberChecklist } from "./ChannelAccessDialog.js";
import { LockIcon, PowerChatMark } from "./icons.js";
import {
  Avatar,
  Field,
  GhostButton,
  inputClass,
  Modal,
  PrimaryButton,
  Switch,
} from "./ui.js";

function Swatches({
  value,
  onChange,
}: {
  value: string;
  onChange: (color: string) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Color">
      {AVATAR_COLORS.map((color) => (
        <button
          key={color}
          type="button"
          role="radio"
          aria-checked={value === color}
          aria-label={color}
          onClick={() => onChange(color)}
          className="h-8 w-8 rounded-full transition"
          style={{
            background: color,
            boxShadow:
              value === color
                ? `0 0 0 3px var(--pc-chat), 0 0 0 5px ${color}`
                : undefined,
          }}
        />
      ))}
    </div>
  );
}

export function ProfileDialog({
  initialName,
  initialColor,
  firstRun,
  checkName,
  error,
  onSave,
  onClose,
}: {
  initialName: string;
  initialColor: string;
  firstRun: boolean;
  /** Why a name can't be taken here, such as another member holding it. */
  checkName?: (name: string) => string | null;
  /** Why the server refused the name last saved. */
  error?: string | null;
  onSave: (name: string, color: string) => void;
  onClose?: () => void;
}) {
  const [name, setName] = useState(initialName);
  const [color, setColor] = useState(initialColor);
  const problem =
    checkName?.(name) ?? (error && name === initialName ? error : null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (name.trim() && !problem) onSave(name.trim().slice(0, 64), color);
  };
  return (
    <Modal
      title={firstRun ? "Welcome to Power Chat" : "Your profile"}
      onClose={onClose}
    >
      <form onSubmit={submit}>
        {firstRun && (
          <div className="mb-5 flex items-center gap-3 text-[14px] text-[var(--pc-text-2)]">
            <PowerChatMark size={36} />
            <p>
              Pick the name people will see next to your messages. You can
              change it later.
            </p>
          </div>
        )}
        <div className="mb-5 flex items-center gap-4">
          <Avatar name={name || "?"} color={color} size={56} />
          <div className="min-w-0 flex-1">
            <Field label="Display name">
              <input
                className={inputClass}
                value={name}
                maxLength={64}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ada Lovelace"
                aria-invalid={problem ? true : undefined}
                aria-describedby={problem ? "profile-name-problem" : undefined}
              />
            </Field>
            {problem && (
              <p
                id="profile-name-problem"
                role="alert"
                className="-mt-2 text-[13px] text-[var(--pc-danger)]"
              >
                {problem} Pick another name.
              </p>
            )}
          </div>
        </div>
        <Field label="Color">
          <Swatches value={color} onChange={setColor} />
        </Field>
        <div className="mt-6 flex justify-end gap-2">
          {onClose && <GhostButton onClick={onClose}>Cancel</GhostButton>}
          <PrimaryButton type="submit" disabled={!name.trim() || !!problem}>
            {firstRun ? "Start chatting" : "Save profile"}
          </PrimaryButton>
        </div>
      </form>
    </Modal>
  );
}

export function CreateChannelDialog({
  state,
  meId,
  categoryId,
  hasVoice,
  onCreate,
  onClose,
}: {
  state: ServerState;
  meId: string;
  categoryId: string | null;
  /** Whether this Switchboard has a voice server. */
  hasVoice: boolean;
  onCreate: (input: {
    name: string;
    kind: "TEXT" | "VOICE" | "ANNOUNCEMENT";
    categoryId: string | null;
    topic: string;
    private: boolean;
    memberIds: string[];
  }) => Promise<void>;
  onClose: () => void;
}) {
  const [name, setName] = useState("");
  const [isPrivate, setIsPrivate] = useState(false);
  const [invited, setInvited] = useState<Set<string>>(new Set());
  const [kind, setKind] = useState<"TEXT" | "VOICE" | "ANNOUNCEMENT">("TEXT");
  const [category, setCategory] = useState(categoryId ?? "");
  const [topic, setTopic] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const slug =
    kind === "VOICE"
      ? name.trim()
      : name
          .trim()
          .toLowerCase()
          .replace(/\s+/g, "-")
          .replace(/[^\p{L}\p{N}_-]/gu, "");
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!slug) return;
    setBusy(true);
    try {
      await onCreate({
        name: slug,
        kind,
        categoryId: category || null,
        topic,
        private: isPrivate,
        memberIds: isPrivate ? [...invited] : [],
      });
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };
  const kinds = [
    ["TEXT", "Text", "Messages, links and code"],
    [
      "VOICE",
      "Voice room",
      hasVoice
        ? "Talk, with camera and screen sharing"
        : "Turn on the LiveKit add-on for this environment first",
    ],
    ["ANNOUNCEMENT", "Announcements", "Moderators post, everyone reads"],
  ] as const;
  return (
    <Modal title="Create a channel" onClose={onClose}>
      <form onSubmit={(e) => void submit(e)}>
        <div
          className="mb-4 space-y-2"
          role="radiogroup"
          aria-label="Channel type"
        >
          {kinds.map(([value, label, hint]) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={kind === value}
              disabled={value === "VOICE" && !hasVoice}
              onClick={() => setKind(value)}
              className={`flex w-full items-center justify-between rounded-lg border px-3 py-2.5 text-left transition disabled:cursor-not-allowed! disabled:opacity-50! ${
                kind === value
                  ? "border-[var(--pc-amber)] bg-[var(--pc-amber-glow)]"
                  : "border-[var(--pc-line)] hover:bg-[var(--pc-hover)]"
              }`}
            >
              <span>
                <span className="block text-[14.5px] font-semibold">
                  {label}
                </span>
                <span className="block text-[12.5px] text-[var(--pc-text-2)]">
                  {hint}
                </span>
              </span>
            </button>
          ))}
        </div>
        <Field label="Channel name">
          <input
            className={inputClass}
            value={name}
            maxLength={100}
            onChange={(e) => setName(e.target.value)}
            placeholder={kind === "VOICE" ? "Lounge" : "new-channel"}
          />
        </Field>
        {kind !== "VOICE" && (
          <Field label="Topic">
            <input
              className={inputClass}
              value={topic}
              maxLength={300}
              onChange={(e) => setTopic(e.target.value)}
              placeholder="What this channel is for"
            />
          </Field>
        )}
        <Field label="Category">
          <select
            className={inputClass}
            value={category}
            onChange={(e) => setCategory(e.target.value)}
          >
            <option value="">No category</option>
            {state.categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>
        <div className="mb-4 flex items-start gap-3 rounded-xl border border-[var(--pc-line)] p-3.5">
          <span className="mt-0.5 text-[var(--pc-text-2)]">
            <LockIcon size={18} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[14.5px] font-semibold">Private channel</p>
            <p className="text-[13px] text-[var(--pc-text-2)]">
              Only the people you pick, and those who manage channels, can see
              it.
            </p>
          </div>
          <Switch
            label="Private channel"
            checked={isPrivate}
            onChange={setIsPrivate}
          />
        </div>
        {isPrivate && (
          <div className="mb-4">
            <p className="mb-1.5 text-[13px] font-medium text-[var(--pc-text-2)]">
              Who can post here
            </p>
            <MemberChecklist
              members={state.members.filter((m) => m.id !== meId)}
              selected={invited}
              onChange={setInvited}
            />
          </div>
        )}
        {error && (
          <p className="mb-3 text-[13px] text-[var(--pc-danger)]">{error}</p>
        )}
        <div className="flex justify-end gap-2">
          <GhostButton onClick={onClose}>Cancel</GhostButton>
          <PrimaryButton type="submit" disabled={!slug || busy}>
            {busy
              ? "Creating…"
              : isPrivate
                ? "Create private channel"
                : "Create channel"}
          </PrimaryButton>
        </div>
      </form>
    </Modal>
  );
}

export function ServerSettingsDialog({
  state,
  fallbackName,
  canEdit,
  onSave,
  onClose,
}: {
  state: ServerState;
  fallbackName: string;
  canEdit: boolean;
  onSave: (input: {
    name: string;
    description: string;
    iconEmoji: string;
    iconColor: string;
  }) => Promise<void>;
  onClose: () => void;
}) {
  const [name, setName] = useState(state.name || fallbackName);
  const [description, setDescription] = useState(state.description ?? "");
  const [emoji, setEmoji] = useState(state.iconEmoji ?? "");
  const [color, setColor] = useState(state.iconColor ?? AVATAR_COLORS[3]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await onSave({ name, description, iconEmoji: emoji, iconColor: color });
      onClose();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };
  return (
    <Modal title="Server settings" onClose={onClose}>
      <form onSubmit={(e) => void submit(e)}>
        <fieldset disabled={!canEdit}>
          <Field label="Name">
            <input
              className={inputClass}
              value={name}
              maxLength={100}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
          <Field label="Description">
            <textarea
              className={`${inputClass} resize-none`}
              rows={2}
              value={description}
              maxLength={300}
              onChange={(e) => setDescription(e.target.value)}
            />
          </Field>
          <div className="flex gap-4">
            <Field label="Icon emoji">
              <input
                className={`${inputClass} w-20 text-center text-[20px]`}
                value={emoji}
                maxLength={4}
                onChange={(e) => setEmoji(e.target.value)}
              />
            </Field>
            <Field label="Icon color">
              <Swatches value={color} onChange={setColor} />
            </Field>
          </div>
        </fieldset>
        <p className="mb-3 text-[12.5px] text-[var(--pc-text-3)]">
          {state.members.length} members, {state.channels.length} channels,{" "}
          {state.roles.length} roles.
          {!canEdit &&
            " You need the Manage server permission to change these."}
        </p>
        {error && (
          <p className="mb-3 text-[13px] text-[var(--pc-danger)]">{error}</p>
        )}
        <div className="flex justify-end gap-2">
          <GhostButton onClick={onClose}>
            {canEdit ? "Cancel" : "Close"}
          </GhostButton>
          {canEdit && (
            <PrimaryButton type="submit" disabled={busy || !name.trim()}>
              {busy ? "Saving…" : "Save changes"}
            </PrimaryButton>
          )}
        </div>
      </form>
    </Modal>
  );
}
