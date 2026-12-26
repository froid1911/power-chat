/** What the pages about bots share. */
import type { ReactNode } from "react";
import type { Bot, BotInput } from "../lib/api.js";
import { doingOf, usd } from "../lib/bots.js";
import type { PageProps } from "./settings-parts.js";
import { Avatar } from "./ui.js";
import { Doing } from "./webhook-parts.js";

export type BotPageProps = PageProps & {
  bot: Bot;
  /** Changes it; what the server answers shows. False when it was refused. */
  change: (work: () => Promise<Bot>) => Promise<boolean>;
  /** Saves some of what is set for it, and leaves the rest. */
  save: (changes: Partial<BotInput>) => Promise<boolean>;
};

export function BotAvatar({ bot, size }: { bot: Bot; size: number }) {
  return (
    <Avatar
      userId={bot.memberId}
      picture={bot.picture}
      name={bot.name}
      color={bot.color}
      size={size}
    />
  );
}

export const BotStandingLine = ({ bot }: { bot: Bot }) => (
  <Doing {...doingOf(bot)} />
);

/** Null where it costs no money: a plan or a model on somebody's computer. */
export const spentOf = (bot: Bot): string | null =>
  bot.ai?.computer
    ? null
    : `${usd(bot.spentMonthUsd)} of ${usd(bot.monthlyLimitUsd)} this month`;

/** Said in passing, or as a warning that should be noticed. */
export function Notice({
  warns = false,
  children,
}: {
  warns?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={`mb-3 rounded-lg px-3 py-2 text-[13.5px] leading-5 ${warns ? "bg-[var(--pc-amber-glow)]" : "bg-[var(--pc-raised)] text-[var(--pc-text-2)]"}`}
    >
      {children}
    </div>
  );
}

/** One of several, as a card. Its words are what is chosen. */
export function Card({
  chosen,
  onChoose,
  disabled,
  children,
}: {
  chosen: boolean;
  onChoose: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={chosen}
      disabled={disabled}
      onClick={onChoose}
      className={`flex min-w-0 flex-col items-stretch rounded-xl border px-3 py-2.5 text-left disabled:opacity-60 ${
        chosen
          ? "border-[var(--pc-amber)] bg-[var(--pc-amber-glow)]"
          : "border-[var(--pc-line)] hover:bg-[var(--pc-hover)]"
      }`}
    >
      {children}
    </button>
  );
}

/** A switch with what it means beside it. */
export function Setting({
  title,
  hint,
  children,
}: {
  title: string;
  hint: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-2">
      <div className="min-w-0">
        <p className="text-[14px] font-medium">{title}</p>
        <p className="text-[12.5px] leading-[1.45] text-[var(--pc-text-2)]">
          {hint}
        </p>
      </div>
      {children}
    </div>
  );
}

/** A fact about it, in a list of them. */
export function Line({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <>
      <dt className="text-[var(--pc-text-3)]">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </>
  );
}
