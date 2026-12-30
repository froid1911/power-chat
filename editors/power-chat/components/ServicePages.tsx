/** The pages of one bot that somebody's own service answers for. */
import { useState } from "react";
import type { OutgoingSettings, OutgoingWebhook } from "../lib/services-api.js";
import type { GuideId } from "../lib/connect-guide.js";
import { changedIn } from "../lib/outgoing.js";
import type { Gone } from "./BotList.js";
import { OutgoingDetails } from "./OutgoingDetails.js";
import { OutgoingForm } from "./OutgoingForm.js";
import type { PageProps } from "./settings-parts.js";

export type ServiceView =
  | { at: "service-new" }
  | { at: "service"; id: string; made?: boolean }
  | { at: "service-change"; id: string };

export function ServicePages({
  view,
  settings,
  change,
  remove,
  onView,
  onAnswer,
  onList,
  ...props
}: PageProps & {
  view: ServiceView;
  settings: OutgoingSettings;
  change: (
    work: () => Promise<OutgoingWebhook>,
    then?: (now: OutgoingWebhook) => void,
  ) => Promise<boolean>;
  remove: (id: string, then: () => void) => Promise<boolean>;
  onView: (view: ServiceView) => void;
  /** The same once the server has answered, unless they went elsewhere. */
  onAnswer: (
    view: ServiceView | { at: "list"; from: string; gone: Gone },
  ) => void;
  /** Back to all bots; with the one that was open. */
  onList: (from?: string) => void;
}) {
  const { state, me, api, serverId, busy } = props;
  // Kept here, so that saving a new bot doesn't lose what was chosen.
  const [guide, setGuide] = useState<GuideId>("any");
  const open =
    "id" in view ? settings.webhooks.find(({ id }) => id === view.id) : null;
  // It is gone meanwhile.
  if (open === undefined) return null;
  if (open === null || view.at !== "service") {
    const id = open?.id ?? null;
    return (
      <OutgoingForm
        key={id ?? "new"}
        state={state}
        meId={me.id}
        settings={settings}
        webhook={open}
        busy={busy}
        guide={guide}
        onGuide={setGuide}
        onSave={(input) =>
          void change(
            () =>
              api.services.save(
                serverId,
                me.id,
                id,
                open ? changedIn(open, input) : input,
              ),
            (now) => onAnswer({ at: "service", id: now.id, made: id === null }),
          )
        }
        onCancel={() => (id ? onView({ at: "service", id }) : onList())}
      />
    );
  }
  return (
    <OutgoingDetails
      key={open.id}
      {...props}
      webhook={open}
      settings={settings}
      made={!!view.made}
      guide={guide}
      onGuide={setGuide}
      change={change}
      onEdit={() => onView({ at: "service-change", id: open.id })}
      onDelete={() =>
        void remove(open.id, () =>
          onAnswer({ at: "list", from: open.id, gone: "DELETED" }),
        )
      }
      onBack={() => onList(open.id)}
    />
  );
}
