/**
 * The settings of a chat server: its profile, members, channels, roles, and
 * who is let in. The Power Chat API checks every change; this only leaves out
 * what someone can't do.
 */
import { generateId } from "document-model";
import {
  type FormEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { usePictureDraft } from "../lib/channel-pictures.js";
import type { ChatApi, ChatFeatures, Moderation } from "../lib/api.js";
import type { BotReturn } from "../lib/bot-login.js";
import { AVATAR_COLORS, type Me } from "../lib/identity.js";
import { plainError } from "../lib/plain-error.js";
import {
  can,
  type Channel,
  channelLevel,
  type Permission,
  type Role,
  type ServerState,
  shortId,
} from "../lib/server.js";
import { BanList } from "./BanList.js";
import { BotSettings } from "./BotSettings.js";
import { ChannelIcon } from "./ChannelIcon.js";
import { ChannelPictureField } from "./ChannelPictureField.js";
import {
  HashIcon,
  LockIcon,
  MegaphoneIcon,
  PlusIcon,
  SpeakerIcon,
} from "./icons.js";
import { MeetingsSettings } from "./MeetingsSettings.js";
import { People } from "./People.js";
import {
  type Action,
  Confirm,
  countOf,
  Heading,
  LeaveProvider,
  Note,
  type PageProps,
  Tabs,
  useLeave,
  useLeaving,
} from "./settings-parts.js";
import {
  Field,
  GhostButton,
  inputClass,
  Modal,
  PrimaryButton,
  Swatches,
  Switch,
} from "./ui.js";
import { WebhookSettings } from "./WebhookSettings.js";

const PAGES = {
  general: "General",
  people: "People",
  channels: "Channels",
  meetings: "Meetings",
  roles: "Roles",
  webhooks: "Bots & webhooks",
  security: "Security",
};
type Page = keyof typeof PAGES;

const PERMISSIONS: Array<[Permission, string, string]> = [
  ["ADMINISTRATOR", "Administrator", "May do everything below, everywhere"],
  ["MANAGE_SERVER", "Manage server", "Name and icon, remove and ban members"],
  [
    "MANAGE_CHANNELS",
    "Manage channels",
    "Create, change and see every channel",
  ],
  ["MANAGE_ROLES", "Manage roles", "Change roles and who holds them"],
  [
    "MANAGE_MESSAGES",
    "Manage messages",
    "Delete others' messages, pin, announce",
  ],
  ["SEND_MESSAGES", "Send messages", "Write in public channels"],
  ["ADD_REACTIONS", "Add reactions", "React to messages"],
  ["CONNECT_VOICE", "Join voice rooms", "Talk, camera and screen"],
  [
    "MENTION_EVERYONE",
    "Mention everyone",
    "Notify everyone in a channel with @here",
  ],
];

export function ServerSettings({
  state,
  fallbackName,
  me,
  api,
  serverId,
  driveId,
  checksIdentity,
  features,
  onManage,
  onOpenAccess,
  onAddChannel,
  onOpenMessage,
  first = "general",
  back,
  onClose,
}: {
  state: ServerState;
  fallbackName: string;
  me: Me;
  api: ChatApi;
  serverId: string;
  driveId: string | null;
  /** False on an open Switchboard, which believes any id. */
  checksIdentity: boolean;
  features: ChatFeatures | null;
  onManage: (actions: Action[]) => Promise<void>;
  /** Opens who may use a private channel. */
  onOpenAccess: (channel: Channel) => void;
  onAddChannel: () => void;
  onOpenMessage: (channelId: string, messageId: string) => void;
  /** The page it opens on. */
  first?: Page;
  /** Back from signing in with OpenRouter for a bot: it opens there. */
  back: BotReturn | null;
  onClose: () => void;
}) {
  const [wanted, setPage] = useState<Page>(back ? "webhooks" : first);
  const leaving = useLeaving();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback<PageProps["run"]>(async (work, what) => {
    setBusy(true);
    setError(null);
    try {
      await work();
      return true;
    } catch (e) {
      setError(plainError(e, what));
      return false;
    } finally {
      setBusy(false);
    }
  }, []);
  const props: PageProps = {
    state,
    me,
    api,
    serverId,
    driveId,
    run,
    manage: onManage,
    busy,
    openMessage: onOpenMessage,
  };
  const alert = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    // Above a long page, it may be out of sight of the button that failed.
    if (error) alert.current?.scrollIntoView({ block: "nearest" });
  }, [error]);
  const had = useRef<Element | null>(null);
  useLayoutEffect(() => {
    // A button that is off while work runs loses the keyboard: it gets it back.
    if (busy) had.current = document.activeElement;
    else if (
      document.activeElement === document.body &&
      had.current instanceof HTMLElement &&
      had.current.isConnected
    )
      had.current.focus({ preventScroll: true });
  }, [busy]);
  const pages = (Object.keys(PAGES) as Page[]).filter((p) => {
    if (p === "webhooks")
      return (
        can(state, me.id, "ADMINISTRATOR") &&
        (features?.webhooks || features?.bots)
      );
    return (
      (p !== "security" && p !== "meetings") ||
      (can(state, me.id, "MANAGE_SERVER") &&
        (p !== "meetings" || features?.recording))
    );
  });
  // Someone may lose a role while its page is open.
  const page = pages.includes(wanted) ? wanted : "general";
  return (
    <LeaveProvider value={leaving.value}>
      <Modal
        title="Server settings"
        // While it asks, going back answers that and doesn't close this.
        onClose={leaving.question ? undefined : () => leaving.leave(onClose)}
        width={page === "webhooks" && features?.bots ? 1120 : 860}
      >
        <div className="flex gap-6 max-md:flex-col! max-md:gap-3!">
          <div
            role="tablist"
            aria-label="Settings"
            className="flex w-36 shrink-0 flex-col gap-1 max-md:w-full! max-md:flex-row! max-md:flex-wrap!"
          >
            {pages.map((p) => (
              <button
                key={p}
                type="button"
                role="tab"
                aria-selected={p === page}
                onClick={() =>
                  leaving.leave(() => {
                    setPage(p);
                    setError(null);
                  })
                }
                className={`shrink-0 rounded-md px-3 py-2 text-left text-[14.5px] font-medium ${
                  p === page
                    ? "bg-[var(--pc-raised)] text-[var(--pc-text)]"
                    : "text-[var(--pc-text-2)] hover:bg-[var(--pc-hover)]"
                }`}
              >
                {PAGES[p]}
              </button>
            ))}
          </div>
          <div
            role="tabpanel"
            aria-label={PAGES[page]}
            className="min-h-[440px] min-w-0 flex-1 max-md:min-h-0!"
          >
            {error && (
              <p
                ref={alert}
                role="alert"
                className="mb-3 rounded-lg bg-[var(--pc-danger)]/15 px-3 py-2 text-[13.5px] text-[var(--pc-danger)]"
              >
                {error}
              </p>
            )}
            {page === "general" && (
              <General {...props} fallbackName={fallbackName} />
            )}
            {page === "people" && (
              <People {...props} checksIdentity={checksIdentity} />
            )}
            {page === "channels" && (
              <Channels
                {...props}
                onOpenAccess={onOpenAccess}
                onAddChannel={onAddChannel}
              />
            )}
            {page === "meetings" && (
              <MeetingsSettings
                {...props}
                summarizedBy={features?.summarizedBy ?? null}
              />
            )}
            {page === "roles" && <Roles {...props} />}
            {page === "webhooks" &&
              (features && (features.bots || features.outgoingWebhooks) ? (
                <BotsAndWebhooks {...props} features={features} back={back} />
              ) : (
                <WebhookSettings {...props} />
              ))}
            {page === "security" && <Security {...props} />}
          </div>
        </div>
      </Modal>
      {leaving.question}
    </LeaveProvider>
  );
}

// ── bots & webhooks ───────────────────────────────────────────────────────

const WRITERS = { bots: "Bots", webhooks: "Webhooks" };

function BotsAndWebhooks({
  features,
  back,
  ...props
}: PageProps & { features: ChatFeatures; back: BotReturn | null }) {
  const [tab, setTab] = useState<keyof typeof WRITERS>("bots");
  const leave = useLeave();
  return (
    <>
      {features.webhooks && (
        <Tabs
          label="Bots and webhooks"
          tabs={WRITERS}
          value={tab}
          onChange={(next) => leave(() => setTab(next))}
        />
      )}
      {tab === "bots" ? (
        <BotSettings
          {...props}
          back={back}
          hasAi={features.bots === true}
          keepsKeys={features.botKeys !== false}
          readsApps={features.botApps === true}
          hasJobs={features.botJobs === true}
        />
      ) : (
        <WebhookSettings
          {...props}
          onBots={features.outgoingWebhooks ? () => setTab("bots") : undefined}
        />
      )}
    </>
  );
}

// ── general ───────────────────────────────────────────────────────────────

/**
 * What is typed into a form. All else in it follows the server, so that saving
 * puts nothing back that someone else changed meanwhile.
 */
function useChanges<T extends Record<string, string>>(now: T) {
  const [{ seen, values }, setForm] = useState({ seen: now, values: now });
  const isOwn = (field: string) => values[field].trim() !== seen[field].trim();
  const pick = (from: T, is: (field: string) => boolean) =>
    Object.fromEntries(
      Object.entries(from).filter(([field]) => is(field)),
    ) as Partial<T>;
  const isNews = (field: string) => now[field] !== seen[field];
  if (Object.keys(now).some(isNews)) {
    const news = pick(now, (field) => isNews(field) && !isOwn(field));
    setForm({ seen: now, values: { ...values, ...news } });
  }
  return {
    values,
    changes: pick(values, isOwn),
    change: (part: Partial<T>) =>
      setForm((form) => ({ ...form, values: { ...form.values, ...part } })),
  };
}

/**
 * One emoji or a few letters. An emoji can be of many parts, and is another
 * one without the last of them.
 */
function iconFrom(text: string): string {
  if (text.length <= 4) return text;
  let icon = "";
  for (const { segment } of new Intl.Segmenter().segment(text)) {
    if (icon && icon.length + segment.length > 4) break;
    icon += segment;
  }
  return icon;
}

function General({
  state,
  me,
  run,
  manage,
  busy,
  fallbackName,
}: PageProps & { fallbackName: string }) {
  const canEdit = can(state, me.id, "MANAGE_SERVER");
  const { values, changes, change } = useChanges({
    name: state.name || fallbackName,
    description: state.description ?? "",
    iconEmoji: state.iconEmoji ?? "",
    iconColor: state.iconColor ?? AVATAR_COLORS[3],
  });
  const { name, description, iconEmoji, iconColor } = values;
  const [saved, setSaved] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaved(
      await run(async () => {
        if (Object.keys(changes).length > 0)
          await manage([{ type: "SET_SERVER_PROFILE", input: changes }]);
      }),
    );
  };
  return (
    <form
      onSubmit={(e) => void submit(e)}
      onChange={() => setSaved(false)}
      className="max-w-md"
    >
      <fieldset disabled={!canEdit}>
        <Field label="Name">
          <input
            className={inputClass}
            value={name}
            maxLength={100}
            onChange={(e) => change({ name: e.target.value })}
          />
        </Field>
        <Field label="Description">
          <textarea
            className={`${inputClass} resize-none`}
            rows={2}
            value={description}
            maxLength={300}
            onChange={(e) => change({ description: e.target.value })}
          />
        </Field>
        <div className="flex gap-4">
          <Field label="Icon emoji">
            <input
              className={`${inputClass} w-20 text-center text-[20px]`}
              value={iconEmoji}
              onChange={(e) => change({ iconEmoji: iconFrom(e.target.value) })}
            />
          </Field>
          <div className="mb-4">
            <span className="mb-1.5 block text-[13px] font-medium text-[var(--pc-text-2)]">
              Icon color
            </span>
            <Swatches
              value={iconColor}
              onChange={(color) => {
                change({ iconColor: color });
                // The form hears nothing of a button.
                setSaved(false);
              }}
            />
          </div>
        </div>
      </fieldset>
      <Note>
        {countOf(state.members.length, "member")},{" "}
        {countOf(state.channels.length, "channel")},{" "}
        {countOf(state.roles.length, "role")}.
        {!canEdit && " You need the Manage server permission to change these."}
      </Note>
      {canEdit && (
        <PrimaryButton type="submit" disabled={busy || !name.trim()}>
          {busy ? "Saving…" : saved ? "Saved" : "Save changes"}
        </PrimaryButton>
      )}
    </form>
  );
}

// ── members ───────────────────────────────────────────────────────────────

// ── channels ──────────────────────────────────────────────────────────────

function Channels({
  onOpenAccess,
  onAddChannel,
  ...props
}: PageProps & {
  onOpenAccess: (channel: Channel) => void;
  onAddChannel: () => void;
}) {
  const { state, me, run, manage, busy } = props;
  const all = can(state, me.id, "MANAGE_CHANNELS");
  const mine = state.channels.filter(
    (c) => channelLevel(state, me.id, c) === "ADMIN",
  );
  const [open, setOpen] = useState<string | null>(null);
  const [category, setCategory] = useState("");
  const groups = [
    { id: null as string | null, name: "No category" },
    ...state.categories,
  ].map((group) => ({
    ...group,
    channels: mine.filter((c) => (c.categoryId ?? null) === group.id),
  }));
  if (!all && mine.length === 0) {
    return <Note>You don't manage any channel here.</Note>;
  }
  return (
    <>
      {all && (
        <div className="mb-4 flex flex-wrap gap-2">
          <PrimaryButton onClick={onAddChannel}>Create a channel</PrimaryButton>
          <form
            className="flex min-w-0 flex-1 gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              const name = category.trim();
              if (!name) return;
              void run(() =>
                manage([
                  { type: "ADD_CATEGORY", input: { id: generateId(), name } },
                ]),
              ).then((ok) => ok && setCategory(""));
            }}
          >
            <input
              className={`${inputClass} min-w-32`}
              value={category}
              maxLength={100}
              onChange={(e) => setCategory(e.target.value)}
              placeholder="New category"
              aria-label="New category"
            />
            <GhostButton type="submit" disabled={busy || !category.trim()}>
              Add
            </GhostButton>
          </form>
        </div>
      )}
      {groups
        .filter((g) => g.channels.length > 0 || (all && g.id))
        .map((group) => (
          <section key={group.id ?? "none"} className="mb-4">
            {group.id && all ? (
              <CategoryRow
                key={group.name}
                {...props}
                id={group.id}
                name={group.name}
              />
            ) : (
              <Heading>{group.name}</Heading>
            )}
            <ul className="space-y-1">
              {group.channels.map((channel) => (
                <li
                  key={channel.id}
                  className="rounded-xl border border-[var(--pc-line)]"
                >
                  <button
                    type="button"
                    aria-expanded={open === channel.id}
                    onClick={() =>
                      setOpen(open === channel.id ? null : channel.id)
                    }
                    className="flex w-full items-center gap-2 px-3 py-2 text-left text-[14.5px]"
                  >
                    <span className="shrink-0 text-[var(--pc-text-3)]">
                      <ChannelIcon
                        channel={channel}
                        size={17}
                        fallback={
                          channel.kind === "VOICE"
                            ? SpeakerIcon
                            : channel.kind === "ANNOUNCEMENT"
                              ? MegaphoneIcon
                              : HashIcon
                        }
                      />
                    </span>
                    <span className="min-w-0 flex-1 truncate">
                      {channel.name}
                    </span>
                    {channel.private && (
                      <span className="flex items-center gap-1 text-[12.5px] text-[var(--pc-text-3)]">
                        <LockIcon size={13} /> {channel.access?.length ?? 0}
                      </span>
                    )}
                  </button>
                  {open === channel.id && (
                    <ChannelForm
                      {...props}
                      channel={channel}
                      onOpenAccess={() => onOpenAccess(channel)}
                    />
                  )}
                </li>
              ))}
            </ul>
          </section>
        ))}
    </>
  );
}

function CategoryRow({
  run,
  manage,
  busy,
  id,
  name: current,
}: PageProps & { id: string; name: string }) {
  const [name, setName] = useState(current);
  return (
    <div className="mb-1.5 flex flex-wrap items-center gap-2">
      <input
        className={`${inputClass} min-w-32 flex-1 py-1.5! font-semibold`}
        value={name}
        maxLength={100}
        aria-label={`Name of the category ${current}`}
        onChange={(e) => setName(e.target.value)}
      />
      {name.trim() !== current && (
        <GhostButton
          disabled={busy || !name.trim()}
          onClick={() =>
            void run(() =>
              manage([{ type: "RENAME_CATEGORY", input: { id, name } }]),
            )
          }
        >
          Rename
        </GhostButton>
      )}
      <Confirm
        label="Delete"
        confirm="Delete the category"
        busy={busy}
        question="Its channels stay, without a category."
        onConfirm={() =>
          void run(() => manage([{ type: "REMOVE_CATEGORY", input: { id } }]))
        }
      />
    </div>
  );
}

/**
 * What saves a channel. The model has no way to take one out of its category,
 * but one whose category is deleted has none: so it goes through a new one.
 */
function savingChannel(id: string, changes: { categoryId?: string }) {
  const update = (input: object) => ({
    type: "UPDATE_CHANNEL",
    input: { id, ...changes, ...input },
  });
  if (changes.categoryId !== "") return [update({})];
  const between = generateId();
  return [
    { type: "ADD_CATEGORY", input: { id: between, name: "No category" } },
    update({ categoryId: between }),
    { type: "REMOVE_CATEGORY", input: { id: between } },
  ];
}

function ChannelForm({
  state,
  me,
  run,
  manage,
  busy,
  channel,
  onOpenAccess,
}: PageProps & { channel: Channel; onOpenAccess: () => void }) {
  const draft = usePictureDraft(channel.id);
  const { values, changes, change } = useChanges({
    name: channel.name,
    topic: channel.topic ?? "",
    categoryId: channel.categoryId ?? "",
  });
  const { name, topic, categoryId } = values;
  const changed = Object.keys(changes).length > 0;
  return (
    <div className="border-t border-[var(--pc-line)] px-3 pb-3 pt-3">
      <ChannelPictureField draft={draft} busy={busy} />
      <Field label="Name">
        <input
          className={inputClass}
          value={name}
          maxLength={100}
          onChange={(e) => change({ name: e.target.value })}
        />
      </Field>
      {channel.kind !== "VOICE" && (
        <Field label="Topic">
          <input
            className={inputClass}
            value={topic}
            maxLength={300}
            onChange={(e) => change({ topic: e.target.value })}
          />
        </Field>
      )}
      <Field label="Category">
        <select
          className={inputClass}
          value={categoryId}
          onChange={(e) => change({ categoryId: e.target.value })}
        >
          {(!channel.categoryId || can(state, me.id, "MANAGE_CHANNELS")) && (
            <option value="">No category</option>
          )}
          {state.categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </Field>
      <div className="flex flex-wrap gap-2">
        <PrimaryButton
          disabled={
            busy ||
            draft.reading ||
            (!changed && !draft.changed) ||
            !name.trim()
          }
          onClick={() =>
            void run(async () => {
              if (changed) await manage(savingChannel(channel.id, changes));
              if (draft.changed && draft.pictures) {
                await draft.pictures.save(channel.id, draft.picture);
                draft.setDraft(undefined);
              }
            })
          }
        >
          Save
        </PrimaryButton>
        <GhostButton onClick={onOpenAccess}>Who has access</GhostButton>
        <Confirm
          label="Delete"
          confirm="Delete the channel"
          busy={busy}
          question={`Nobody can open ${channel.name} or read its messages in the chat any more. This can't be undone here.`}
          onConfirm={() =>
            void run(() =>
              manage([{ type: "REMOVE_CHANNEL", input: { id: channel.id } }]),
            )
          }
        />
      </div>
    </div>
  );
}

// ── roles ─────────────────────────────────────────────────────────────────

function Roles(props: PageProps) {
  const { state, me, run, manage, busy } = props;
  const editable = can(state, me.id, "MANAGE_ROLES");
  const [open, setOpen] = useState<string | null>(null);
  return (
    <>
      <Note>
        Everyone has the permissions of @everyone. A role adds more; someone
        with several has them all.
      </Note>
      <ul className="mb-3 space-y-1">
        {state.roles.map((role) => (
          <li
            key={role.id}
            className="rounded-xl border border-[var(--pc-line)]"
          >
            <button
              type="button"
              aria-expanded={open === role.id}
              onClick={() => setOpen(open === role.id ? null : role.id)}
              className="flex w-full items-center gap-2.5 px-3 py-2.5 text-left text-[14.5px] font-semibold"
            >
              <span
                className="h-3 w-3 rounded-full"
                style={{ background: role.color }}
              />
              <span className="min-w-0 flex-1 truncate">{role.name}</span>
              <span className="text-[12.5px] font-normal text-[var(--pc-text-3)]">
                {countOf(
                  role.id === "everyone"
                    ? state.members.length
                    : state.members.filter((m) => m.roleIds.includes(role.id))
                        .length,
                  "member",
                )}
              </span>
            </button>
            {open === role.id && (
              <RoleForm
                key={JSON.stringify(role)}
                {...props}
                role={role}
                editable={
                  editable &&
                  role.permissions.every((p) => can(state, me.id, p))
                }
              />
            )}
          </li>
        ))}
      </ul>
      {editable && (
        <GhostButton
          disabled={busy}
          onClick={() => {
            const id = generateId();
            void run(() =>
              manage([
                {
                  type: "ADD_ROLE",
                  input: {
                    id,
                    name: "New role",
                    color: AVATAR_COLORS[4],
                    permissions: [],
                    hoist: false,
                  },
                },
              ]),
            ).then((ok) => ok && setOpen(id));
          }}
        >
          <span className="flex items-center gap-1.5">
            <PlusIcon size={16} /> Add a role
          </span>
        </GhostButton>
      )}
    </>
  );
}

function RoleForm({
  state,
  me,
  run,
  manage,
  busy,
  role,
  editable,
}: PageProps & { role: Role; editable: boolean }) {
  const everyone = role.id === "everyone";
  const [name, setName] = useState(role.name);
  const [color, setColor] = useState(role.color);
  const [hoist, setHoist] = useState(role.hoist);
  const [permissions, setPermissions] = useState(new Set(role.permissions));
  return (
    <div className="border-t border-[var(--pc-line)] px-3 pb-3 pt-3">
      {!editable && (
        <Note>You can only change roles whose permissions you have.</Note>
      )}
      <fieldset disabled={!editable}>
        {!everyone && (
          <>
            <Field label="Name">
              <input
                className={inputClass}
                value={name}
                maxLength={100}
                onChange={(e) => setName(e.target.value)}
              />
            </Field>
            <div className="mb-4">
              <span className="mb-1.5 block text-[13px] font-medium text-[var(--pc-text-2)]">
                Color
              </span>
              <Swatches value={color} onChange={setColor} />
            </div>
            <div className="mb-3 flex items-center justify-between gap-3 text-[14px]">
              Show these members in a group of their own
              <Switch
                label="Show these members in a group of their own"
                checked={hoist}
                disabled={!editable}
                onChange={setHoist}
              />
            </div>
          </>
        )}
        <div className="mb-4 space-y-2.5">
          {PERMISSIONS.map(([permission, label, hint]) => (
            <div
              key={permission}
              className="flex items-center justify-between gap-3"
            >
              <span>
                <span className="block text-[14px] font-medium">{label}</span>
                <span className="block text-[12.5px] text-[var(--pc-text-3)]">
                  {hint}
                </span>
              </span>
              <Switch
                label={label}
                checked={permissions.has(permission)}
                disabled={!editable || !can(state, me.id, permission)}
                onChange={(on) => {
                  const next = new Set(permissions);
                  if (on) next.add(permission);
                  else next.delete(permission);
                  setPermissions(next);
                }}
              />
            </div>
          ))}
        </div>
      </fieldset>
      {editable && (
        <div className="flex flex-wrap gap-2">
          <PrimaryButton
            disabled={busy || !name.trim()}
            onClick={() =>
              void run(() =>
                manage([
                  {
                    type: "UPDATE_ROLE",
                    input: {
                      id: role.id,
                      permissions: [...permissions],
                      ...(everyone ? {} : { name, color, hoist }),
                    },
                  },
                ]),
              )
            }
          >
            Save
          </PrimaryButton>
          {!everyone && (
            <Confirm
              label="Delete"
              confirm="Delete the role"
              busy={busy}
              question="Whoever holds it loses its permissions."
              onConfirm={() =>
                void run(() =>
                  manage([{ type: "REMOVE_ROLE", input: { id: role.id } }]),
                )
              }
            />
          )}
        </div>
      )}
    </div>
  );
}

// ── security ──────────────────────────────────────────────────────────────

function Security(props: PageProps) {
  const { state, me, api, serverId, run, busy } = props;
  const [rules, setRules] = useState<Moderation | null>(null);
  const load = useCallback(
    () => api.moderation(serverId, me.id).then(setRules),
    [api, serverId, me.id],
  );
  useEffect(() => {
    // Through `run`, so that the reason shows.
    load().catch((e: Error) => run(() => Promise.reject(e), "load this page"));
  }, [run, load]);
  const nameOf = (id: string) =>
    state.members.find((m) => m.id === id)?.name ?? shortId(id);
  return (
    <div className="space-y-6">
      {rules && (
        <>
          <section>
            <div className="flex items-start justify-between gap-4">
              <div>
                <Heading>Let guests in</Heading>
                <Note>
                  {rules.checksIdentity
                    ? "Guests aren't signed in with Renown, so nobody knows who they really are. Turned off, only signed-in people can use this chat."
                    : "Your workspace doesn't check who people are, so guests can't be told apart."}
                </Note>
              </div>
              <Switch
                label="Let guests in"
                checked={rules.guests}
                disabled={busy || !rules.checksIdentity}
                onChange={(allowed) =>
                  void run(async () => {
                    await api.allowGuests(serverId, me.id, allowed);
                    await load();
                  })
                }
              />
            </div>
          </section>
          <BanList
            api={api}
            serverId={serverId}
            meId={me.id}
            bans={rules.bans}
            nameOf={nameOf}
            busy={busy}
            onChange={(work) =>
              void run(async () => {
                await work();
                await load();
              })
            }
          />
        </>
      )}
    </div>
  );
}
