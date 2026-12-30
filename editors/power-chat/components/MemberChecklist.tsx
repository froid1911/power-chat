import { useState } from "react";
import type { Member } from "../lib/server.js";
import { AuthorBadge, Avatar, inputClass } from "./ui.js";

/** Whether a member's name holds what was typed. */
export function matches(member: Member, query: string): boolean {
  return member.name.toLowerCase().includes(query.trim().toLowerCase());
}

/** A searchable list of members to tick, for choosing who joins a private channel. */
export function MemberChecklist({
  members,
  selected,
  onChange,
}: {
  members: Member[];
  selected: Set<string>;
  onChange: (selected: Set<string>) => void;
}) {
  const [query, setQuery] = useState("");
  const shown = members.filter((m) => matches(m, query));
  return (
    <div>
      <input
        className={inputClass}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search members"
        aria-label="Search members"
      />
      <ul className="pc-scroll mt-2 max-h-44 overflow-y-auto rounded-lg border border-[var(--pc-line)]">
        {shown.length === 0 && (
          <li className="px-3 py-3 text-[13px] text-[var(--pc-text-3)]">
            {members.length === 0
              ? "There is no one else to choose yet."
              : "No one by that name."}
          </li>
        )}
        {shown.map((member) => {
          const on = selected.has(member.id);
          return (
            <li key={member.id}>
              <label className="flex cursor-pointer items-center gap-3 px-3 py-2 hover:bg-[var(--pc-hover)] pointer-coarse:min-h-11">
                <input
                  type="checkbox"
                  checked={on}
                  onChange={() => {
                    const next = new Set(selected);
                    if (on) next.delete(member.id);
                    else next.add(member.id);
                    onChange(next);
                  }}
                  className="h-4 w-4 accent-[var(--pc-amber)]"
                />
                <Avatar
                  userId={member.id}
                  name={member.name}
                  color={member.avatarColor}
                  size={26}
                />
                <span className="truncate text-[14px]">{member.name}</span>
                <AuthorBadge authorId={member.id} />
              </label>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
