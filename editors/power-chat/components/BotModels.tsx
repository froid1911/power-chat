/** Which AI answers for a bot: three suggestions, and all others to look through. */
import {
  memo,
  useCallback,
  useDeferredValue,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import type { BotModel } from "../lib/api.js";
import {
  companiesOf,
  filterModels,
  type ModelFilter,
  priceInWords,
  readsInWords,
  SUGGESTED,
  isRuledOut,
  looksNothingUp,
  suggestionsAmong,
} from "../lib/bots.js";
import { plainError } from "../lib/plain-error.js";
import { type BotPageProps, Card, Notice } from "./bot-parts.js";
import { CheckIcon } from "./icons.js";
import { countOf, Heading, Note, smallSelect } from "./settings-parts.js";
import { GhostButton, inputClass } from "./ui.js";

const ALL: ModelFilter = {
  query: "",
  pictures: false,
  free: false,
  company: "",
};

export function BotModels({
  me,
  api,
  serverId,
  bot,
  busy,
  save,
}: BotPageProps) {
  const provider = bot.ai?.provider;
  const computer = bot.ai?.computer ?? null;
  /** A new key may see other models, and so may another computer. */
  const keySetAt = bot.ai?.keySetAt ?? `${computer?.id} ${computer?.offerId}`;
  /** A computer tells its models only while it is on, and only to its owner. */
  const tells =
    !computer || (computer.isMine && computer.isOn && computer.ready !== false);
  const [round, setRound] = useState(0);
  const asked = `${provider} ${keySetAt} ${round}`;
  const [answer, setAnswer] = useState<{
    asked: string;
    models?: BotModel[];
    error?: string;
  } | null>(null);
  // What came for another key isn't shown for this one.
  const { models, error } = answer?.asked === asked ? answer : {};
  useEffect(() => {
    if (!provider || !tells) return;
    let live = true;
    api
      .botModels(serverId, me.id, provider, bot.id)
      .then((all) => live && setAnswer({ asked, models: all }))
      .catch(
        (e: Error) =>
          live && setAnswer({ asked, error: plainError(e, "load the models") }),
      );
    return () => {
      live = false;
    };
  }, [api, serverId, me.id, provider, tells, bot.id, asked]);
  if (!provider) return null;
  const chosen = models?.find((model) => model.id === bot.model);
  // A handful needs no search.
  const isFew = !!computer && !!models && models.length <= 6;
  const suggestions = isFew
    ? models
    : computer
      ? []
      : suggestionsAmong(models ?? []);
  const choose = (model: BotModel) => {
    if (!busy && model.id !== bot.model) void save({ model: model.id });
  };
  return (
    <section>
      <Heading>Model</Heading>
      <Note>
        The AI that answers.
        {tells &&
          " You can change it at any time, and the next answer comes from the new one."}
      </Note>
      <p className="mb-3 text-[14px]" role="status">
        {bot.model ? (
          <>
            It uses{" "}
            <strong className="break-words">
              {chosen?.name ?? bot.modelName ?? bot.model}
            </strong>
            {chosen && !computer && `, ${priceInWords(chosen)}`}.
          </>
        ) : tells ? (
          "Choose one: it can't answer without."
        ) : (
          "It has none yet, and can't answer without."
        )}
      </p>
      {models && bot.model && !chosen && (
        <Notice warns>
          {computer
            ? "This model isn't there any more. Choose another one."
            : "This model is no longer offered with this key. Choose another one."}
        </Notice>
      )}
      {!tells ? (
        <Note>
          {computer?.isMine
            ? "You can change it once your computer answers again."
            : `Only ${computer?.ownerName} can change it.`}
        </Note>
      ) : error ? (
        <>
          <Notice warns>{error}</Notice>
          <GhostButton onClick={() => setRound(round + 1)}>
            Try again
          </GhostButton>
        </>
      ) : !models ? (
        <Note>Loading the models…</Note>
      ) : models.length === 0 ? (
        <>
          <Note>
            {computer
              ? "There is no model yet. Load one on your computer."
              : "There is no model that this key may use."}
          </Note>
          {computer && (
            <GhostButton onClick={() => setRound(round + 1)}>
              Look again
            </GhostButton>
          )}
        </>
      ) : (
        <>
          {suggestions.length > 0 && (
            <div className="mb-5 grid grid-cols-[repeat(auto-fit,minmax(170px,1fr))] gap-2">
              {suggestions.map((model) => (
                <Card
                  key={model.id}
                  chosen={model.id === bot.model}
                  disabled={busy}
                  onChoose={() => choose(model)}
                >
                  {!computer && (
                    <span className="flex items-center justify-between text-[12px] font-semibold text-[var(--pc-amber)]">
                      {model.suggested && SUGGESTED[model.suggested]}
                      {model.id === bot.model && <CheckIcon size={15} />}
                    </span>
                  )}
                  <span className="block text-[14.5px] font-semibold break-words">
                    {model.name}
                  </span>
                  <span className="block text-[12.5px] text-[var(--pc-text-2)]">
                    {model.company}
                  </span>
                  {!computer && (
                    <span className="mt-1.5 block text-[12.5px] first-letter:uppercase">
                      {priceInWords(model)}
                    </span>
                  )}
                  <span className="block text-[12.5px] text-[var(--pc-text-2)]">
                    {readsInWords(model)}
                  </span>
                  {looksNothingUp(model) && (
                    <span className="block text-[12.5px] text-[var(--pc-text-2)]">
                      {looksNothingUp(model)}
                    </span>
                  )}
                </Card>
              ))}
            </div>
          )}
          {!isFew && (
            <AllModels
              models={models}
              chosenId={bot.model}
              isStrict={bot.strictPrivacy && !computer}
              hasPrices={!computer}
              onChoose={choose}
            />
          )}
        </>
      )}
    </section>
  );
}

function AllModels({
  models,
  chosenId,
  isStrict,
  hasPrices,
  onChoose,
}: {
  models: BotModel[];
  chosenId: string | null;
  /** Whether only those will do that are offered by who keeps nothing. */
  isStrict: boolean;
  /** Whether they cost money by the answer. */
  hasPrices: boolean;
  onChoose: (model: BotModel) => void;
}) {
  const ids = useId();
  const [filter, setFilter] = useState(ALL);
  // Typing stays quick, and the list follows.
  const asked = useDeferredValue(filter);
  const found = useMemo(() => filterModels(models, asked), [models, asked]);
  const companies = useMemo(() => companiesOf(models), [models]);
  const [marked, setMarked] = useState<string | null>(null);
  const at = found.findIndex((model) => model.id === marked);
  const list = useRef<HTMLUListElement>(null);
  const change = (more: Partial<ModelFilter>) => {
    setFilter({ ...filter, ...more });
    setMarked(null);
    list.current?.scrollTo({ top: 0 });
  };
  const mark = (index: number) => {
    const model = found[Math.max(0, Math.min(found.length - 1, index))];
    if (!model) return;
    setMarked(model.id);
    document
      .getElementById(`${ids}-${model.id}`)
      ?.scrollIntoView({ block: "nearest" });
  };
  const newest = useRef(onChoose);
  useEffect(() => {
    newest.current = onChoose;
  });
  const choose = useCallback((model: BotModel) => {
    setMarked(model.id);
    newest.current(model);
  }, []);
  const chip = (what: "pictures" | "free", label: string) => (
    <button
      type="button"
      aria-pressed={filter[what]}
      onClick={() => change({ [what]: !filter[what] })}
      className={`rounded-full border px-3 py-1 text-[13px] pointer-coarse:min-h-11! ${
        filter[what]
          ? "border-[var(--pc-amber)] bg-[var(--pc-amber-glow)]"
          : "border-[var(--pc-line)] text-[var(--pc-text-2)] hover:bg-[var(--pc-hover)]"
      }`}
    >
      {label}
    </button>
  );
  return (
    <>
      <h4 id={`${ids}-all`} className="mb-2 text-[14px] font-semibold">
        All models
      </h4>
      <input
        className={`${inputClass} mb-2`}
        role="combobox"
        aria-expanded="true"
        aria-controls={`${ids}-list`}
        aria-autocomplete="list"
        aria-activedescendant={at >= 0 ? `${ids}-${marked}` : undefined}
        aria-label="Search all models"
        placeholder="Search by name or company"
        autoComplete="off"
        spellCheck={false}
        value={filter.query}
        onChange={(e) => change({ query: e.target.value })}
        onKeyDown={(e) => {
          const by = { ArrowDown: 1, ArrowUp: -1, PageDown: 8, PageUp: -8 }[
            e.key
          ];
          if (by) {
            e.preventDefault();
            mark(at < 0 ? 0 : at + by);
          } else if (e.key === "Enter") {
            e.preventDefault();
            const model = at >= 0 ? found[at] : undefined;
            if (model && !isRuledOut(model, isStrict)) choose(model);
          } else if (e.key === "Escape" && filter.query) {
            // Clears the search first, before it closes the settings.
            e.stopPropagation();
            e.nativeEvent.stopImmediatePropagation();
            change({ query: "" });
          }
        }}
      />
      <div className="mb-2 flex flex-wrap items-center gap-2">
        {chip("pictures", "Reads pictures")}
        {hasPrices && chip("free", "Free")}
        {companies.length > 1 && (
          <select
            className={`${smallSelect} max-w-44 pointer-coarse:min-h-11!`}
            aria-label="Company"
            value={filter.company}
            onChange={(e) => change({ company: e.target.value })}
          >
            <option value="">Every company</option>
            {companies.map((company) => (
              <option key={company}>{company}</option>
            ))}
          </select>
        )}
        <span
          role="status"
          className="ml-auto text-[12.5px] text-[var(--pc-text-3)]"
        >
          {found.length === models.length
            ? countOf(models.length, "model")
            : `${found.length} of ${countOf(models.length, "model")}`}
        </span>
      </div>
      {found.length === 0 ? (
        <div className="rounded-xl border border-[var(--pc-line)] p-4 text-center">
          <Note>No model fits that.</Note>
          <GhostButton onClick={() => change(ALL)}>Show all again</GhostButton>
        </div>
      ) : (
        <ul
          ref={list}
          id={`${ids}-list`}
          role="listbox"
          aria-labelledby={`${ids}-all`}
          className="pc-scroll max-h-[min(380px,55vh)] overflow-y-auto overscroll-contain rounded-xl border border-[var(--pc-line)]"
        >
          {found.map((model) => (
            <Row
              key={model.id}
              id={`${ids}-${model.id}`}
              model={model}
              chosen={model.id === chosenId}
              marked={model.id === marked}
              ruledOut={isRuledOut(model, isStrict)}
              hasPrice={hasPrices}
              onChoose={choose}
            />
          ))}
        </ul>
      )}
    </>
  );
}

/** Drawn only where it is in sight: there may be five hundred. */
const Row = memo(function Row({
  id,
  model,
  chosen,
  marked,
  ruledOut,
  hasPrice,
  onChoose,
}: {
  id: string;
  model: BotModel;
  chosen: boolean;
  marked: boolean;
  ruledOut: boolean;
  hasPrice: boolean;
  onChoose: (model: BotModel) => void;
}) {
  return (
    // The keys are the search field's, which has the keyboard.
    // eslint-disable-next-line jsx-a11y/click-events-have-key-events
    <li
      id={id}
      role="option"
      aria-selected={chosen}
      aria-disabled={ruledOut}
      onClick={() => ruledOut || onChoose(model)}
      className={`flex items-center gap-3 border-b border-[var(--pc-line)] px-3 py-2 text-[13.5px] [contain-intrinsic-size:auto_57px] [content-visibility:auto] last:border-b-0! ${ruledOut ? "cursor-not-allowed" : "cursor-pointer hover:bg-[var(--pc-hover)]"} ${
        marked
          ? "bg-[var(--pc-hover)] ring-1 ring-[var(--pc-amber)] ring-inset"
          : ""
      }`}
    >
      <span className="min-w-0 flex-1">
        <span
          className={`block truncate font-medium ${chosen ? "text-[var(--pc-amber)]" : ruledOut ? "text-[var(--pc-text-3)]" : ""}`}
        >
          {model.name}
        </span>
        <span className="block truncate text-[12.5px] text-[var(--pc-text-2)] max-md:whitespace-normal!">
          {model.company && `${model.company}. `}
          {ruledOut
            ? "Its companies keep what is sent, which you don't allow below"
            : [readsInWords(model), looksNothingUp(model)]
                .filter(Boolean)
                .join(". ")}
        </span>
      </span>
      {hasPrice && (
        <span className="max-w-[40%] shrink-0 text-right text-[12.5px] text-[var(--pc-text-2)] first-letter:uppercase">
          {priceInWords(model)}
        </span>
      )}
      {chosen && (
        <CheckIcon size={16} className="shrink-0 text-[var(--pc-amber)]" />
      )}
    </li>
  );
});
