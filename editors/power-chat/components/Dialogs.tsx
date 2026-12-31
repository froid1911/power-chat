import {
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { FormEvent, ReactNode } from "react";
import {
  clock,
  type ClockChoice,
  formatTime,
  useClockChoice,
} from "../lib/clock.js";
import { usePictureDraft } from "../lib/channel-pictures.js";
import type { OwnName } from "../lib/api.js";
import { usePicture } from "../lib/profiles.js";
import { peopleAmong } from "../lib/bots.js";
import { type ServerState, shortId } from "../lib/server.js";
import { botFolds, useBotFolding } from "../lib/bot-fold.js";
import { replies } from "../lib/drafts.js";
import { inCall } from "../lib/lazy-app.js";
import { onPhone } from "../lib/on-phone.js";
import { pageLoads } from "../lib/page-loads.js";
import { plainError } from "../lib/plain-error.js";
import { unsaved, useUnsaved } from "../lib/unsaved.js";
import { voice } from "../lib/voice.js";
import { useWide } from "../lib/wide.js";
import { InstallField } from "./InstallApp.js";
import { MemberChecklist } from "./MemberChecklist.js";
import { ChannelPictureField } from "./ChannelPictureField.js";
import { LockIcon, PowerChatMark } from "./icons.js";
import {
  Avatar,
  Field,
  GhostButton,
  inputClass,
  Modal,
  PrimaryButton,
  Swatches,
  Switch,
} from "./ui.js";

/** How this device writes times, in every chat. */
function ClockField({
  value,
  onChange,
}: {
  value: ClockChoice;
  onChange: (choice: ClockChoice) => void;
}) {
  const example = (is24h: boolean) =>
    formatTime(new Date(2026, 0, 1, 14, 30), is24h);
  return (
    <Field label="Times on this device">
      <select
        className={inputClass}
        value={value}
        onChange={(e) => onChange(e.target.value as ClockChoice)}
      >
        <option value="auto">Automatic ({example(clock.usual)})</option>
        <option value="24h">24-hour ({example(true)})</option>
        <option value="12h">12-hour ({example(false)})</option>
      </select>
    </Field>
  );
}

/** Where messages stand on this device, in every chat. It counts at once. */
function MessageFields() {
  const folding = useBotFolding();
  const [wide, setWide] = useWide();
  return (
    <>
      <div className="mb-4 flex items-center justify-between gap-4">
        <div className="min-w-0">
          <p className="text-[15px]">Full-width messages</p>
          <p className="text-[13px] leading-[1.4] text-[var(--pc-text-2)]">
            Pictures go next to the names, and messages use the whole width
            below. For this device only.
          </p>
        </div>
        <Switch label="Full-width messages" checked={wide} onChange={setWide} />
      </div>
      <div className="mb-4 flex min-h-10 items-center justify-between gap-4">
        <p className="text-[15px]">Fold long bot messages</p>
        <Switch
          label="Fold long bot messages"
          checked={folding}
          onChange={botFolds.setEnabled}
        />
      </div>
    </>
  );
}

const losesWork = () => unsaved.any("work");
/** In the open chat also one without text yet. */
const losesReply = () => unsaved.any("reply") || replies.any();

/** An installed app has no such button, and the chat can't be pulled down. */
function ReloadField() {
  const calling = useSyncExternalStore(voice.subscribe, inCall, inCall);
  const losing = useSyncExternalStore(unsaved.subscribe, losesWork, losesWork);
  const answering = useSyncExternalStore(
    unsaved.subscribe,
    losesReply,
    losesReply,
  );
  const [doing, setDoing] = useState<"trying" | "failed" | null>(null);
  const about = useId();
  const isShown = useRef(true);
  useEffect(() => {
    isShown.current = true;
    return () => void (isShown.current = false);
  }, []);
  if (!onPhone()) return null;
  const reload = async () => {
    setDoing("trying");
    const loads = await pageLoads().catch(() => false);
    // The answer can take a while: whoever closed this meanwhile keeps the page.
    if (!isShown.current) return;
    if (!loads) return setDoing("failed");
    // What began meanwhile isn't lost without a word.
    if (
      (inCall() && !calling) ||
      (losesWork() && !losing) ||
      (losesReply() && !answering)
    )
      return setDoing(null);
    location.reload();
  };
  const said = [
    doing === "failed" &&
      "This couldn't be loaded. Look at your connection, and try again.",
    calling && "This takes you out of your call.",
    losing &&
      "Files that wait to be sent and changes you haven't saved are lost.",
    answering &&
      "A reply you began forgets which message it answers. Text you haven't sent is kept.",
  ].filter(Boolean);
  return (
    <div className="mb-4 flex items-center justify-between gap-4">
      <div className="min-w-0">
        <p className="text-[15px]">Reload the app</p>
        <p
          id={about}
          role="status"
          className="text-[13px] leading-[1.4] text-[var(--pc-text-2)]"
        >
          {said.join(" ") ||
            "If something looks wrong. Text you haven't sent is kept."}
        </p>
      </div>
      <GhostButton
        className="shrink-0 border border-[var(--pc-line)] pointer-coarse:min-h-11"
        aria-describedby={about}
        disabled={doing === "trying"}
        onClick={() => void reload()}
      >
        {doing === "trying" ? "Trying…" : "Reload"}
      </GhostButton>
    </div>
  );
}

export function ProfileDialog({
  initialName,
  initialColor,
  firstRun,
  signedIn = false,
  checkName,
  error,
  onSave,
  onClose,
  userId,
  renownUrl,
}: {
  initialName: string;
  initialColor: string;
  firstRun: boolean;
  /** A guest isn't offered to install the app. */
  signedIn?: boolean;
  userId?: string;
  /** Where a signed-in person without a name at Renown can set one. */
  renownUrl?: string | null;
  /** Why a name can't be taken here, such as another member holding it. */
  checkName?: (name: string) => string | null;
  /** Why the server refused the name last saved. */
  error?: string | null;
  onSave: (name: string, color: string) => void;
  onClose?: () => void;
}) {
  const [name, setName] = useState(initialName);
  const [color, setColor] = useState(initialColor);
  const [times, setTimes] = useState(clock.get);
  useUnsaved(
    name !== initialName || color !== initialColor || times !== clock.get(),
  );
  const problem =
    checkName?.(name) ?? (error && name === initialName ? error : null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || problem) return;
    clock.set(times);
    onSave(name.trim().slice(0, 64), color);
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
          <Avatar userId={userId} name={name || "?"} color={color} size={56} />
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
        <div className="mb-4">
          <span className="mb-1.5 block text-[13px] font-medium text-[var(--pc-text-2)]">
            Color
          </span>
          <Swatches value={color} onChange={setColor} />
        </div>
        {!firstRun && (
          <>
            <ClockField value={times} onChange={setTimes} />
            <MessageFields />
            {signedIn && <InstallField />}
            <ReloadField />
          </>
        )}
        {renownUrl && (
          <p className="mt-5 rounded-lg bg-[var(--pc-side)] px-3 py-2.5 text-[13.5px] leading-5 text-[var(--pc-text-2)]">
            You can set your name and picture at Renown instead. This chat then
            uses those.{" "}
            <RenownLink url={renownUrl}>Set them at Renown</RenownLink>
          </p>
        )}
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

/** Opens Renown next to the chat, which looks for changes on the way back. */
function RenownLink({ url, children }: { url: string; children: ReactNode }) {
  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer noopener"
      className="font-semibold text-[var(--pc-amber)] underline underline-offset-2"
    >
      {children}
    </a>
  );
}

function kindLabel({ kind, name }: OwnName): string {
  if (kind === "DISPLAY_NAME") return "display name";
  if (kind === "HANDLE") return "handle";
  return name.endsWith(".eth") ? "ENS name" : "username";
}

/** Which of their names at Renown someone goes by. A choice counts at once. */
function NameField({
  names,
  chosen,
  onChoose,
}: {
  names: OwnName[];
  chosen: string | null;
  onChoose: (kind: OwnName["kind"]) => Promise<void>;
}) {
  const [picked, setPicked] = useState<OwnName["kind"] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const current =
    names.find(({ kind }) => kind === picked) ??
    names.find(({ name }) => name === chosen);
  const pick = async (kind: OwnName["kind"]) => {
    setPicked(kind);
    setBusy(true);
    setError(null);
    try {
      await onChoose(kind);
    } catch (e) {
      setPicked(picked);
      setError(plainError(e, "change your name"));
    } finally {
      setBusy(false);
    }
  };
  return (
    <fieldset className="mb-5" disabled={busy}>
      <legend className="mb-1.5 text-[13px] font-medium text-[var(--pc-text-2)]">
        The name people see
      </legend>
      {names.map((option) => (
        <label
          key={option.kind}
          className="flex cursor-pointer items-baseline gap-2.5 rounded-md px-2 py-1.5 hover:bg-[var(--pc-hover)]"
        >
          <input
            type="radio"
            name="pc-name"
            checked={option === current}
            onChange={() => void pick(option.kind)}
            className="accent-[var(--pc-amber)]"
          />
          <span className="min-w-0 break-words text-[15px]">{option.name}</span>
          <span className="shrink-0 text-[13px] text-[var(--pc-text-3)]">
            {kindLabel(option)}
          </span>
        </label>
      ))}
      {error && (
        <p role="alert" className="mt-1 text-[13px] text-[var(--pc-danger)]">
          {error}
        </p>
      )}
    </fieldset>
  );
}

/** The piece of an address that tells two people of one name apart. */
const MARK = / \((?:[0-9a-f]{2}){2,20}\)$/i;

/** The profile of someone whose name comes from Renown. */
export function RenownProfileDialog({
  userId,
  name,
  color,
  names,
  chosen,
  onChoose,
  editUrl,
  onClose,
}: {
  userId: string;
  /** What they are called here. */
  name: string;
  color: string;
  /** Their names at Renown, once they are known. */
  names: OwnName[];
  /** The one of them that they go by. */
  chosen: string | null;
  onChoose: (kind: OwnName["kind"]) => Promise<void>;
  editUrl: string | null;
  onClose: () => void;
}) {
  const times = useClockChoice();
  const picture = usePicture(userId);
  return (
    <Modal title="Your profile" onClose={onClose}>
      <div className="mb-5 flex items-center gap-4">
        <Avatar userId={userId} name={name} color={color} size={72} />
        <div className="min-w-0">
          <p className="break-words text-[18px] font-semibold">{name}</p>
          <p className="font-mono text-[12px] text-[var(--pc-text-3)]">
            {shortId(userId)}
          </p>
        </div>
      </div>
      {MARK.test(name) && (
        <p className="mb-3 text-[14px] text-[var(--pc-text-2)]">
          Someone here is already called “{name.replace(MARK, "")}”, so a piece
          of your address follows your name.
        </p>
      )}
      {names.length > 1 && (
        <NameField names={names} chosen={chosen} onChoose={onChoose} />
      )}
      <p className="mb-5 text-[14px] text-[var(--pc-text-2)]">
        Your name and picture come from your Renown profile. Changes there show
        here within a few minutes.
        {picture === null && " You have no picture there yet."}
      </p>
      <ClockField value={times} onChange={clock.set} />
      <MessageFields />
      <InstallField />
      <ReloadField />
      <div className="mt-6 flex items-center justify-between gap-2">
        {editUrl ? (
          <RenownLink url={editUrl}>Edit at Renown</RenownLink>
        ) : (
          <span />
        )}
        <PrimaryButton onClick={onClose}>Done</PrimaryButton>
      </div>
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
    picture: string | null;
    memberIds: string[];
  }) => Promise<void>;
  onClose: () => void;
}) {
  const draft = usePictureDraft();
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
      : // Many scripts write vowels as marks on a letter. One without a letter,
        // as in some emoji, would be a name that nobody sees.
        (
          name
            .normalize("NFC")
            .trim()
            // In lower case it would keep its dot, as a mark on the i.
            .replace(/İ/g, "i")
            .toLowerCase()
            .replace(/\s+/g, "-")
            .match(/[\p{L}\p{N}]\p{M}*|[_-]/gu) ?? []
        ).join("");
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!slug || busy || draft.reading) return;
    setBusy(true);
    setError(null);
    try {
      await onCreate({
        name: slug,
        picture: draft.changed ? draft.picture : null,
        kind,
        categoryId: category || null,
        topic,
        private: isPrivate,
        memberIds: isPrivate ? [...invited] : [],
      });
    } catch (err) {
      setError(plainError(err, "create this channel"));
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
        : "Not set up here yet. Ask whoever looks after your workspace.",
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
        <ChannelPictureField draft={draft} busy={busy} />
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
              members={peopleAmong(state.members).filter((m) => m.id !== meId)}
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
          <PrimaryButton
            type="submit"
            disabled={!slug || busy || draft.reading}
          >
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
