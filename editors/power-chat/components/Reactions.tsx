/** The reactions to a message: the emojis, and who they are from. */
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { isBot } from "../lib/bots.js";
import type { ChatMessage } from "../lib/api.js";
import { reactedWith } from "../lib/format.js";
import { placeTip } from "../lib/place.js";
import { useBots, useNames, useWebhookFaces } from "../lib/profiles.js";
import { shortWallet } from "../lib/names.js";
import { isWebhook } from "../lib/webhooks.js";
import { type Person, PersonButton } from "./ProfileCard.js";
import { AuthorBadge, Avatar, Modal } from "./ui.js";

type Reaction = ChatMessage["reactions"][number];

/** Whom the open chat knows: its members, and whoever wrote what it shows. */
export const KnownPeople = createContext<
  (userId: string) => Person | undefined
>(() => undefined);

/** The people behind a reaction, whoever looks first. */
function usePeople(meId: string): (reaction: Reaction) => Person[] {
  const known = useContext(KnownPeople);
  const nameOf = useNames();
  const webhooks = useWebhookFaces();
  const bots = useBots();
  return ({ userIds }) => {
    const mine = userIds.includes(meId);
    const others = userIds.filter((id) => id !== meId);
    return [...(mine ? [meId] : []), ...others].map((id) => {
      const bot = bots.get(id);
      // One that only reacted so far isn't known by name.
      const person = bot?.name ? bot : (webhooks.get(id) ?? known(id));
      const name =
        person?.name ??
        shortWallet(id) ??
        (isBot(id)
          ? "a bot that left"
          : bots.has(id)
            ? "a bot"
            : isWebhook(id)
              ? "a webhook"
              : "a guest");
      return { id, name: nameOf(id, name), color: person?.color };
    });
  };
}

/** Before the mouse resting on a reaction counts as a question. */
const HOVER_MS = 200;

export function Reactions({
  message,
  meId,
  onToggle,
  children,
}: {
  message: ChatMessage;
  meId: string;
  onToggle: (emoji: string) => void;
  /** What comes after them. */
  children: ReactNode;
}) {
  const peopleOf = usePeople(meId);
  const [tip, setTip] = useState<{ emoji: string; on: HTMLElement } | null>(
    null,
  );
  const wait = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const hide = () => {
    clearTimeout(wait.current);
    setTip(null);
  };
  useEffect(() => () => clearTimeout(wait.current), []);
  const sayWho = (reaction: Reaction) =>
    reactedWith(
      peopleOf(reaction).map(({ id, name }) => (id === meId ? "You" : name)),
      reaction.emoji,
    );
  const asked = message.reactions.find((r) => r.emoji === tip?.emoji);
  // Its button went with it, and the mouse never left that.
  if (tip && !asked) setTip(null);
  return (
    <div className="mt-1 flex flex-wrap gap-1">
      {message.reactions.map((reaction) => {
        const { emoji, count, userIds } = reaction;
        const mine = userIds.includes(meId);
        return (
          <button
            key={emoji}
            type="button"
            // A finger held on it asks who it is from, see MessageItem.
            data-emoji={emoji}
            onClick={() => onToggle(emoji)}
            onPointerEnter={(e) => {
              if (e.pointerType === "touch") return;
              const on = e.currentTarget;
              clearTimeout(wait.current);
              wait.current = setTimeout(() => setTip({ emoji, on }), HOVER_MS);
            }}
            onPointerLeave={hide}
            onFocus={(e) => {
              const on = e.currentTarget;
              if (on.matches(":focus-visible")) setTip({ emoji, on });
            }}
            onBlur={hide}
            aria-pressed={mine}
            aria-label={sayWho(reaction)}
            className={`flex h-[26px] items-center gap-1.5 rounded-lg border px-2 text-[13px] transition ${
              mine
                ? "border-[var(--pc-amber)] bg-[var(--pc-amber-glow)] text-[#ffd08a]"
                : "border-transparent bg-[var(--pc-raised)] text-[var(--pc-text-2)] hover:border-[var(--pc-line)]"
            }`}
          >
            <span className="text-[15px] leading-none">{emoji}</span>
            <span className="font-semibold tabular-nums">{count}</span>
          </button>
        );
      })}
      {children}
      {tip && asked && (
        <Tip on={tip.on} emoji={asked.emoji} onGone={hide}>
          {sayWho(asked)}
        </Tip>
      )}
    </div>
  );
}

function Tip({
  on,
  emoji,
  onGone,
  children,
}: {
  on: HTMLElement;
  emoji: string;
  /** What it belongs to has moved away. */
  onGone: () => void;
  children: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const tip = ref.current;
    if (!tip) return;
    setAt(
      placeTip(
        on.getBoundingClientRect(),
        { width: tip.offsetWidth, height: tip.offsetHeight },
        { width: window.innerWidth, height: window.innerHeight },
      ),
    );
  }, [on, children]);
  const gone = useRef(onGone);
  useLayoutEffect(() => {
    gone.current = onGone;
  });
  useEffect(() => {
    const leave = () => gone.current();
    document.addEventListener("scroll", leave, true);
    window.addEventListener("blur", leave);
    return () => {
      document.removeEventListener("scroll", leave, true);
      window.removeEventListener("blur", leave);
    };
  }, []);
  return (
    <div
      ref={ref}
      // The button says the same to whoever has it read out.
      aria-hidden="true"
      data-reaction-tip
      className="pointer-events-none fixed z-50 flex w-max max-w-[min(300px,calc(100vw-16px))] items-center gap-3 rounded-xl border border-[var(--pc-line)] bg-[var(--pc-rail)] px-3 py-2 shadow-[0_12px_36px_rgba(0,0,0,0.45)]"
      style={at ?? { left: 0, top: 0, opacity: 0 }}
    >
      <span className="shrink-0 text-[30px] leading-none">{emoji}</span>
      <span className="min-w-0 text-[13.5px] font-medium leading-snug [overflow-wrap:anywhere]">
        {children}
      </span>
    </div>
  );
}

/** Everyone who reacted, emoji by emoji. */
export function ReactionsDialog({
  message,
  meId,
  first,
  onClose,
}: {
  message: ChatMessage;
  meId: string;
  first: string;
  onClose: () => void;
}) {
  const peopleOf = usePeople(meId);
  const [emoji, setEmoji] = useState(first);
  const { reactions } = message;
  const shown = reactions.find((r) => r.emoji === emoji) ?? reactions.at(0);
  // All of them were taken back meanwhile.
  const none = !shown;
  useEffect(() => {
    if (none) onClose();
  }, [none, onClose]);
  if (!shown) return null;
  return (
    <Modal title="Reactions" fixed width={380} onClose={onClose}>
      <div role="tablist" className="mb-3 flex flex-wrap gap-1.5">
        {reactions.map((r) => (
          <button
            key={r.emoji}
            type="button"
            role="tab"
            aria-selected={r === shown}
            aria-label={`${r.emoji} ${r.count}`}
            onClick={() => setEmoji(r.emoji)}
            className={`flex h-9 items-center gap-2 rounded-lg border px-3 text-[14px] font-semibold tabular-nums transition ${
              r === shown
                ? "border-[var(--pc-amber)] bg-[var(--pc-amber-glow)] text-[#ffd08a]"
                : "border-transparent bg-[var(--pc-raised)] text-[var(--pc-text-2)] hover:border-[var(--pc-line)]"
            }`}
          >
            <span className="text-[18px] leading-none">{r.emoji}</span>
            {r.count}
          </button>
        ))}
      </div>
      <ul
        aria-label={`Who reacted with ${shown.emoji}`}
        className="pc-scroll -mx-2 max-h-[min(340px,50vh)] overflow-y-auto"
      >
        {peopleOf(shown).map((person) => (
          <li key={person.id}>
            <PersonButton
              person={person}
              className="flex w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left transition hover:bg-[var(--pc-hover)]"
            >
              <Avatar
                userId={person.id}
                name={person.name}
                color={person.color}
                size={34}
              />
              <span className="min-w-0 truncate text-[15px] font-medium">
                {person.name}
              </span>
              <AuthorBadge authorId={person.id} />
              {person.id === meId && (
                <span className="text-[13px] text-[var(--pc-text-3)]">you</span>
              )}
            </PersonButton>
          </li>
        ))}
      </ul>
    </Modal>
  );
}
