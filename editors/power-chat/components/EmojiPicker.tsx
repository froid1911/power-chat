import { useEffect, useRef, useState } from "react";

const EMOJIS: Array<[string, string]> = [
  ["🔥", "fire"],
  ["🚀", "rocket"],
  ["👀", "eyes"],
  ["😂", "joy laugh"],
  ["💜", "heart purple"],
  ["✅", "check done"],
  ["🎉", "tada party"],
  ["⚡", "zap bolt power"],
  ["👍", "thumbs up yes"],
  ["👎", "thumbs down no"],
  ["🙏", "pray thanks"],
  ["🧠", "brain smart"],
  ["🤯", "mind blown"],
  ["😄", "smile happy"],
  ["😅", "sweat"],
  ["😭", "sob cry"],
  ["🤔", "thinking hmm"],
  ["😎", "cool sunglasses"],
  ["🥲", "smile tear"],
  ["😴", "sleep"],
  ["🤝", "handshake deal"],
  ["👋", "wave hello"],
  ["💯", "hundred"],
  ["✨", "sparkles"],
  ["🐛", "bug"],
  ["🛠️", "tools build"],
  ["🚢", "ship"],
  ["☕", "coffee"],
  ["🍕", "pizza"],
  ["🌙", "moon night"],
  ["☀️", "sun morning"],
  ["❤️", "heart red"],
  ["🫡", "salute"],
  ["💀", "skull dead"],
  ["🙌", "hands raise"],
  ["👏", "clap"],
  ["🤖", "robot bot"],
  ["📈", "chart up"],
  ["📉", "chart down"],
  ["🧪", "test lab"],
  ["📦", "package"],
  ["🔒", "lock secure"],
  ["⏳", "waiting"],
  ["❓", "question"],
  ["❗", "exclamation"],
  ["🟢", "green"],
  ["🟠", "orange"],
  ["🔴", "red"],
];

export const QUICK_REACTIONS = ["🔥", "👍", "😂", "🚀"];

export function EmojiPicker({
  onPick,
  onClose,
  align = "right",
}: {
  onPick: (emoji: string) => void;
  onClose: () => void;
  align?: "left" | "right";
}) {
  const [query, setQuery] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [onClose]);
  const list = EMOJIS.filter(([, names]) =>
    names.includes(query.toLowerCase().trim()),
  );
  return (
    <div
      ref={ref}
      className={`pc-panel-in absolute bottom-full z-30 mb-2 w-[296px] rounded-xl border border-[var(--pc-line)] bg-[var(--pc-side)] p-2 shadow-[0_16px_48px_rgba(0,0,0,0.45)] ${align === "right" ? "right-0" : "left-0"}`}
    >
      <input
        autoFocus
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Find an emoji"
        aria-label="Find an emoji"
        className="mb-2 w-full rounded-md bg-[var(--pc-rail)] px-2.5 py-1.5 text-sm outline-none placeholder:text-[var(--pc-text-3)]"
      />
      <div className="grid grid-cols-8 gap-0.5">
        {list.map(([emoji, names]) => (
          <button
            key={emoji}
            type="button"
            title={names.split(" ")[0]}
            aria-label={names.split(" ")[0]}
            onClick={() => onPick(emoji)}
            className="flex h-8 w-8 items-center justify-center rounded-md text-[20px] hover:bg-[var(--pc-hover)]"
          >
            {emoji}
          </button>
        ))}
        {list.length === 0 && (
          <p className="col-span-8 px-1 py-2 text-sm text-[var(--pc-text-3)]">
            No emoji matches that.
          </p>
        )}
      </div>
    </div>
  );
}
