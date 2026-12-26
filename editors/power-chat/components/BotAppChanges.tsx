/** What a bot may change in an app that it reads: each kind for itself. */
import { useId, useState } from "react";
import type { Bot, BotApp, BotAppChange, BotChangeMode } from "../lib/api.js";
import { MODES } from "../lib/bot-changes.js";
import { Note, useHeld } from "./settings-parts.js";
import { GhostButton, PrimaryButton } from "./ui.js";
import { focusIt } from "./webhook-parts.js";

export function BotAppChanges({
  app,
  bot,
  isMine,
  busy,
  onSave,
  onCancel,
}: {
  app: BotApp;
  bot: Bot;
  /** Only whoever runs a bot lets it do more: it has their rights. */
  isMine: boolean;
  busy: boolean;
  onSave: (changes: Array<Pick<BotAppChange, "name" | "mode">>) => void;
  onCancel: () => void;
}) {
  const { changes = [] } = app;
  /** What was chosen here, and isn't saved yet. */
  const [chosen, setChosen] = useState<ReadonlyMap<string, BotChangeMode>>(
    new Map(),
  );
  const modeOf = ({ name, mode }: BotAppChange) => chosen.get(name) ?? mode;
  const changed = changes.some((change) => modeOf(change) !== change.mode);
  useHeld(changed);
  return (
    <section>
      <h3
        ref={focusIt}
        tabIndex={-1}
        className="mb-1 text-[15px] font-semibold break-words outline-none!"
      >
        What it may change in {app.name}
      </h3>
      <Note>
        {bot.name} acts with the rights of {bot.ownerName}, who runs it, and
        nobody gets more through it than they have: only somebody who may make a
        change themselves can let it happen.
      </Note>
      {!isMine && (
        <Note>
          So only {bot.ownerName} can let it do more here. You can let it do
          less.
        </Note>
      )}
      <dl className="mb-3 space-y-1 text-[13px] leading-5 text-[var(--pc-text-2)]">
        <div>
          <dt className="inline font-medium text-[var(--pc-text)]">
            {MODES.ASK}:
          </dt>{" "}
          <dd className="inline">
            the chat shows what would change, and nothing happens until somebody
            says yes.
          </dd>
        </div>
        {changes.some(({ careful }) => !careful) && (
          <div>
            <dt className="inline font-medium text-[var(--pc-text)]">
              {MODES.DIRECT}:
            </dt>{" "}
            <dd className="inline">
              it happens as soon as somebody who may do it asks for it, saying
              exactly what they want. For others, in jobs at set times, and
              wherever the bot worked something out itself, it still asks first.
            </dd>
          </div>
        )}
      </dl>
      <ul className="mb-4 divide-y divide-[var(--pc-line)] rounded-xl border border-[var(--pc-line)]">
        {changes.map((change) => (
          <Kind
            key={change.name}
            change={change}
            mode={modeOf(change)}
            most={isMine ? "DIRECT" : change.mode}
            busy={busy}
            onChoose={(mode) =>
              setChosen((now) => new Map(now).set(change.name, mode))
            }
          />
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <PrimaryButton
          className="pointer-coarse:min-h-11"
          disabled={busy || !changed}
          onClick={() =>
            onSave(
              changes.map((change) => ({
                name: change.name,
                mode: modeOf(change),
              })),
            )
          }
        >
          Save
        </PrimaryButton>
        <GhostButton className="pointer-coarse:min-h-11" onClick={onCancel}>
          Cancel
        </GhostButton>
      </div>
    </section>
  );
}

/** From nothing to all. */
const ORDER: BotChangeMode[] = ["OFF", "ASK", "DIRECT"];

function Kind({
  change: { label, about, careful },
  mode,
  most,
  busy,
  onChoose,
}: {
  change: BotAppChange;
  mode: BotChangeMode;
  /** No more than this can be chosen. */
  most: BotChangeMode;
  busy: boolean;
  onChoose: (mode: BotChangeMode) => void;
}) {
  const ids = useId();
  const modes = careful ? ORDER.slice(0, 2) : ORDER;
  return (
    <li>
      <fieldset
        disabled={busy}
        aria-describedby={`${ids}-about`}
        className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3 py-3"
      >
        <legend className="sr-only">{label}</legend>
        <div id={`${ids}-about`} className="min-w-0 flex-1 basis-56">
          <p
            aria-hidden="true"
            className="text-[14px] font-medium [overflow-wrap:anywhere]"
          >
            {label}
          </p>
          <p className="text-[12.5px] leading-[1.45] text-[var(--pc-text-2)] [overflow-wrap:anywhere]">
            {about}
          </p>
          {careful && (
            <p className="text-[12.5px] leading-[1.45] text-[var(--pc-amber)]">
              Never right away: it can't be undone, or much depends on it.
            </p>
          )}
        </div>
        <div className="flex rounded-lg bg-[var(--pc-rail)] p-0.5 max-sm:w-full!">
          {modes.map((one) => (
            <label
              key={one}
              className="flex cursor-pointer items-center justify-center rounded-md px-3 py-1.5 text-[13px] leading-5 font-medium whitespace-nowrap text-[var(--pc-text-2)] hover:text-[var(--pc-text)] has-disabled:cursor-default has-disabled:opacity-50 has-checked:bg-[var(--pc-raised)] has-checked:text-[var(--pc-text)] has-focus-visible:outline-2 has-focus-visible:outline-[var(--pc-amber)] max-sm:flex-1! max-sm:px-2! pointer-coarse:min-h-11"
            >
              <input
                type="radio"
                name={`${ids}-mode`}
                className="sr-only"
                checked={mode === one}
                disabled={ORDER.indexOf(one) > ORDER.indexOf(most)}
                onChange={() => onChoose(one)}
              />
              {MODES[one]}
            </label>
          ))}
        </div>
      </fieldset>
    </li>
  );
}
