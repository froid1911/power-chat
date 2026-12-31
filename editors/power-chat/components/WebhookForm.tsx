/** Making a webhook, or changing one. */
import {
  type FormEvent,
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import type { Webhook, WebhookInput, WebhookSignature } from "../lib/api.js";
import { AVATAR_COLORS } from "../lib/identity.js";
import { nameProblem } from "../lib/names.js";
import { plainError } from "../lib/plain-error.js";
import type { ServerState } from "../lib/server.js";
import { useUnsaved } from "../lib/unsaved.js";
import { PICTURE_TYPES, squarePicture } from "../lib/webhook-picture.js";
import {
  channelChoices,
  headerProblem,
  MAX_HEADER,
  MAX_NAME,
  MAX_SECRET,
  randomSecret,
  secretProblem,
  SENDERS,
} from "../lib/webhooks.js";
import { CopyButton } from "./CopyButton.js";
import { LockIcon } from "./icons.js";
import { useHeld } from "./settings-parts.js";
import { focusIt } from "./webhook-parts.js";
import {
  Avatar,
  Field,
  GhostButton,
  inputClass,
  PrimaryButton,
  Swatches,
  Switch,
} from "./ui.js";

const SIGNATURES = Object.keys(SENDERS) as WebhookSignature[];

/** Belongs to the field above it. */
export function Hint({ id, children }: { id?: string; children: ReactNode }) {
  return (
    <p
      id={id}
      className="-mt-2.5 mb-4 text-[12.5px] leading-[1.45] text-[var(--pc-text-2)]"
    >
      {children}
    </p>
  );
}

export function Problem({ id, children }: { id?: string; children: string }) {
  return (
    <p
      id={id}
      role="alert"
      className="-mt-2.5 mb-4 text-[13px] text-[var(--pc-danger)]"
    >
      {children}
    </p>
  );
}

export function WebhookForm({
  state,
  webhook,
  busy,
  onSave,
  onCancel,
}: {
  state: ServerState;
  /** Null for a new one. */
  webhook: Webhook | null;
  busy: boolean;
  /** `needsSecret`: its service still has to say its secret. */
  onSave: (input: WebhookInput, needsSecret: boolean) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(webhook?.name ?? "");
  const [picture, setPicture] = useState(webhook?.picture ?? null);
  const [color, setColor] = useState(webhook?.color ?? AVATAR_COLORS[4]);
  const groups = channelChoices(state);
  const channels = groups.flatMap((group) => group.channels);
  const [channelId, setChannelId] = useState(
    // One that is gone has to be replaced by whoever saves.
    webhook
      ? (channels.find((c) => c.id === webhook.channelId)?.id ?? "")
      : (channels.at(0)?.id ?? ""),
  );
  const [signature, setSignature] = useState<WebhookSignature>(
    webhook?.signature ?? "NONE",
  );
  const [header, setHeader] = useState(webhook?.signatureHeader ?? "");
  const [secret, setSecret] = useState("");
  const [mentions, setMentions] = useState(webhook?.mentions ?? false);
  /** How often it was sent with something missing. */
  const [tried, setTried] = useState(0);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (tried)
      form.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus();
  }, [tried]);
  // Nothing here is kept anywhere else.
  useUnsaved(true);
  const filled = JSON.stringify([
    name,
    picture,
    color,
    channelId,
    signature,
    header,
    secret,
    mentions,
  ]);
  const [before] = useState(filled);
  useHeld(filled !== before);
  const ids = useId();

  const sender = SENDERS[signature];
  const keeps = !!webhook?.hasSecret && webhook.signature === signature;
  /** It may be left out: it is set already, or its service makes it later. */
  const optional = keeps || !!sender.later;
  const takenName = nameProblem(state.members, null, name, webhook?.name);
  const badSecret =
    sender.secret === null || (!secret && optional)
      ? null
      : secretProblem(secret);
  const badHeader = sender.header ? headerProblem(header.trim()) : null;
  const channel = channels.find((c) => c.id === channelId);

  const choose = (next: WebhookSignature) => {
    setSignature(next);
    setSecret("");
    setHeader(
      webhook?.signature === next
        ? (webhook.signatureHeader ?? "")
        : (SENDERS[next].header ?? ""),
    );
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!name.trim() || takenName || badSecret || badHeader || !channel) {
      setTried(tried + 1);
      return;
    }
    const later = sender.secret !== null && !secret && !keeps;
    onSave(
      {
        name: name.trim(),
        color,
        picture,
        channelId: channel.id,
        signature,
        signatureHeader: sender.header ? header.trim() || null : null,
        // Until its service has said its own, one that nobody knows: the
        // address alone doesn't open the channel meanwhile.
        secret: later ? randomSecret() : secret || null,
        mentions,
      },
      later,
    );
  };
  return (
    <form ref={form} onSubmit={submit} className="max-w-md">
      <h3
        ref={focusIt}
        tabIndex={-1}
        className="mb-3 text-[15px] font-semibold outline-none!"
      >
        {webhook ? "Change the webhook" : "A new webhook"}
      </h3>
      <Field label="Name">
        <input
          className={inputClass}
          value={name}
          maxLength={MAX_NAME}
          placeholder="GitHub"
          autoComplete="off"
          aria-invalid={takenName || (tried && !name.trim()) ? true : undefined}
          aria-describedby={`${ids}-name`}
          onChange={(e) => setName(e.target.value)}
        />
      </Field>
      {takenName ? (
        <Problem
          id={`${ids}-name`}
        >{`${takenName} Pick another name.`}</Problem>
      ) : tried && !name.trim() ? (
        <Problem id={`${ids}-name`}>Give it a name.</Problem>
      ) : (
        <Hint id={`${ids}-name`}>Shown beside its messages.</Hint>
      )}
      <PictureField
        name={name}
        color={color}
        picture={picture}
        onChange={setPicture}
      />
      <div className="mb-4">
        <span className="mb-1.5 block text-[13px] font-medium text-[var(--pc-text-2)]">
          Color
        </span>
        <Swatches value={color} onChange={setColor} />
      </div>
      <Field label="Channel">
        <select
          className={inputClass}
          value={channelId}
          aria-invalid={tried && !channel ? true : undefined}
          aria-describedby={`${ids}-channel`}
          onChange={(e) => setChannelId(e.target.value)}
        >
          {!channel && <option value="">Choose a channel</option>}
          {groups.map((group) => {
            const options = group.channels.map((c) => (
              <option key={c.id} value={c.id}>
                {c.private ? `🔒 ${c.name} (private)` : `# ${c.name}`}
              </option>
            ));
            return group.id ? (
              <optgroup key={group.id} label={group.name}>
                {options}
              </optgroup>
            ) : (
              options
            );
          })}
        </select>
      </Field>
      {tried && !channel ? (
        <Problem id={`${ids}-channel`}>Choose a channel.</Problem>
      ) : (
        channel?.private && (
          <Hint id={`${ids}-channel`}>
            <LockIcon size={13} className="mr-1 inline align-[-2px]" />
            Only people with access to {channel.name} see what it writes.
          </Hint>
        )
      )}
      <Field label="Who sends">
        <select
          className={inputClass}
          value={signature}
          aria-describedby={`${ids}-sender`}
          onChange={(e) => choose(e.target.value as WebhookSignature)}
        >
          {SIGNATURES.map((s) => (
            <option key={s} value={s}>
              {SENDERS[s].label}
            </option>
          ))}
        </select>
      </Field>
      <Hint id={`${ids}-sender`}>{sender.hint}</Hint>
      {sender.secret !== null && (
        <SecretField
          key={signature}
          label={sender.secret}
          makes={!!sender.makes}
          hint={
            keeps
              ? "One is set, and can't be shown again. Leave this empty to keep it."
              : sender.later
                ? "Does the service show it only once it has the address? Leave this empty, and put it in here later. Nobody can write until then."
                : "Enter the same one at the service."
          }
          value={secret}
          problem={secret || tried ? badSecret : null}
          onChange={setSecret}
        />
      )}
      {sender.header && (
        <>
          <Field label="Header">
            <input
              className={inputClass}
              value={header}
              maxLength={MAX_HEADER}
              autoComplete="off"
              spellCheck={false}
              aria-invalid={badHeader ? true : undefined}
              aria-describedby={`${ids}-header`}
              onChange={(e) => setHeader(e.target.value)}
            />
          </Field>
          {badHeader ? (
            <Problem id={`${ids}-header`}>{badHeader}</Problem>
          ) : (
            <Hint id={`${ids}-header`}>
              Where the service puts it. Its documentation says the name.
            </Hint>
          )}
        </>
      )}
      <div className="mb-5 flex items-center justify-between gap-4">
        <div className="min-w-0">
          <p className="text-[14px] font-medium">May notify people</p>
          <p className="text-[12.5px] leading-[1.45] text-[var(--pc-text-2)]">
            @names and @here in its messages then notify people, as when a
            person writes them.
          </p>
        </div>
        <Switch
          label="May notify people"
          checked={mentions}
          onChange={setMentions}
        />
      </div>
      <div className="flex flex-wrap gap-2">
        <PrimaryButton type="submit" disabled={busy}>
          {busy ? "Saving…" : webhook ? "Save changes" : "Make the webhook"}
        </PrimaryButton>
        <GhostButton onClick={onCancel}>Cancel</GhostButton>
      </div>
    </form>
  );
}

export function PictureField({
  name,
  color,
  picture,
  onChange,
}: {
  name: string;
  color: string;
  picture: string | null;
  onChange: (picture: string | null) => void;
}) {
  const [problem, setProblem] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const take = async (chosen: File | undefined) => {
    if (!chosen) return;
    setProblem(null);
    try {
      onChange(await squarePicture(chosen));
    } catch (e) {
      setProblem(plainError(e, "use this picture"));
    }
  };
  return (
    <div className="mb-4">
      <div className="flex items-center gap-3">
        <Avatar
          name={name.trim() || "?"}
          color={color}
          picture={picture}
          size={56}
        />
        <input
          ref={file}
          type="file"
          accept={PICTURE_TYPES}
          hidden
          onChange={(e) => {
            void take(e.target.files?.[0]);
            // The same file again counts as chosen, too.
            e.target.value = "";
          }}
        />
        <span className="flex min-w-0 flex-1 flex-wrap">
          <GhostButton
            ref={button}
            className="px-3! pointer-coarse:min-h-11"
            onClick={() => file.current?.click()}
          >
            {picture ? "Another picture" : "Choose a picture"}
          </GhostButton>
          {picture && (
            <GhostButton
              className="px-3! pointer-coarse:min-h-11"
              aria-label="Remove the picture"
              onClick={() => {
                onChange(null);
                button.current?.focus();
              }}
            >
              Remove
            </GhostButton>
          )}
        </span>
      </div>
      {problem && (
        <p role="alert" className="mt-2 text-[13px] text-[var(--pc-danger)]">
          {problem}
        </p>
      )}
    </div>
  );
}

export function SecretField({
  label,
  what = label.toLowerCase(),
  makes,
  hint,
  longest = MAX_SECRET,
  value,
  problem,
  onChange,
}: {
  label: string;
  /** What its buttons call it. */
  what?: string;
  makes: boolean;
  hint: ReactNode;
  /** How many characters it can have. */
  longest?: number;
  value: string;
  problem: string | null;
  onChange: (secret: string) => void;
}) {
  const [shown, setShown] = useState(false);
  const [made, setMade] = useState(false);
  const id = useId();
  return (
    <>
      <Field label={label}>
        {/* No password field: the browser would offer to keep it. */}
        <input
          className={`${inputClass} font-[family-name:var(--pc-mono)] ${shown ? "" : "[-webkit-text-security:disc]"}`}
          value={value}
          maxLength={longest}
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          aria-invalid={problem ? true : undefined}
          aria-describedby={id}
          onChange={(e) => {
            setMade(false);
            onChange(e.target.value);
          }}
        />
      </Field>
      <div className="-mt-3 mb-4 flex flex-wrap items-center gap-1">
        {makes && (
          <GhostButton
            className="px-3! py-1.5! pointer-coarse:min-h-11"
            onClick={() => {
              onChange(randomSecret());
              setMade(true);
              setShown(true);
            }}
          >
            Make one
          </GhostButton>
        )}
        {value && (
          <GhostButton
            className="px-3! py-1.5! pointer-coarse:min-h-11"
            aria-label={`${shown ? "Hide" : "Show"} the ${what}`}
            onClick={() => setShown(!shown)}
          >
            {shown ? "Hide" : "Show"}
          </GhostButton>
        )}
        {value && <CopyButton text={value} describe={`Copy the ${what}`} />}
      </div>
      {problem ? (
        <Problem id={id}>{problem}</Problem>
      ) : (
        <Hint id={id}>
          {made
            ? "Copy it now and enter it at the service. Once saved, it can't be shown again."
            : hint}
        </Hint>
      )}
    </>
  );
}
