/**
 * The settings of a chat server: its profile, members, channels, roles, and
 * who is let in. The Power Chat API checks every change; this only leaves out
 * what someone can't do.
 */
import { generateId } from "document-model";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import type { ChatApi, ChatFeatures, Moderation } from "../lib/api.js";
import { AVATAR_COLORS, type Me } from "../lib/identity.js";
import {
  can,
  type Channel,
  channelLevel,
  type Permission,
  type Role,
  type ServerState,
  shortId,
} from "../lib/server.js";
import { Swatches } from "./Dialogs.js";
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
  Note,
  type PageProps,
} from "./settings-parts.js";
import {
  Field,
  GhostButton,
  inputClass,
  Modal,
  PrimaryButton,
  Switch,
} from "./ui.js";

const PAGES = {
  general: "General",
  people: "People",
  channels: "Channels",
  meetings: "Meetings",
  roles: "Roles",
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
  ["MANAGE_MESSAGES", "Manage messages", "Delete others' messages, announce"],
  ["SEND_MESSAGES", "Send messages", "Write in public channels"],
  ["ADD_REACTIONS", "Add reactions", "React to messages"],
  ["CONNECT_VOICE", "Join voice rooms", "Talk, camera and screen"],
  ["MENTION_EVERYONE", "Mention everyone", "Use @everyone and @here"],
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
  onClose: () => void;
}) {
  const [page, setPage] = useState<Page>("general");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
      return true;
    } catch (e) {
      setError((e as Error).message);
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
  };
  const pages = (Object.keys(PAGES) as Page[]).filter(
    (p) =>
      (p !== "security" && p !== "meetings") ||
      (can(state, me.id, "MANAGE_SERVER") &&
        (p !== "meetings" || features?.recording)),
  );
  return (
    <Modal title="Server settings" onClose={onClose} width={860}>
      <div className="flex gap-6 max-md:flex-col! max-md:gap-3!">
        <div
          role="tablist"
          aria-label="Settings"
          className="flex w-36 shrink-0 flex-col gap-1 max-md:w-full! max-md:flex-row! max-md:overflow-x-auto!"
        >
          {pages.map((p) => (
            <button
              key={p}
              type="button"
              role="tab"
              aria-selected={p === page}
              onClick={() => {
                setPage(p);
                setError(null);
              }}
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
          {page === "security" && <Security {...props} />}
        </div>
      </div>
    </Modal>
  );
}

// ── general ───────────────────────────────────────────────────────────────

function General({
  state,
  me,
  run,
  manage,
  busy,
  fallbackName,
}: PageProps & { fallbackName: string }) {
  const canEdit = can(state, me.id, "MANAGE_SERVER");
  const [name, setName] = useState(state.name || fallbackName);
  const [description, setDescription] = useState(state.description ?? "");
  const [emoji, setEmoji] = useState(state.iconEmoji ?? "");
  const [color, setColor] = useState(state.iconColor ?? AVATAR_COLORS[3]);
  const [saved, setSaved] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const input = { name, description, iconEmoji: emoji, iconColor: color };
    setSaved(await run(() => manage([{ type: "SET_SERVER_PROFILE", input }])));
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

function ChannelKindIcon({ channel }: { channel: Channel }) {
  const Icon =
    channel.kind === "VOICE"
      ? SpeakerIcon
      : channel.kind === "ANNOUNCEMENT"
        ? MegaphoneIcon
        : HashIcon;
  return <Icon size={17} className="shrink-0 text-[var(--pc-text-3)]" />;
}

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
                    <ChannelKindIcon channel={channel} />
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

function ChannelForm({
  state,
  run,
  manage,
  busy,
  channel,
  onOpenAccess,
}: PageProps & { channel: Channel; onOpenAccess: () => void }) {
  const [name, setName] = useState(channel.name);
  const [topic, setTopic] = useState(channel.topic ?? "");
  const [category, setCategory] = useState(channel.categoryId ?? "");
  const changed =
    name.trim() !== channel.name ||
    topic.trim() !== (channel.topic ?? "") ||
    category !== (channel.categoryId ?? "");
  return (
    <div className="border-t border-[var(--pc-line)] px-3 pb-3 pt-3">
      <Field label="Name">
        <input
          className={inputClass}
          value={name}
          maxLength={100}
          onChange={(e) => setName(e.target.value)}
        />
      </Field>
      {channel.kind !== "VOICE" && (
        <Field label="Topic">
          <input
            className={inputClass}
            value={topic}
            maxLength={300}
            onChange={(e) => setTopic(e.target.value)}
          />
        </Field>
      )}
      <Field label="Category">
        <select
          className={inputClass}
          value={category}
          onChange={(e) => setCategory(e.target.value)}
        >
          {!channel.categoryId && <option value="">No category</option>}
          {state.categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </Field>
      <div className="flex flex-wrap gap-2">
        <PrimaryButton
          disabled={busy || !changed || !name.trim()}
          onClick={() =>
            void run(() =>
              manage([
                {
                  type: "UPDATE_CHANNEL",
                  input: {
                    id: channel.id,
                    name,
                    topic,
                    ...(category ? { categoryId: category } : {}),
                  },
                },
              ]),
            )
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
            <Field label="Color">
              <Swatches value={color} onChange={setColor} />
            </Field>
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
    load().catch((e: Error) => run(() => Promise.reject(e)));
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
                    : "This Switchboard doesn't check who people are, so guests can't be told apart."}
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
          <section>
            <Heading>Banned</Heading>
            {rules.bans.length === 0 ? (
              <Note>Nobody. You can ban someone under People.</Note>
            ) : (
              <ul className="space-y-1">
                {rules.bans.map((ban) => (
                  <li
                    key={ban.userId}
                    className="flex items-center gap-3 rounded-xl border border-[var(--pc-line)] px-3 py-2"
                  >
                    <span className="min-w-0 flex-1 text-[14px]">
                      <span className="font-semibold">
                        {ban.userName || "Unknown"}
                      </span>{" "}
                      <span className="font-mono text-[12px] text-[var(--pc-text-3)]">
                        {shortId(ban.userId)}
                      </span>
                      <span className="block text-[12.5px] text-[var(--pc-text-2)]">
                        {new Date(ban.bannedAt).toLocaleDateString()} by{" "}
                        {nameOf(ban.bannedBy)}
                        {ban.reason && `: ${ban.reason}`}
                      </span>
                    </span>
                    <GhostButton
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          await api.unban(serverId, me.id, ban.userId);
                          await load();
                        })
                      }
                    >
                      Unban
                    </GhostButton>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}
