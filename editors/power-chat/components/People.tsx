/**
 * Everyone in the chat and everyone who may open its drive, in one list.
 * The drive's list is Switchboard's own, and answers and changes only for
 * people who manage the drive.
 */
import { type FormEvent, useCallback, useEffect, useState } from "react";
import type { AccessLevel, ChatApi, DriveAccess } from "../lib/api.js";
import {
  newAddress,
  peopleOf,
  type Person,
  searchPeople,
  shutOut,
} from "../lib/people.js";
import { can, type Member, outranks, shortId } from "../lib/server.js";
import { BanConfirm, BanLeftOpen, type JustBanned } from "./BanDialog.js";
import {
  Confirm,
  countOf,
  Note,
  type PageProps,
  RoleChip,
  smallSelect,
} from "./settings-parts.js";
import {
  Avatar,
  Field,
  GhostButton,
  inputClass,
  PrimaryButton,
  Switch,
} from "./ui.js";

const LEVELS: Array<[AccessLevel, string]> = [
  ["READ", "Can read"],
  ["WRITE", "Can edit"],
  ["ADMIN", "Can manage"],
];
const LOCKED = {
  OWN: "You can't change your own access.",
  LAST_MANAGER: "The only one who can manage the drive.",
};
/** Narrow enough for a phone to keep a row's three controls on one line. */
const ROW_BUTTON = "px-2! text-[13.5px]! max-md:px-1! max-md:text-[13px]!";
/** More of them only after a search. */
const SHOWN = 200;

type Loaded = DriveAccess | "loading" | "refused" | "failed" | "open";

async function accessTo(api: ChatApi, driveId: string): Promise<Loaded> {
  try {
    return await api.driveAccess(driveId);
  } catch (e) {
    return /forbidden|authentication required/i.test((e as Error).message)
      ? "refused"
      : "failed";
  }
}

export function People(props: PageProps & { checksIdentity: boolean }) {
  const { state, me, api, driveId, run, busy, checksIdentity } = props;
  const [answer, setAnswer] = useState<Loaded>("loading");
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(false);
  const load = useCallback(async () => {
    if (driveId) setAnswer(await accessTo(api, driveId));
  }, [api, driveId]);
  useEffect(() => {
    if (!checksIdentity || !driveId) return;
    let here = true;
    void accessTo(api, driveId).then((found) => {
      if (here) setAnswer(found);
    });
    return () => {
      here = false;
    };
  }, [api, driveId, checksIdentity]);
  const loaded: Loaded = !checksIdentity
    ? "open"
    : driveId
      ? answer
      : "refused";

  const access = typeof loaded === "string" ? null : loaded;
  const people = peopleOf(state, access, me.id);
  const found = searchPeople(people, query);
  const outside = shutOut(people, access);
  const change = (work: (driveId: string) => Promise<void>) =>
    run(async () => {
      await work(driveId as string);
      await load();
    });
  const [banned, setBanned] = useState<
    (JustBanned & { userId: string }) | null
  >(null);
  /** What a ban left open is said here, not only in the list under Security. */
  const lookAfter = async (userId: string, name: string) => {
    const ban = await api.moderation(props.serverId, me.id).then(
      ({ bans }) => bans.find((b) => b.userId === userId) ?? null,
      () => null,
    );
    setBanned({ userId, name, ban });
    // Their row shows the access they had.
    await load();
  };
  const give = (address: string, level: AccessLevel) =>
    change((drive) => api.grantDrive(drive, address, level));

  return (
    <>
      <div className="mb-3 flex gap-2">
        <input
          className={`${inputClass} min-w-0 flex-1`}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={
            access
              ? "Search people"
              : `Search ${countOf(people.length, "member")}`
          }
          aria-label="Search people"
        />
        {access && !adding && (
          <PrimaryButton
            type="button"
            className="shrink-0"
            disabled={busy}
            onClick={() => setAdding(true)}
          >
            Add person
          </PrimaryButton>
        )}
      </div>
      {access && adding && (
        <AddPerson
          people={people}
          busy={busy}
          give={give}
          onClose={() => setAdding(false)}
        />
      )}
      {loaded === "open" ? (
        <Note>
          This Switchboard is open: anyone who can reach it can open the drive
          and join the chat.
        </Note>
      ) : loaded === "refused" ? (
        <Note>
          Access levels show only to people who manage the drive. Being an admin
          of the chat isn't enough.
        </Note>
      ) : loaded === "failed" ? (
        <div className="mb-3 flex items-center gap-3">
          <span className="text-[13px] text-[var(--pc-text-2)]">
            Access to the drive couldn't be loaded.
          </span>
          <GhostButton type="button" onClick={() => void load()}>
            Try again
          </GhostButton>
        </div>
      ) : (
        access && (
          <Note>
            {access.protected
              ? "Access counts for the whole drive and every app on it, not only for this chat. Reading is enough to chat; what someone may do here is up to their roles."
              : "This drive isn't protected: anyone can open it and join the chat, signed in or not. The levels below say who may do more, in the whole drive."}
          </Note>
        )
      )}
      {outside.length > 0 && (
        <section
          aria-label="Members without access"
          className="mb-3 rounded-xl border border-[var(--pc-amber)]/50 px-3 py-2"
        >
          <p className="mb-2 text-[13.5px]">
            In the chat, but not on the drive's list, so they can't open it
            (unless they run this Switchboard):
          </p>
          <ul className="space-y-1.5">
            {outside.slice(0, 20).map((person) => (
              <li
                key={person.id}
                className="flex items-center justify-between gap-3"
              >
                <span className="min-w-0 truncate text-[14px] font-semibold">
                  {person.name}
                </span>
                <GhostButton
                  type="button"
                  disabled={busy}
                  aria-label={`Let ${person.name} read`}
                  onClick={() => void give(person.id, "READ")}
                >
                  Let them read
                </GhostButton>
              </li>
            ))}
          </ul>
          {outside.length > 20 && (
            <p className="mt-2 text-[13px] text-[var(--pc-text-2)]">
              And {outside.length - 20} more, further down.
            </p>
          )}
        </section>
      )}
      {banned && (
        <BanLeftOpen
          banned={banned}
          busy={busy}
          onTakeAway={() =>
            void run(async () => {
              await api.closeDrive(props.serverId, me.id, banned.userId);
              await lookAfter(banned.userId, banned.name);
            })
          }
          onLookAgain={() =>
            void run(() => lookAfter(banned.userId, banned.name))
          }
          onClose={() => setBanned(null)}
        />
      )}
      <ul className="space-y-1">
        {found.slice(0, SHOWN).map((person) => (
          <PersonRow
            key={person.id}
            {...props}
            onBanned={lookAfter}
            person={person}
            access={access}
            onLevel={(level) => void give(person.id, level)}
            onRemove={() =>
              void change((drive) => api.revokeDrive(drive, person.id))
            }
          />
        ))}
      </ul>
      {found.length === 0 && <Note>Nobody by that name or address.</Note>}
      {found.length > SHOWN && (
        <Note>
          Showing {SHOWN} of {found.length}. Search to find others.
        </Note>
      )}
    </>
  );
}

function PersonRow({
  person,
  access,
  onLevel,
  onRemove,
  ...props
}: PageProps & {
  person: Person;
  access: DriveAccess | null;
  onLevel: (level: AccessLevel) => void;
  onRemove: () => void;
  onBanned: (userId: string, name: string) => Promise<void>;
}) {
  const { state, busy } = props;
  const [more, setMore] = useState(false);
  const { member, level, lock, given } = person;
  const who = person.name ?? shortId(person.id);
  const about = [
    !person.owner &&
      given &&
      `Added ${new Date(given.at).toLocaleDateString()} by ${given.by}`,
    !member && "not in the chat yet",
    lock && lock !== "OWNER" && LOCKED[lock],
  ].filter(Boolean);
  return (
    <li
      data-person={person.id}
      className="rounded-xl border border-[var(--pc-line)] px-3 py-2"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 max-md:gap-x-1.5!">
        <Avatar
          userId={member?.id}
          name={who}
          color={member?.avatarColor}
          size={34}
        />
        <span className="min-w-40 flex-1" title={person.id}>
          <span className="flex flex-wrap items-center gap-x-2">
            <span className="min-w-0 truncate text-[14.5px] font-semibold">
              {who}
            </span>
            {person.you && (
              <span className="rounded-full bg-[var(--pc-raised)] px-2 text-[12px]">
                you
              </span>
            )}
            {state.roles
              .filter((role) => member?.roleIds.includes(role.id))
              .map((role) => (
                <RoleChip key={role.id} role={role} />
              ))}
          </span>
          {person.name !== null && (
            <span className="block font-mono text-[12px] text-[var(--pc-text-3)]">
              {shortId(person.id)}
            </span>
          )}
          {about.length > 0 && (
            <span className="block text-[12.5px] text-[var(--pc-text-2)]">
              {about.join(" · ")}
            </span>
          )}
        </span>
        <span className="flex items-center gap-2 max-md:gap-1!">
          {access && person.owner && (
            <span className="text-[13.5px] text-[var(--pc-text-2)]">Owner</span>
          )}
          {access && !person.owner && level && (
            <select
              className={smallSelect}
              value={level}
              disabled={busy || lock !== null}
              aria-label={`Drive access for ${who}`}
              onChange={(e) => onLevel(e.target.value as AccessLevel)}
            >
              {LEVELS.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          )}
          {access && !person.owner && !level && (
            <span className="text-[13.5px] text-[var(--pc-text-3)]">
              {access.protected ? "No access" : "Like anyone"}
            </span>
          )}
          {member && (
            <GhostButton
              type="button"
              aria-expanded={more}
              aria-label={`More about ${who}`}
              className={ROW_BUTTON}
              onClick={() => setMore(!more)}
            >
              {more ? "Less" : "More"}
            </GhostButton>
          )}
        </span>
        {access && level && !lock && (
          <Confirm
            label="Remove access"
            className={ROW_BUTTON}
            describe={`Remove drive access of ${who}`}
            confirm="Remove access"
            busy={busy}
            question={
              access.protected
                ? `${who} can't open the drive any more, in any app, and so not this chat either.${member ? " Their roles and messages here stay." : ""}`
                : `${who} can still open the drive, as anyone can, but not change it.`
            }
            onConfirm={onRemove}
          />
        )}
      </div>
      {more && member && <MemberActions {...props} member={member} />}
    </li>
  );
}

function AddPerson({
  people,
  busy,
  give,
  onClose,
}: {
  people: Person[];
  busy: boolean;
  give: (address: string, level: AccessLevel) => Promise<boolean>;
  onClose: () => void;
}) {
  const [typed, setTyped] = useState("");
  const [level, setLevel] = useState<AccessLevel>("READ");
  const [problem, setProblem] = useState<string | null>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const read = newAddress(typed, people);
    if ("problem" in read) {
      setProblem(read.problem);
      return;
    }
    setProblem(null);
    void give(read.address, level).then((ok) => ok && onClose());
  };
  return (
    <form
      aria-label="Add person"
      onSubmit={submit}
      className="mb-3 rounded-xl border border-[var(--pc-line)] p-3"
    >
      <Field label="Wallet address">
        <input
          // It opened by a click on "Add person": typing starts here.
          autoFocus
          className={`${inputClass} font-mono text-[13px]! max-md:text-base!`}
          value={typed}
          onChange={(e) => {
            setTyped(e.target.value);
            setProblem(null);
          }}
          placeholder="0x…"
          autoComplete="off"
          aria-invalid={problem !== null}
          aria-describedby={problem ? "pc-add-problem" : undefined}
          list="power-chat-wallets"
        />
      </Field>
      <datalist id="power-chat-wallets">
        {people
          .filter((p) => p.member && !p.guest && !p.level && !p.owner)
          .map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
      </datalist>
      {problem && (
        <p
          id="pc-add-problem"
          role="alert"
          className="-mt-2 mb-3 text-[13px] text-[var(--pc-danger)]"
        >
          {problem}
        </p>
      )}
      <Field label="Access to the whole drive">
        <select
          className={`${smallSelect} w-full`}
          value={level}
          onChange={(e) => setLevel(e.target.value as AccessLevel)}
        >
          {LEVELS.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </Field>
      <div className="flex gap-2">
        <PrimaryButton type="submit" disabled={busy}>
          Give access
        </PrimaryButton>
        <GhostButton type="button" onClick={onClose}>
          Cancel
        </GhostButton>
      </div>
    </form>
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
  onBanned,
}: PageProps & {
  member: Member;
  onBanned: (userId: string, name: string) => Promise<void>;
}) {
  const self = member.id === me.id;
  const above = !self && !outranks(state, me.id, member.id);
  const givesRoles = can(state, me.id, "MANAGE_ROLES") && !above;
  const removes = can(state, me.id, "MANAGE_SERVER") && !above && !self;
  const roles = state.roles.filter((role) => role.id !== "everyone");
  return (
    <div className="mt-2 border-t border-[var(--pc-line)] pt-3">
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
            label="Remove from the chat"
            confirm="Remove from the chat"
            busy={busy}
            question={`${member.name} loses their roles in this chat. Their access to the drive stays, so they can join again. Ban them to keep them out.`}
            onConfirm={() =>
              void run(() =>
                manage([{ type: "REMOVE_MEMBER", input: { id: member.id } }]),
              )
            }
          />
          <BanConfirm
            api={api}
            serverId={serverId}
            meId={me.id}
            member={member}
            busy={busy}
            onBan={(reason, keepGuestsOut) =>
              void run(async () => {
                await api.ban(
                  serverId,
                  me.id,
                  member.id,
                  reason,
                  keepGuestsOut,
                );
                await onBanned(member.id, member.name);
              })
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
