/** Above the box: that @here won't count from whoever writes it, and who can change that. */
import { peopleAmong } from "../lib/bots.js";
import { meansAll } from "../lib/mentions.js";
import { mentionsIn } from "../lib/message-text.js";
import { useNames } from "../lib/profiles.js";
import { can, type ServerState } from "../lib/server.js";
import { LINE } from "./BotHint.js";

export function HereHint({
  text,
  state,
}: {
  /** What is being written. */
  text: string;
  state: ServerState;
}) {
  const nameOf = useNames();
  const word = mentionsIn(text).find(meansAll);
  if (!word) return null;
  const admins = peopleAmong(state.members)
    .filter(({ id }) => can(state, id, "ADMINISTRATOR"))
    .slice(0, 2)
    .map(({ id, name }) => nameOf(id, name));
  return (
    <div role="status" className={LINE}>
      <span className="min-w-0 py-1 [overflow-wrap:anywhere]">
        {`@${word} won't notify everyone in this channel. ${admins.join(" or ") || "An admin"} can allow it.`}
      </span>
    </div>
  );
}
