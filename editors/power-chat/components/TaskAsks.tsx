/** On top of the text box: a bot waits for an answer from whoever writes here. */
import type { BotTask } from "../lib/api.js";
import { asksLine } from "../lib/task-words.js";

export function TaskAsks({
  tasks,
  nameOf,
  onOpen,
}: {
  /** Those that ask the person looking, the oldest first. */
  tasks: readonly BotTask[];
  nameOf: (botId: string) => string;
  onOpen: (taskId: string) => void;
}) {
  const [first] = tasks;
  const line = asksLine(tasks, nameOf);
  if (!first || !line) return null;
  return (
    <div role="status">
      <button
        type="button"
        aria-label={`${line}. Open`}
        title={line}
        onClick={() => onOpen(first.id)}
        className="group flex min-h-9 w-full items-center gap-2.5 rounded-t-xl border border-b-0 border-[var(--pc-amber)] bg-[var(--pc-side)] px-3 text-left text-[13.5px] text-[var(--pc-amber)] pointer-coarse:min-h-11!"
      >
        <span
          aria-hidden="true"
          className="h-2 w-2 shrink-0 rounded-full bg-[var(--pc-amber)]"
        />
        <span className="min-w-0 flex-1 truncate">{line}</span>
        <span className="shrink-0 font-semibold group-hover:underline!">
          Open
        </span>
      </button>
    </div>
  );
}
