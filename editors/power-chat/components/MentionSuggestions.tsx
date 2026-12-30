/** Whom an @word could mean, shown above the composer while typing it. */
import { type ServiceBot, suggestServices } from "../lib/bot-directory.js";
import { isBot } from "../lib/bots.js";
import { mentionHandle, suggestMembers } from "../lib/mentions.js";
import { Avatar, AuthorBadge } from "./ui.js";

export type MentionCandidate = {
  id: string;
  name: string;
  avatarColor: string | null;
  roleColor?: string;
  /** What stands behind the @, where that isn't the name. */
  word?: string;
  picture?: string | null;
};

export const handleOf = ({ name, word }: MentionCandidate): string =>
  word ?? mentionHandle(name);

/** A bot that a service answers for is called by its word, not its name. */
const serviceCandidate = (bot: ServiceBot): MentionCandidate => ({
  id: bot.id,
  name: bot.name,
  avatarColor: bot.color,
  word: bot.handle ?? undefined,
  picture: bot.picture,
});

/** The pseudo-member that notifies everyone who can see the channel. */
export const EVERYONE: MentionCandidate = {
  id: "@everyone",
  name: "everyone",
  avatarColor: null,
};

/** Reaches the same people, unlike Discord's, which is for who is online. */
export const HERE: MentionCandidate = {
  id: "@here",
  name: "here",
  avatarColor: null,
};

/** Those that are for all, and what each says about itself. */
const FOR_ALL = new Map([
  [EVERYONE.id, "Everyone who can see this channel"],
  [HERE.id, "Same as @everyone, online or not"],
]);

/** How many an @word offers, besides everyone and here. */
const MAX_OFFERED = 8;
/** As many of those are services at most. */
const MAX_SERVICES = 4;

/** Whom the @word at `start` can mean, best first. */
export function candidatesFor(
  text: string,
  { start, query }: { start: number; query: string },
  members: MentionCandidate[],
  recentAuthors: string[],
  services: readonly ServiceBot[],
  /** Whether whoever writes may use @everyone and @here. */
  mentionsAll = true,
): MentionCandidate[] {
  // Only what a message starts with goes to a service.
  const called = text.slice(0, start).trim()
    ? []
    : suggestServices(services, query).slice(0, MAX_SERVICES);
  // Written out, the word means the service before a member with a longer name.
  const said = query.toLowerCase();
  const isMeant = ({ handle }: ServiceBot) => handle === said;
  const forAll = (mentionsAll ? [EVERYONE, HERE] : []).filter(({ name }) =>
    name.startsWith(said),
  );
  return [
    ...forAll.filter(({ name }) => name === said),
    ...called.filter(isMeant).map(serviceCandidate),
    ...suggestMembers(
      members,
      query,
      recentAuthors,
      MAX_OFFERED - called.length,
    ),
    ...called.filter((bot) => !isMeant(bot)).map(serviceCandidate),
    ...forAll.filter(({ name }) => name !== said),
  ];
}

export const MENTION_LIST_ID = "pc-mention-list";
export const mentionOptionId = (index: number) => `pc-mention-${index}`;

const stayInSight = (row: HTMLElement | null) =>
  row?.scrollIntoView({ block: "nearest" });

/** The name with the part that matched the query in bold. */
function Matched({ name, query }: { name: string; query: string }) {
  const said = query.toLowerCase();
  const at = said ? name.toLowerCase().indexOf(said) : -1;
  if (at < 0) return <>{name}</>;
  /** That place in the name itself: "İ" is longer in lower case. */
  const inName = (place: number) => {
    let i = 0;
    while (name.slice(0, i).toLowerCase().length < place) i++;
    return i;
  };
  const [from, to] = [inName(at), inName(at + said.length)];
  return (
    <>
      {name.slice(0, from)}
      <span className="font-bold text-[var(--pc-text)]">
        {name.slice(from, to)}
      </span>
      {name.slice(to)}
    </>
  );
}

export function MentionSuggestions({
  query,
  items,
  selected,
  onHover,
  onChoose,
}: {
  query: string;
  items: MentionCandidate[];
  selected: number;
  onHover: (index: number) => void;
  onChoose: (item: MentionCandidate) => void;
}) {
  const who = items.some((item) => item.word || isBot(item.id))
    ? "Members and bots"
    : "Members";
  return (
    <div
      id={MENTION_LIST_ID}
      role="listbox"
      aria-label={`${who} to mention`}
      className="pc-panel-in pc-scroll absolute bottom-full left-4 right-4 z-30 mb-2 max-h-[55dvh] overflow-y-auto rounded-xl border border-[var(--pc-line)] bg-[var(--pc-side)] p-1.5 shadow-[0_16px_48px_rgba(0,0,0,0.45)]"
    >
      <p className="px-2 pb-1.5 pt-1 text-[12px] font-semibold text-[var(--pc-text-3)]">
        {query ? (
          <>
            {who} matching{" "}
            <span className="text-[var(--pc-text-2)]">@{query}</span>
          </>
        ) : (
          who
        )}
      </p>
      {items.map((item, index) => {
        const forAll = FOR_ALL.get(item.id);
        const first = forAll && !FOR_ALL.has(items[index - 1]?.id);
        const active = index === selected;
        return (
          <div
            key={item.id}
            id={mentionOptionId(index)}
            ref={active ? stayInSight : undefined}
            role="option"
            aria-selected={active}
            // Keep the caret in the composer.
            onMouseDown={(e) => e.preventDefault()}
            onMouseEnter={() => onHover(index)}
            onClick={() => onChoose(item)}
            className={`flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 pointer-coarse:min-h-11 ${
              first && index > 0
                ? "mt-1 border-t border-[var(--pc-line)] pt-2"
                : ""
            } ${active ? "bg-[var(--pc-hover)]" : ""}`}
          >
            {forAll ? (
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--pc-amber-glow)] text-[13px] font-bold text-[var(--pc-amber)]">
                @
              </span>
            ) : (
              <Avatar
                userId={item.id}
                picture={item.picture}
                name={item.name}
                color={item.avatarColor}
                size={24}
              />
            )}
            <span
              className="max-w-[62%] shrink-0 truncate text-[14.5px] font-medium text-[var(--pc-text-2)]"
              style={
                !forAll && item.roleColor
                  ? { color: item.roleColor }
                  : undefined
              }
            >
              {forAll ? (
                `@${item.name}`
              ) : (
                <Matched name={item.name} query={query} />
              )}
            </span>
            <AuthorBadge authorId={item.id} />
            <span className="ml-auto min-w-0 truncate pl-3 text-[12.5px] text-[var(--pc-text-3)]">
              {forAll ?? `@${handleOf(item)}`}
            </span>
          </div>
        );
      })}
      <p className="mt-1 border-t border-[var(--pc-line)] px-2 pt-1.5 text-[11.5px] text-[var(--pc-text-3)]">
        ↑ and ↓ choose, Enter or Tab inserts, Esc closes
      </p>
    </div>
  );
}
