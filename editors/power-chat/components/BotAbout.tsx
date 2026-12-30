/** Who a bot is: name, picture, what it is for, and how it should answer. */
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import {
  type About,
  MAX_BOT_NAME,
  MAX_EXAMPLE,
  MAX_EXAMPLES,
  MAX_INSTRUCTIONS,
  MAX_PURPOSE,
  sameAbout,
  tidy,
  typedSince,
} from "../lib/bots.js";
import { longDay } from "../lib/bots.js";
import { type Called, freeName, takenBy } from "../lib/bot-names.js";
import { AVATAR_COLORS } from "../lib/identity.js";
import { nameProblem } from "../lib/names.js";
import type { ServerState } from "../lib/server.js";
import { type BotPageProps, Notice } from "./bot-parts.js";
import { Swatches } from "./Dialogs.js";
import { Confirm, Note, useHeld } from "./settings-parts.js";
import { Field, GhostButton, inputClass, PrimaryButton } from "./ui.js";
import { Hint, PictureField, Problem } from "./WebhookForm.js";

/** Why these can't be saved yet, or null. */
export function aboutProblem(
  state: ServerState,
  ownId: string | null,
  { name }: About,
): string | null {
  if (!name.trim()) return "Give it a name.";
  const taken = nameProblem(state.members, ownId, name);
  return taken && `${taken} Pick another name.`;
}

export function AboutFields({
  state,
  services,
  ownId,
  about,
  tried,
  onChange,
}: {
  state: ServerState;
  /** The services here: each hears what begins with its word. */
  services: readonly Called[];
  /** Its member id; null while it is made. */
  ownId: string | null;
  about: About;
  /** How often it was sent with something missing. */
  tried: number;
  onChange: (changes: Partial<About>) => void;
}) {
  const ids = useId();
  const nameRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (tried) nameRef.current?.focus();
  }, [tried]);
  const problem =
    about.name.trim() || tried ? aboutProblem(state, ownId, about) : null;
  const heard = problem ? undefined : takenBy(about.name, services);
  const free = heard && freeName(about.name, state, services);
  const left = MAX_INSTRUCTIONS - about.instructions.length;
  // One empty field more than there are questions, up to the most.
  const examples = [...about.examples, ""].slice(0, MAX_EXAMPLES);
  return (
    <>
      <Field label="Name">
        <input
          ref={nameRef}
          className={inputClass}
          value={about.name}
          maxLength={MAX_BOT_NAME}
          placeholder="Ada"
          autoComplete="off"
          aria-invalid={problem ? true : undefined}
          aria-describedby={`${ids}-name`}
          onChange={(e) => onChange({ name: e.target.value })}
        />
      </Field>
      {problem ? (
        <Problem id={`${ids}-name`}>{problem}</Problem>
      ) : (
        <Hint id={`${ids}-name`}>People ask it by this name, with an @.</Hint>
      )}
      {heard && (
        <div role="status" className="-mt-1 mb-4">
          <Notice warns>
            @{heard.word} already calls {heard.name}, which a service answers
            for. A message that begins with @{heard.word} goes to that service,
            even when somebody means this bot.
            {free && (
              <span className="mt-1 -ml-2 block">
                <GhostButton
                  className="px-2! py-1! text-[var(--pc-amber)]! pointer-coarse:min-h-11"
                  onClick={() => onChange({ name: free })}
                >
                  Call it {free}
                </GhostButton>
              </span>
            )}
          </Notice>
        </div>
      )}
      <PictureField
        name={about.name}
        color={about.color ?? AVATAR_COLORS[1]}
        picture={about.picture}
        onChange={(picture) => onChange({ picture })}
      />
      <div className="mb-4">
        <span className="mb-1.5 block text-[13px] font-medium text-[var(--pc-text-2)]">
          Color
        </span>
        <Swatches
          value={about.color ?? AVATAR_COLORS[1]}
          onChange={(color) => onChange({ color })}
        />
      </div>
      <Field label="What it is for">
        <input
          className={inputClass}
          value={about.purpose}
          maxLength={MAX_PURPOSE}
          placeholder="Answers questions about what we wrote"
          autoComplete="off"
          aria-describedby={`${ids}-purpose`}
          onChange={(e) => onChange({ purpose: e.target.value })}
        />
      </Field>
      <Hint id={`${ids}-purpose`}>
        One line. Everyone sees it on the bot's card.
      </Hint>
      <Field label="What it should do">
        <textarea
          className={`${inputClass} min-h-32 resize-y leading-[1.45]`}
          rows={6}
          value={about.instructions}
          maxLength={MAX_INSTRUCTIONS}
          aria-describedby={`${ids}-instructions`}
          onChange={(e) => onChange({ instructions: e.target.value })}
        />
      </Field>
      <Hint id={`${ids}-instructions`}>
        In your own words, as you would tell a new colleague.
        {left < 500 && ` ${left} letters left.`}
      </Hint>
      <fieldset className="mb-5">
        <legend className="mb-1.5 block text-[13px] font-medium text-[var(--pc-text-2)]">
          Questions one can ask it
        </legend>
        <div className="space-y-2">
          {examples.map((example, i) => (
            <input
              key={i}
              className={inputClass}
              value={example}
              maxLength={MAX_EXAMPLE}
              aria-label={`Question ${i + 1}`}
              placeholder={i === 0 ? "What did we decide last week?" : ""}
              autoComplete="off"
              onChange={(e) =>
                onChange({
                  examples: examples
                    .map((old, at) => (at === i ? e.target.value : old))
                    // Only the empty field at the end is left out again.
                    .filter((text, at) => text || at < about.examples.length),
                })
              }
            />
          ))}
        </div>
        <p className="mt-1.5 text-[12.5px] text-[var(--pc-text-2)]">
          They show on its card, up to {MAX_EXAMPLES}.
        </p>
      </fieldset>
    </>
  );
}

export function BotAbout({
  state,
  services,
  bot,
  busy,
  save,
  onDelete,
}: BotPageProps & {
  services: readonly Called[];
  onDelete: () => void;
}) {
  /** Only what is changed here: the rest shows as it is now. */
  const [changes, setChanges] = useState<Partial<About>>({});
  const [tried, setTried] = useState(0);
  const [saved, setSaved] = useState(false);
  const about: About = { ...bot, ...changes };
  const dirty = !sameAbout(about, bot);
  useHeld(dirty);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (aboutProblem(state, bot.memberId, about)) {
      setTried(tried + 1);
      return;
    }
    const { name, color, picture, purpose, instructions, examples } =
      tidy(about);
    void save({ name, color, picture, purpose, instructions, examples }).then(
      (ok) => {
        if (!ok) return;
        setChanges((now) => typedSince(now, changes));
        setSaved(true);
      },
    );
  };
  return (
    <>
      <form onSubmit={submit} className="max-w-lg">
        <AboutFields
          state={state}
          services={services}
          ownId={bot.memberId}
          about={about}
          tried={tried}
          onChange={(more) => {
            setSaved(false);
            // A picture comes when it is read, after what was typed meanwhile.
            setChanges((now) => ({ ...now, ...more }));
          }}
        />
        <div className="flex flex-wrap items-center gap-2">
          <PrimaryButton
            className="pointer-coarse:min-h-11"
            type="submit"
            disabled={busy || !dirty}
          >
            Save changes
          </PrimaryButton>
          {dirty && (
            <GhostButton
              className="pointer-coarse:min-h-11"
              disabled={busy}
              onClick={() => setChanges({})}
            >
              Undo them
            </GhostButton>
          )}
          <span
            role="status"
            className="text-[13px] text-[var(--pc-text-2)] empty:hidden"
          >
            {saved && !dirty ? "Saved" : ""}
          </span>
        </div>
      </form>
      <section className="mt-6 border-t border-[var(--pc-line)] pt-4">
        <Note>
          {bot.ownerName} runs it, and it stops when they are no longer an
          administrator. Added on {longDay(bot.createdAt)}.
        </Note>
        <Confirm
          label="Delete"
          className="-ml-2 pointer-coarse:min-h-11"
          describe={`Delete ${bot.name}`}
          confirm="Delete the bot"
          busy={busy}
          question={
            bot.ai?.computer
              ? "It leaves the chat, which can't be undone. The computer stays linked, and the messages it wrote stay."
              : "It leaves the chat and its key is deleted, which can't be undone. The messages it wrote stay."
          }
          onConfirm={onDelete}
        />
      </section>
    </>
  );
}
