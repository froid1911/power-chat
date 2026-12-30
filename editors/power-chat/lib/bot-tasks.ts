/**
 * Longer work of bots, as cards show it. The same store knows what is under way
 * in the open channel, card or no card.
 */
import type { BotTask, ChatEvent } from "./api.js";
import { LiveCards } from "./live-cards.js";

type Ask = (
  of: { ids: string[] } | { channelId: string },
) => Promise<BotTask[]>;

export type Tasks = readonly BotTask[];
const NOTHING: Tasks = [];

const ENDED = new Set<BotTask["state"]>(["DONE", "FAILED", "STOPPED"]);
export const isOver = ({ state }: Pick<BotTask, "state">): boolean =>
  ENDED.has(state);

/**
 * The work of a bot that this says is over, if it does. The end of a task that
 * has a card is told only as the task's.
 */
export const endedIn = ({
  kind,
  botWork,
  botTask,
}: ChatEvent): { botId: string } | null => {
  if (kind === "BOT_WORK" && botWork?.state === "DONE") return botWork;
  return kind === "BOT_TASK" && botTask && isOver(botTask) ? botTask : null;
};

export class BotTasks extends LiveCards<BotTask> {
  private readonly lists = new Map<string, Tasks>();

  constructor(private readonly ask: Ask) {
    super((ids) => ask({ ids }), 100);
  }

  protected isOver(task: BotTask): boolean {
    return isOver(task);
  }
  protected isNews(now: BotTask, before: BotTask): boolean {
    return now.revision > before.revision;
  }

  /** What isn't over in a channel, the oldest first; the same until it changes. */
  readonly under = (channelId: string): Tasks => {
    const before = this.lists.get(channelId) ?? NOTHING;
    const now = [...this.known.values()]
      .filter((task) => task?.channelId === channelId && !isOver(task))
      .filter((task) => task !== null)
      .sort((a, b) => a.startedAt.localeCompare(b.startedAt));
    if (
      now.length === before.length &&
      now.every((task, i) => task === before[i])
    )
      return before;
    this.lists.set(channelId, now);
    return now;
  };

  /** What is under way in a channel that was opened, or after a break. */
  async look(channelId: string): Promise<void> {
    const before = this.under(channelId);
    let tasks: BotTask[];
    try {
      tasks = await this.ask({ channelId });
    } catch {
      // The next connection asks again.
      return;
    }
    this.take(tasks);
    const now = new Set(tasks.map(({ id }) => id));
    // It ended while nobody heard of it.
    for (const { id } of before) if (!now.has(id)) this.want(id);
  }

  hear(event: Pick<ChatEvent, "kind" | "botTask" | "messageId">): void {
    if (event.kind === "BOT_TASK" && event.botTask) this.take([event.botTask]);
    else super.hear(event);
  }
}
