/** The members an @word could mean, shown above the composer while typing it. */
import { mentionHandle } from "../lib/mentions.js";
import { Avatar, AuthorBadge } from "./ui.js";

export type MentionCandidate = {
  id: string;
  name: string;
  avatarColor: string | null;
  roleColor?: string;
};

/** The pseudo-member that notifies everyone who can see the channel. */
export const EVERYONE: MentionCandidate = {
  id: "@everyone",
  name: "everyone",
  avatarColor: null,
};

export const MENTION_LIST_ID = "pc-mention-list";
export const mentionOptionId = (index: number) => `pc-mention-${index}`;

/** The name with the part that matched the query in bold. */
function Matched({ name, query }: { name: string; query: string }) {
  const at = query ? name.toLowerCase().indexOf(query.toLowerCase()) : -1;
  if (at < 0) return <>{name}</>;
  return (
    <>
      {name.slice(0, at)}
      <span className="font-bold text-[var(--pc-text)]">
        {name.slice(at, at + query.length)}
      </span>
      {name.slice(at + query.length)}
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
  return (
    <div
      id={MENTION_LIST_ID}
      role="listbox"
      aria-label="Members to mention"
      className="pc-panel-in absolute bottom-full left-4 right-4 z-30 mb-2 overflow-hidden rounded-xl border border-[var(--pc-line)] bg-[var(--pc-side)] p-1.5 shadow-[0_16px_48px_rgba(0,0,0,0.45)]"
    >
      <p className="px-2 pb-1.5 pt-1 text-[12px] font-semibold text-[var(--pc-text-3)]">
        {query ? (
          <>
            Members matching{" "}
            <span className="text-[var(--pc-text-2)]">@{query}</span>
          </>
        ) : (
          "Members"
        )}
      </p>
      {items.map((item, index) => {
        const everyone = item.id === EVERYONE.id;
        const active = index === selected;
        return (
          <div
            key={item.id}
            id={mentionOptionId(index)}
            role="option"
            aria-selected={active}
            // Keep the caret in the composer.
            onMouseDown={(e) => e.preventDefault()}
            onMouseEnter={() => onHover(index)}
            onClick={() => onChoose(item)}
            className={`flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 ${
              everyone && index > 0
                ? "mt-1 border-t border-[var(--pc-line)] pt-2"
                : ""
            } ${active ? "bg-[var(--pc-hover)]" : ""}`}
          >
            {everyone ? (
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--pc-amber-glow)] text-[13px] font-bold text-[var(--pc-amber)]">
                @
              </span>
            ) : (
              <Avatar
                userId={item.id}
                name={item.name}
                color={item.avatarColor}
                size={24}
              />
            )}
            <span
              className="max-w-[62%] shrink-0 truncate text-[14.5px] font-medium text-[var(--pc-text-2)]"
              style={
                !everyone && item.roleColor
                  ? { color: item.roleColor }
                  : undefined
              }
            >
              {everyone ? (
                "@everyone"
              ) : (
                <Matched name={item.name} query={query} />
              )}
            </span>
            <AuthorBadge authorId={item.id} />
            <span className="ml-auto min-w-0 truncate pl-3 text-[12.5px] text-[var(--pc-text-3)]">
              {everyone
                ? "Everyone who can see this channel"
                : `@${mentionHandle(item.name)}`}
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
