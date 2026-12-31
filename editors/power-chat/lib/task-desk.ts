/**
 * What someone can do about a bot's longer work, for its cards and its room:
 * open it, stop it, answer it. The open chat provides it; without one, such
 * as in a list of pins, a card is only its words.
 */
import { createContext, useCallback, useMemo, useState } from "react";
import type { BotTask } from "./api.js";
import { useChat } from "./chat.js";
import { plainError } from "./plain-error.js";
import { useBotFaces } from "./profiles.js";

export type Rights = {
  stop: boolean;
  /** Only while it asks something. */
  answer: boolean;
  /** Tell it something for its work. */
  add: boolean;
};
export type TaskDesk = {
  /** The one whose room is open. */
  openId: string | null;
  open: (taskId: string) => void;
  isMine: (task: BotTask) => boolean;
  may: (task: BotTask) => Rights;
  /** Resolves once the server was told, whatever it said. */
  stop: (task: BotTask) => Promise<void>;
  /** The question that is being answered, and the option that was chosen. */
  answering: { askId: string; option: number | null } | null;
  /** Whether the answer counted. */
  answer: (
    task: BotTask,
    answer: { option: number } | { text: string },
  ) => Promise<boolean>;
  /** Whether it reached the work. */
  add: (task: BotTask, text: string) => Promise<boolean>;
};
export const TaskDeskContext = createContext<TaskDesk | null>(null);

export function useTaskDesk({
  openId,
  onOpen,
  canStop,
  isAdmin,
  canPost,
  notify,
}: {
  openId: string | null;
  onOpen: (taskId: string) => void;
  /** Whether they may end what someone else asked for. */
  canStop: boolean;
  isAdmin: boolean;
  canPost: boolean;
  notify: (text: string) => void;
}): TaskDesk {
  const { api, me, rooms } = useChat();
  const faces = useBotFaces();
  const [answering, setAnswering] = useState<TaskDesk["answering"]>(null);

  const isMine = useCallback(
    ({ askerId }: BotTask) => askerId === me.id,
    [me.id],
  );
  const may = useCallback(
    (task: BotTask): Rights => {
      const face = faces.get(task.botId);
      const mine = isMine(task);
      const add = canPost && (mine || (face?.mayAsk ?? false));
      // As the server has it: what they say goes to somebody's own computer.
      const asAdmin = isAdmin && (!face?.onComputer || face.mayAsk);
      return {
        stop: mine || face?.owner === me.id || canStop,
        answer: !!task.ask && (mine || asAdmin || (task.ask.anyone && add)),
        add,
      };
    },
    [faces, isMine, me.id, canPost, canStop, isAdmin],
  );
  const stop = useCallback(
    async (task: BotTask) => {
      try {
        await api.stopBot(task.serverId, task.id);
        // The live stream may be down.
        await rooms.load(task.id);
      } catch (e) {
        notify(plainError(e, "stop this task"));
      }
    },
    [api, rooms, notify],
  );
  const answer = useCallback<TaskDesk["answer"]>(
    async (task, given) => {
      if (!task.ask) return false;
      const askId = task.ask.id;
      setAnswering({ askId, option: "option" in given ? given.option : null });
      try {
        const counted = await api.answerBotAsk(task.id, askId, given);
        if (!counted) notify("This question has been answered already.");
        // With it comes who answered, and what. Until then nobody presses twice.
        await rooms.load(task.id);
        return counted;
      } catch (e) {
        notify(plainError(e, "send your answer"));
        return false;
      } finally {
        setAnswering((now) => (now?.askId === askId ? null : now));
      }
    },
    [api, rooms, notify],
  );
  const add = useCallback<TaskDesk["add"]>(
    async (task, text) => {
      try {
        const taken = await api.addToBotTask(task.id, text);
        if (!taken) notify("This task is over, so nothing can be added.");
        await rooms.load(task.id);
        return taken;
      } catch (e) {
        notify(plainError(e, "add this to the task"));
        return false;
      }
    },
    [api, rooms, notify],
  );
  return useMemo(
    () => ({
      openId,
      open: onOpen,
      isMine,
      may,
      stop,
      answering,
      answer,
      add,
    }),
    [openId, onOpen, isMine, may, stop, answering, answer, add],
  );
}
