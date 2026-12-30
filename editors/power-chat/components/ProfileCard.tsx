/** Someone's profile, as a card next to the picture or name that opens it. */
import {
  type ButtonHTMLAttributes,
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { isBot } from "../lib/bots.js";
import type { PresenceUser } from "../lib/api.js";
import { useBackInHand } from "../lib/back.js";
import type { Details } from "../lib/details.js";
import { dateOf } from "../lib/format.js";
import type { Me } from "../lib/identity.js";
import { tintOf } from "../lib/initials.js";
import { shortWallet } from "../lib/names.js";
import { useNarrow } from "../lib/narrow.js";
import { placeCard, type Side } from "../lib/place.js";
import {
  useBot,
  useDetails,
  useNames,
  useRenownPage,
} from "../lib/profiles.js";
import { type ServerState, visibleChannels } from "../lib/server.js";
import { isWebhook } from "../lib/webhooks.js";
import { BotProfile } from "./BotProfile.js";
import { ChannelIcon } from "./ChannelIcon.js";
import {
  CheckIcon,
  CloseIcon,
  CopyIcon,
  EditIcon,
  PhoneIcon,
  SpeakerIcon,
  VideoIcon,
} from "./icons.js";
import { ServiceProfile } from "./ServiceProfile.js";
import { RoleChip } from "./settings-parts.js";
import { AuthorBadge, Avatar, PrimaryButton } from "./ui.js";

/** Someone as the place that shows them knows them, member or not. */
export type Person = { id: string; name: string; color?: string | null };

export type ShownProfile = { person: Person; anchor: HTMLElement; side: Side };

/** Opens someone's card, or closes the one that this anchor opened. */
export const ShowProfile = createContext<
  ((profile: ShownProfile) => void) | null
>(null);

/**
 * Someone's picture or name. Clicked, it shows their profile. A webhook that
 * only writes has none, nor can anyone write to it or call it.
 */
export function PersonButton({
  person,
  side = "beside",
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  person: Person;
  side?: Side;
}) {
  const show = useContext(ShowProfile);
  const bot = useBot(person.id);
  if (!show || (isWebhook(person.id) && !bot)) {
    const { className, style } = props;
    return (
      <span className={className} style={style}>
        {children}
      </span>
    );
  }
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      onClick={(e) => show({ person, anchor: e.currentTarget, side })}
      {...props}
    >
      {children}
    </button>
  );
}

export function ProfileCard({
  profile: { person, anchor, side },
  state,
  presence,
  me,
  checksIdentity,
  canWrite,
  onMessage,
  onCall,
  onAsk,
  onCallService,
  quiet,
  onEdit,
  onClose,
}: {
  profile: ShownProfile;
  state: ServerState;
  presence: PresenceUser[];
  me: Me;
  /** Whether Switchboard makes sure of who is who. */
  checksIdentity: boolean;
  /** Whether the person looking may use direct messages. */
  canWrite: boolean;
  /** Null for someone who left, and with whom there is no conversation. */
  onMessage: (() => void) | null;
  /** Null where nobody can call. */
  onCall: ((video: boolean) => void) | null;
  /** For a bot: puts a question to it into the box. Null without a box. */
  onAsk: ((question: string) => void) | null;
  /** For a service: puts its word into the box, where it would get it. */
  onCallService: (() => void) | null;
  /** For a bot, in the channel that is open; null where that can't change. */
  quiet: { on: boolean; change: (quiet: boolean) => void } | null;
  onEdit: () => void;
  onClose: () => void;
}) {
  const narrow = useNarrow();
  const nameId = useId();
  const nameOf = useNames();
  const { details, away } = useDetails(person.id);
  const member = state.members.find((m) => m.id === person.id);
  const name = nameOf(person.id, member?.name ?? person.name);
  const color = member?.avatarColor ?? person.color;
  const own = person.id === me.id;
  const known = useBot(person.id);
  const service = known?.kind === "SERVICE" ? known : undefined;
  const face = known?.kind === "AI" ? known : undefined;
  const bot = isBot(person.id) || !!service;
  const guest = shortWallet(person.id) === null;
  // Where nobody is checked, guests write to each other like everyone.
  const unsure = guest && checksIdentity;
  const live = presence.find((p) => p.userId === person.id);
  const room =
    live?.voiceChannelId &&
    visibleChannels(state, me.id, true).find(
      (c) => c.id === live.voiceChannelId,
    );
  const roles = state.roles.filter(
    (role) => role.id !== "everyone" && member?.roleIds.includes(role.id),
  );

  const ref = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const card = ref.current;
    if (!card || narrow) return;
    // Where it was when it was clicked: messages move on underneath.
    const from = anchor.getBoundingClientRect();
    const place = () =>
      setAt(
        placeCard(
          from,
          side,
          { width: card.offsetWidth, height: card.offsetHeight },
          { width: window.innerWidth, height: window.innerHeight },
        ),
      );
    place();
    // It grows once Renown has answered.
    const grown = new ResizeObserver(place);
    grown.observe(card);
    window.addEventListener("resize", place);
    return () => {
      grown.disconnect();
      window.removeEventListener("resize", place);
    };
  }, [anchor, side, narrow]);

  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
  }, []);
  useBackInHand(true, onClose);
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (ref.current?.contains(target) || anchor.contains(target)) return;
      onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      onClose();
      anchor.focus();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [anchor, onClose]);

  const card = (
    <div
      ref={ref}
      role="dialog"
      aria-modal={narrow}
      aria-labelledby={nameId}
      tabIndex={-1}
      className={`pc-scroll overflow-y-auto border border-[var(--pc-line)] bg-[var(--pc-side)] shadow-[0_24px_80px_rgba(0,0,0,0.5)] outline-none! ${
        narrow
          ? "pc-sheet-in max-h-[88%] w-full rounded-t-2xl pb-[env(safe-area-inset-bottom)]"
          : "pc-panel-in fixed z-[65] max-h-[calc(100vh-16px)] w-[340px] rounded-2xl"
      }`}
      style={narrow ? undefined : (at ?? { left: 0, top: 0, opacity: 0 })}
    >
      <div
        className="relative h-[92px]"
        style={{
          background: `linear-gradient(115deg, ${tintOf(color)}, color-mix(in oklab, ${tintOf(color)} 40%, #1a1625))`,
        }}
      >
        <button
          type="button"
          aria-label="Close"
          title="Close"
          onClick={() => {
            onClose();
            anchor.focus();
          }}
          className="absolute right-3 top-3 flex h-9 w-9 items-center justify-center rounded-full bg-black/45 text-white transition hover:bg-black/65"
        >
          <CloseIcon size={18} />
        </button>
      </div>
      <div className="px-4 pb-4">
        <div className="relative -ml-1 -mt-[50px] w-fit rounded-full border-[6px] border-[var(--pc-side)] bg-[var(--pc-side)]">
          <Avatar
            userId={person.id}
            name={name}
            color={color}
            size={88}
            status={live || own || known?.awake ? "online" : "offline"}
          />
        </div>
        <h2
          id={nameId}
          className="mt-1.5 break-words text-[20px] font-bold leading-tight"
        >
          {name}
          {bot && (
            <span className="ml-2 inline-flex align-[2px]">
              <AuthorBadge authorId={person.id} />
            </span>
          )}
        </h2>
        {service && (
          <ServiceProfile
            bot={service}
            state={state}
            meId={me.id}
            onAsk={onCallService}
            quiet={quiet}
          />
        )}
        {bot && !service && (
          <BotProfile
            face={face}
            state={state}
            canWrite={canWrite}
            onMessage={onMessage}
            onAsk={onAsk}
            quiet={quiet}
          />
        )}
        {!bot && <Names name={name} details={details} guest={guest} />}
        {room && (
          <p className="mt-1 flex items-center gap-1.5 text-[13px] text-[var(--pc-teal)]">
            <ChannelIcon channel={room} size={14} fallback={SpeakerIcon} /> In{" "}
            {room.name}
          </p>
        )}
        {!bot && roles.length > 0 && (
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {roles.map((role) => (
              <RoleChip key={role.id} role={role} />
            ))}
          </div>
        )}
        {!bot && (
          <>
            <div className="mt-3 space-y-3 rounded-xl bg-[var(--pc-chat)] p-3 text-[13.5px]">
              {details?.bio && (
                <p className="line-clamp-6 whitespace-pre-line break-words">
                  {details.bio}
                </p>
              )}
              {!guest && <Address address={person.id} />}
              <dl className="space-y-1.5">
                <Row label="Joined this chat">
                  {member ? dateOf(member.joinedAt) : "Not in it any more"}
                </Row>
                {details?.since && (
                  <Row label="Joined Renown">{dateOf(details.since)}</Row>
                )}
                {!!details?.organizations.length && (
                  <Row label="Organizations">
                    {details.organizations
                      .map((org) =>
                        org.role && org.role !== "MEMBER"
                          ? `${org.name} (${org.role.toLowerCase()})`
                          : org.name,
                      )
                      .join(", ")}
                  </Row>
                )}
                {details?.links.map((link) => (
                  <Row key={link.url} label={link.label}>
                    <a
                      href={link.url}
                      title={link.url}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="text-[#ffd08a] hover:underline"
                    >
                      {link.shown}
                    </a>
                  </Row>
                ))}
              </dl>
              {details === undefined && !away && (
                <div aria-hidden="true" className="pc-shimmer h-9 rounded-lg" />
              )}
              {away && (
                <p className="text-[12.5px] text-[var(--pc-text-3)]">
                  Renown doesn't answer right now, so there may be more to it.
                </p>
              )}
            </div>
            {own ? (
              <PrimaryButton
                className="mt-3 flex w-full items-center justify-center gap-2"
                onClick={onEdit}
              >
                <EditIcon size={17} /> Edit profile
              </PrimaryButton>
            ) : unsure || !canWrite || !onMessage ? (
              <p className="mt-3 text-[13px] text-[var(--pc-text-2)]">
                {unsure
                  ? "Guests can't get direct messages: anyone could claim to be them."
                  : canWrite
                    ? "Only people in this chat can get direct messages."
                    : "Sign in with Renown to write to them."}
              </p>
            ) : (
              <div className="mt-3 flex items-center gap-2">
                <PrimaryButton className="flex-1" onClick={onMessage}>
                  Message
                </PrimaryButton>
                {onCall && (
                  <>
                    <CallButton label="Call" onClick={() => onCall(false)}>
                      <PhoneIcon size={18} />
                    </CallButton>
                    <CallButton
                      label="Call with video"
                      onClick={() => onCall(true)}
                    >
                      <VideoIcon size={19} />
                    </CallButton>
                  </>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
  if (!narrow) return card;
  // From the bottom of the screen on a phone, over what it belongs to.
  return (
    <div className="absolute inset-0 z-[65] flex items-end bg-[#0d0a14]/70">
      {card}
    </div>
  );
}

function CallButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--pc-raised)] text-[var(--pc-text)] transition hover:brightness-125"
    >
      {children}
    </button>
  );
}

/** What else they are called: their handle leads to their page at Renown. */
function Names({
  name,
  details,
  guest,
}: {
  name: string;
  details: Details | null | undefined;
  guest: boolean;
}) {
  const page = useRenownPage(details?.handle);
  const handle = details?.handle && `@${details.handle}`;
  const others = [...new Set([details?.displayName, details?.username])].filter(
    (other) => other && other !== name,
  );
  if (!guest && !handle && others.length === 0) return null;
  return (
    <p className="mt-0.5 flex flex-wrap gap-x-2 break-words text-[14px] text-[var(--pc-text-2)]">
      {guest && "Guest"}
      {handle &&
        (page ? (
          <a
            href={page}
            title="Their page at Renown"
            target="_blank"
            rel="noreferrer noopener"
            className="hover:text-[var(--pc-text)] hover:underline"
          >
            {handle}
          </a>
        ) : (
          <span>{handle}</span>
        ))}
      {others.map((other) => (
        <span key={other}>{other}</span>
      ))}
    </p>
  );
}

function Address({ address }: { address: string }) {
  const [copied, setCopied] = useState<boolean | null>(null);
  useEffect(() => {
    if (copied === null) return;
    const timer = setTimeout(() => setCopied(null), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  const copy = () =>
    void navigator.clipboard.writeText(address).then(
      () => setCopied(true),
      () => setCopied(false),
    );
  return (
    <div>
      <div className="flex items-center justify-between text-[12.5px] text-[var(--pc-text-3)]">
        Ethereum address
        <span role="status">
          {copied === null ? "" : copied ? "Copied" : "Couldn't copy it"}
        </span>
      </div>
      <button
        type="button"
        onClick={copy}
        title="Copy the address"
        className="group/copy flex w-full items-center gap-2 text-left"
      >
        <span className="min-w-0 break-all font-mono text-[12.5px] leading-[1.45]">
          {address}
        </span>
        <span className="shrink-0 text-[var(--pc-text-2)] group-hover/copy:text-[var(--pc-text)]!">
          {copied ? <CheckIcon size={16} /> : <CopyIcon size={16} />}
        </span>
      </button>
    </div>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex justify-between gap-4">
      <dt className="shrink-0 text-[var(--pc-text-3)]">{label}</dt>
      <dd className="min-w-0 truncate text-right">{children}</dd>
    </div>
  );
}
