/** Who may ask a bot that thinks on somebody's own computer. */
import { listIn } from "../bots/input.js";
import type { BotRow } from "../bots/store.js";

type Askers = Pick<
  BotRow,
  "askers" | "asker_ids" | "direct_askers" | "direct_asker_ids"
>;

/** Nobody but its owner. If it takes no direct messages, that stays. */
export const ownersOnly = ({ direct_askers }: Pick<Askers, "direct_askers">) =>
  ({
    askers: "OWNER",
    asker_ids: "[]",
    direct_askers: direct_askers === "NOBODY" ? "NOBODY" : "OWNER",
    direct_asker_ids: "[]",
  }) as const;

const RANK = { NOBODY: 0, OWNER: 1, PEOPLE: 2, EVERYONE: 3 };

/** Whether people could ask it who couldn't before. */
export function widens(
  before: Askers,
  after: Askers,
  /** Whether somebody may write to it directly, as it is before. */
  mayWrite: (userId: string) => boolean,
): boolean {
  const isMore = (
    [was, wasIds]: [keyof typeof RANK, string],
    [is, isIds]: [keyof typeof RANK, string],
  ) => {
    if (is !== "PEOPLE" || was === "EVERYONE") return RANK[is] > RANK[was];
    const known = was === "PEOPLE" ? listIn(wasIds) : [];
    return listIn(isIds).some((id) => !known.includes(id));
  };
  // Directly, "everyone" are only those who may ask it in one of its channels.
  const isNamedAnew =
    before.direct_askers === "EVERYONE" &&
    after.direct_askers === "PEOPLE" &&
    listIn(after.direct_asker_ids).some((id) => !mayWrite(id));
  return (
    isNamedAnew ||
    isMore(
      [before.askers, before.asker_ids],
      [after.askers, after.asker_ids],
    ) ||
    isMore(
      [before.direct_askers, before.direct_asker_ids],
      [after.direct_askers, after.direct_asker_ids],
    )
  );
}
