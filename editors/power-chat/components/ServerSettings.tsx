/**
 * The settings of a chat server: its profile, members, channels, roles, and
 * who is let in. The Power Chat API checks every change; this only leaves out
 * what someone can't do.
 */
import { generateId } from "document-model";
import {
  type FormEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useState,
} from "react";
import type {
  AccessLevel,
  ChatApi,
  DriveAccess,
  Moderation,
} from "../lib/api.js";
import { AVATAR_COLORS, type Me } from "../lib/identity.js";
import {
  can,
  type Channel,
  channelLevel,
  type Member,
  outranks,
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
import {
  Avatar,
  DangerButton,
  Field,
  GhostButton,
  inputClass,
  Modal,
  PrimaryButton,
  Switch,
} from "./ui.js";

type Action = { type: string; input: Record<string, unknown> };
type PageProps = {
  state: ServerState;
  me: Me;
  api: ChatApi;
  serverId: string;
  driveId: string | null;
  /** Applies changes; false when they were refused, and the reason shows. */
  run: (work: () => Promise<void>) => Promise<boolean>;
  manage: (actions: Action[]) => Promise<void>;
  busy: boolean;
};

const PAGES = {
  general: "General",
  members: "Members",
  channels: "Channels",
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
    (p) => p !== "security" || can(state, me.id, "MANAGE_SERVER"),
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
          {page === "members" && <Members {...props} />}
          {page === "channels" && (
            <Channels
              {...props}
              onOpenAccess={onOpenAccess}
              onAddChannel={onAddChannel}
            />
          )}
          {page === "roles" && <Roles {...props} />}
          {page === "security" && <Security {...props} />}
        </div>
      </div>
    </Modal>
  );
}

const countOf = (count: number, what: string) =>
  `${count} ${what}${count === 1 ? "" : "s"}`;

function Note({ children }: { children: ReactNode }) {
  return (
    <p className="mb-3 text-[13px] leading-5 text-[var(--pc-text-2)]">
      {children}
    </p>
  );
}

function Heading({ children }: { children: ReactNode }) {
  return <h3 className="mb-1 text-[15px] font-semibold">{children}</h3>;
}

const smallSelect =
  "rounded-lg border border-[var(--pc-line)] bg-[var(--pc-rail)] px-2 py-1.5 text-[13.5px]";

/** Asks once more, in place, before something that hurts. */
function Confirm({
  label,
  question,
  confirm,
  busy,
  onConfirm,
}: {
  label: string;
  question: ReactNode;
  confirm: string;
  busy: boolean;
  onConfirm: () => void;
}) {
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return (
      <GhostButton disabled={busy} onClick={() => setAsking(true)}>
        {label}
      </GhostButton>
    );
  }
  return (
    <div className="w-full rounded-xl border border-[var(--pc-danger)]/50 p-3">
      <div className="mb-2 text-[13.5px]">{question}</div>
      <div className="flex gap-2">
        <DangerButton
          disabled={busy}
          onClick={() => {
            setAsking(false);
            onConfirm();
          }}
        >
          {confirm}
        </DangerButton>
        <GhostButton onClick={() => setAsking(false)}>Cancel</GhostButton>
      </div>
    </div>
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

function RoleChip({ role }: { role: Role }) {
  return (
    <span className="flex items-center gap-1 rounded-full bg-[var(--pc-raised)] px-2 py-0.5 text-[12px]">
      <span
        className="h-2 w-2 rounded-full"
        style={{ background: role.color }}
      />
      {role.name}
    </span>
  );
}

function Members(props: PageProps) {
  const { state } = props;
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const wanted = query.trim().toLowerCase();
  const isAdmin = (m: Member) => can(state, m.id, "ADMINISTRATOR");
  const members = state.members
    .filter(
      (m) =>
        !wanted ||
        m.name.toLowerCase().includes(wanted) ||
        m.id.toLowerCase().includes(wanted),
    )
    .sort(
      (a, b) =>
        Number(isAdmin(b)) - Number(isAdmin(a)) || a.name.localeCompare(b.name),
    );
  return (
    <>
      <input
        className={`${inputClass} mb-3`}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={`Search ${countOf(state.members.length, "member")}`}
        aria-label="Search members"
      />
      <ul className="space-y-1">
        {members.slice(0, 200).map((member) => (
          <li
            key={member.id}
            className="rounded-xl border border-[var(--pc-line)]"
          >
            <button
              type="button"
              aria-expanded={open === member.id}
              onClick={() => setOpen(open === member.id ? null : member.id)}
              className="flex w-full items-center gap-3 px-3 py-2 text-left"
            >
              <Avatar name={member.name} color={member.avatarColor} size={34} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[14.5px] font-semibold">
                  {member.name}
                </span>
                <span className="block font-mono text-[12px] text-[var(--pc-text-3)]">
                  {shortId(member.id)}
                </span>
              </span>
              <span className="flex flex-wrap justify-end gap-1">
                {state.roles
                  .filter((role) => member.roleIds.includes(role.id))
                  .map((role) => (
                    <RoleChip key={role.id} role={role} />
                  ))}
              </span>
            </button>
            {open === member.id && <MemberActions {...props} member={member} />}
          </li>
        ))}
      </ul>
      {members.length > 200 && (
        <Note>Showing 200 of {members.length}. Search to find others.</Note>
      )}
    </>
  );
}

function MemberActions({
  state,
  me,
  api,
  serverId,
  run,
  manage,
  busy,
  member,
}: PageProps & { member: Member }) {
  const [reason, setReason] = useState("");
  const self = member.id === me.id;
  const above = !self && !outranks(state, me.id, member.id);
  const givesRoles = can(state, me.id, "MANAGE_ROLES") && !above;
  const removes = can(state, me.id, "MANAGE_SERVER") && !above && !self;
  const roles = state.roles.filter((role) => role.id !== "everyone");
  return (
    <div className="border-t border-[var(--pc-line)] px-3 py-3">
      <p className="mb-3 break-all font-mono text-[12px] text-[var(--pc-text-3)]">
        {member.id}
      </p>
      {above && <Note>They have more permissions than you.</Note>}
      {givesRoles && roles.length > 0 && (
        <div className="mb-3 space-y-2">
          {roles.map((role) => {
            const held = member.roleIds.includes(role.id);
            const mine = role.permissions.every((p) => can(state, me.id, p));
            return (
              <div
                key={role.id}
                className="flex items-center justify-between gap-3"
              >
                <RoleChip role={role} />
                <Switch
                  label={`${role.name} for ${member.name}`}
                  checked={held}
                  disabled={busy || !mine}
                  onChange={() =>
                    void run(() =>
                      manage([
                        {
                          type: held ? "UNASSIGN_ROLE" : "ASSIGN_ROLE",
                          input: { memberId: member.id, roleId: role.id },
                        },
                      ]),
                    )
                  }
                />
              </div>
            );
          })}
        </div>
      )}
      {removes && (
        <div className="flex flex-wrap gap-2">
          <Confirm
            label="Remove"
            confirm="Remove"
            busy={busy}
            question={`${member.name} loses their roles, but can join again as long as they can open the drive. Ban them to keep them out.`}
            onConfirm={() =>
              void run(() =>
                manage([{ type: "REMOVE_MEMBER", input: { id: member.id } }]),
              )
            }
          />
          <Confirm
            label="Ban"
            confirm="Ban"
            busy={busy}
            question={
              <>
                <p className="mb-2">
                  {shortId(member.id) === "guest"
                    ? `${member.name} is a guest. They can come back with a new browser unless you keep guests out, under Security.`
                    : `${member.name} can't read or write here any more, also not in private channels. Their messages stay. Access to the drive itself is separate, under Security.`}
                </p>
                <input
                  className={inputClass}
                  value={reason}
                  maxLength={500}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Reason, for other moderators (optional)"
                  aria-label="Reason for the ban"
                />
              </>
            }
            onConfirm={() =>
              void run(() => api.ban(serverId, me.id, member.id, reason))
            }
          />
        </div>
      )}
      {!givesRoles && !removes && !above && (
        <Note>You can't change anything here.</Note>
      )}
    </div>
  );
}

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
              <Note>Nobody. You can ban someone under Members.</Note>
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
      <DriveAccessSection {...props} open={rules?.checksIdentity === false} />
    </div>
  );
}

const LEVELS: Array<[AccessLevel, string]> = [
  ["READ", "Can read"],
  ["WRITE", "Can edit"],
  ["ADMIN", "Can manage"],
];

function DriveAccessSection({
  state,
  me,
  api,
  driveId,
  run,
  busy,
  open,
}: PageProps & { open: boolean }) {
  const [access, setAccess] = useState<DriveAccess | null>(null);
  const [refused, setRefused] = useState(false);
  const [address, setAddress] = useState("");
  const [level, setLevel] = useState<AccessLevel>("READ");
  const load = useCallback(
    () =>
      (driveId ? api.driveAccess(driveId) : Promise.resolve(null)).then(
        (found) => {
          setAccess(found);
          setRefused(false);
        },
        () => {
          setAccess(null);
          setRefused(true);
        },
      ),
    [api, driveId],
  );
  useEffect(() => {
    if (!open) void load();
  }, [load, open]);
  const memberOf = (id: string) =>
    state.members.find((m) => m.id === id.toLowerCase());
  const change = (work: () => Promise<void>) =>
    run(async () => {
      await work();
      await load();
    });
  const valid = /^0x[0-9a-f]{40}$/i.test(address.trim());
  return (
    <section>
      <Heading>Access to the drive</Heading>
      <Note>
        Whoever can open the drive can join the chat. This counts for the whole
        drive, not only for the chat, and comes from Switchboard's own
        authorization tables.
      </Note>
      {open ? (
        <Note>
          This Switchboard is open: anyone who can reach it can open the drive.
        </Note>
      ) : refused ? (
        <Note>
          Only people who manage the drive can see and change this. Being an
          admin of the chat isn't enough.
        </Note>
      ) : (
        access && (
          <>
            <Note>
              {access.protected
                ? "The drive is protected: only the people below and the Switchboard's own admins can open it."
                : "The drive isn't protected: anyone can open it, signed in or not. The list below says who may do more."}
            </Note>
            <ul className="mb-3 space-y-1">
              {access.owner && (
                <AccessRow
                  address={access.owner}
                  member={memberOf(access.owner)}
                >
                  <span className="text-[13.5px] text-[var(--pc-text-2)]">
                    Owner
                  </span>
                </AccessRow>
              )}
              {access.entries
                .filter(
                  (e) =>
                    e.userAddress.toLowerCase() !== access.owner?.toLowerCase(),
                )
                .map((entry) => {
                  const own =
                    entry.userAddress.toLowerCase() === me.id.toLowerCase();
                  const who =
                    memberOf(entry.userAddress)?.name ??
                    shortId(entry.userAddress);
                  return (
                    <AccessRow
                      key={entry.userAddress}
                      address={entry.userAddress}
                      member={memberOf(entry.userAddress)}
                    >
                      <select
                        className={smallSelect}
                        value={entry.permission}
                        // Nobody shuts themselves out by a slip.
                        disabled={busy || own}
                        aria-label={`Drive access for ${who}`}
                        onChange={(e) => {
                          const next = e.target.value as AccessLevel;
                          void change(() =>
                            api.grantDrive(
                              driveId as string,
                              entry.userAddress,
                              next,
                            ),
                          );
                        }}
                      >
                        {LEVELS.map(([value, label]) => (
                          <option key={value} value={value}>
                            {label}
                          </option>
                        ))}
                      </select>
                      {!own && (
                        <Confirm
                          label="Remove"
                          confirm="Remove access"
                          busy={busy}
                          question={
                            access.protected
                              ? `${who} can't open the drive any more, in any app.`
                              : `${who} can still open the drive, as anyone can, but not change it.`
                          }
                          onConfirm={() =>
                            void change(() =>
                              api.revokeDrive(
                                driveId as string,
                                entry.userAddress,
                              ),
                            )
                          }
                        />
                      )}
                    </AccessRow>
                  );
                })}
            </ul>
            <form
              className="flex flex-wrap gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (!valid) return;
                void change(() =>
                  api.grantDrive(
                    driveId as string,
                    address.trim().toLowerCase(),
                    level,
                  ),
                ).then((ok) => ok && setAddress(""));
              }}
            >
              <input
                className={`${inputClass} min-w-48 flex-1 font-mono text-[13px]!`}
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="0x… wallet address"
                aria-label="Wallet address"
                list="power-chat-wallets"
              />
              <datalist id="power-chat-wallets">
                {state.members
                  .filter((m) => shortId(m.id) !== "guest")
                  .map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
              </datalist>
              <select
                className={smallSelect}
                value={level}
                aria-label="Access for the new person"
                onChange={(e) => setLevel(e.target.value as AccessLevel)}
              >
                {LEVELS.map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
              <PrimaryButton type="submit" disabled={busy || !valid}>
                Give access
              </PrimaryButton>
            </form>
          </>
        )
      )}
    </section>
  );
}

function AccessRow({
  address,
  member,
  children,
}: {
  address: string;
  member: Member | undefined;
  children: ReactNode;
}) {
  return (
    <li className="flex flex-wrap items-center gap-3 rounded-xl border border-[var(--pc-line)] px-3 py-2">
      <span className="min-w-0 flex-1" title={address}>
        <span className="block truncate text-[14px] font-semibold">
          {member?.name ?? "Not in the chat"}
        </span>
        <span className="block font-mono text-[12px] text-[var(--pc-text-3)]">
          {shortId(address)}
        </span>
      </span>
      {children}
    </li>
  );
}
