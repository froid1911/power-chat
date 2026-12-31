/** What the pages of the server settings share. */
import {
  createContext,
  type ReactNode,
  type Ref,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ChatApi } from "../lib/api.js";
import type { Me } from "../lib/identity.js";
import type { Role, ServerState } from "../lib/server.js";
import { useUnsaved } from "../lib/unsaved.js";
import { DangerButton, GhostButton, Modal, PrimaryButton } from "./ui.js";

export type Action = { type: string; input: Record<string, unknown> };
export type PageProps = {
  state: ServerState;
  me: Me;
  api: ChatApi;
  serverId: string;
  driveId: string | null;
  /**
   * Applies changes; false when they were refused, and the reason shows. With
   * `what` it says what couldn't be done, such as "load this page".
   */
  run: (work: () => Promise<void>, what?: string) => Promise<boolean>;
  manage: (actions: Action[]) => Promise<void>;
  busy: boolean;
  /** Leaves the settings for a message. */
  openMessage?: (channelId: string, messageId: string) => void;
};

export const countOf = (count: number, what: string) =>
  `${count} ${what}${count === 1 ? "" : "s"}`;

/** "Team vault, Sales and Notes" */
export const listed = (names: readonly string[]): string =>
  names.length > 1
    ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`
    : (names[0] ?? "");

export function Note({ children }: { children: ReactNode }) {
  return (
    <p className="mb-3 text-[13px] leading-5 text-[var(--pc-text-2)]">
      {children}
    </p>
  );
}

export function Heading({
  children,
  ref,
}: {
  children: ReactNode;
  /** Takes the keyboard. */
  ref?: Ref<HTMLHeadingElement>;
}) {
  return (
    <h3
      ref={ref}
      tabIndex={ref ? -1 : undefined}
      className="mb-1 text-[15px] font-semibold outline-none!"
    >
      {children}
    </h3>
  );
}

export const smallSelect =
  "rounded-lg border border-[var(--pc-line)] bg-[var(--pc-rail)] px-2 py-1.5 text-[13.5px]";

/** Asks once more, in place, before something that hurts. */
export function Confirm({
  label,
  describe,
  className,
  question,
  confirm,
  busy,
  ready = true,
  onConfirm,
}: {
  label: string;
  /** What a screen reader says, where the label alone is one of many. */
  describe?: string;
  className?: string;
  question: ReactNode;
  confirm: string;
  busy: boolean;
  /** Whether it can be confirmed; what stands in the question says why not. */
  ready?: boolean;
  onConfirm: () => void;
}) {
  const [asking, setAsking] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const answered = useRef(false);
  useEffect(() => {
    // Answered, the keyboard goes on where it was, unless it has a place.
    if (asking || busy || !answered.current) return;
    answered.current = false;
    if (document.activeElement === document.body) button.current?.focus();
  }, [asking, busy]);
  const close = () => {
    answered.current = true;
    setAsking(false);
  };
  if (!asking) {
    return (
      <GhostButton
        ref={button}
        type="button"
        aria-label={describe}
        className={className}
        disabled={busy}
        onClick={() => setAsking(true)}
      >
        {label}
      </GhostButton>
    );
  }
  return (
    <div className="w-full rounded-xl border border-[var(--pc-danger)]/50 p-3">
      <div className="mb-2 text-[13.5px]">{question}</div>
      <div className="flex gap-2">
        <DangerButton
          className="pointer-coarse:min-h-11"
          disabled={busy || !ready}
          onClick={() => {
            close();
            onConfirm();
          }}
        >
          {confirm}
        </DangerButton>
        {/* The button that was pressed is gone: the keyboard goes on here. */}
        <GhostButton
          className="pointer-coarse:min-h-11"
          autoFocus
          onClick={close}
        >
          Cancel
        </GhostButton>
      </div>
    </div>
  );
}

export function RoleChip({ role }: { role: Role }) {
  return (
    <span className="flex items-center gap-1 rounded-full bg-[var(--pc-raised)] px-2 py-0.5 text-[12px]">
      <span
        className="h-2 w-2 rounded-full"
        style={{ background: role.color }}
      />
      {role.name}
    </span>
  );
}

/** Why something doesn't work now, and what helps. */
export function Stopped({
  text,
  action,
  busy,
  quiet = false,
  onAct,
}: {
  text: ReactNode;
  action: string;
  busy: boolean;
  /** Nothing went wrong, something is only missing. */
  quiet?: boolean;
  onAct: () => void;
}) {
  return (
    <div
      className={`mt-3 rounded-xl border p-3 ${quiet ? "border-[var(--pc-line)]" : "border-[var(--pc-danger)]/50"}`}
    >
      <p className="mb-2 text-[13.5px]">{text}</p>
      <PrimaryButton
        className="pointer-coarse:min-h-11"
        disabled={busy}
        onClick={onAct}
      >
        {action}
      </PrimaryButton>
    </div>
  );
}

/** Pages within a page. The arrow keys go from one to the next. */
export function Tabs<T extends string>({
  label,
  tabs,
  value,
  onChange,
}: {
  label: string;
  /** Left out of here, one isn't offered. */
  tabs: Partial<Record<T, string>>;
  value: T;
  onChange: (tab: T) => void;
}) {
  const list = useRef<HTMLDivElement>(null);
  const names = Object.keys(tabs) as T[];
  const at = names.indexOf(value);
  const go = (by: number) => {
    const next = (at + by + names.length) % names.length;
    onChange(names[next]);
  };
  // Not with the key: a question about what isn't saved may come first.
  useLayoutEffect(() => {
    if (list.current?.contains(document.activeElement))
      list.current.querySelectorAll("button")[at]?.focus();
  }, [at]);
  return (
    <div
      ref={list}
      role="tablist"
      aria-label={label}
      className="mb-4 flex flex-wrap border-b border-[var(--pc-line)]"
      onKeyDown={(e) => {
        const by = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
        if (!by) return;
        e.preventDefault();
        go(by);
      }}
    >
      {names.map((tab) => (
        <button
          key={tab}
          type="button"
          role="tab"
          aria-selected={tab === value}
          tabIndex={tab === value ? 0 : -1}
          onClick={() => onChange(tab)}
          className={`-mb-px border-b-2 px-2.5 py-2 text-[14px] whitespace-nowrap max-md:px-1.5! max-md:text-[13px]! pointer-coarse:min-h-11! pointer-coarse:min-w-11 ${
            tab === value
              ? "border-[var(--pc-amber)] text-[var(--pc-text)]"
              : "border-transparent text-[var(--pc-text-2)] hover:text-[var(--pc-text)]"
          }`}
        >
          {tabs[tab]}
        </button>
      ))}
    </div>
  );
}

// ── what isn't saved yet ──────────────────────────────────────────────────

type Leave = {
  /** Something would be lost, until the returned call. */
  hold: () => () => void;
  /** Goes on, or asks first when something would be lost by it. */
  leave: (go: () => void) => void;
};
const LeaveContext = createContext<Leave>({
  hold: () => () => undefined,
  leave: (go) => go(),
});

/** Goes somewhere else in the settings, once nothing is lost by it. */
export const useLeave = (): Leave["leave"] => useContext(LeaveContext).leave;

/** While `dirty`, whoever leaves is asked first. */
export function useHeld(dirty: boolean): void {
  const { hold } = useContext(LeaveContext);
  useUnsaved(dirty);
  useEffect(() => {
    if (!dirty) return;
    const release = hold();
    const ask = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", ask);
    return () => {
      release();
      window.removeEventListener("beforeunload", ask);
    };
  }, [dirty, hold]);
}

/** For whatever has pages in it that can be left. */
export function useLeaving() {
  const held = useRef(new Set<object>());
  /** Where someone wants to go, while they are asked. */
  const [going, setGoing] = useState<(() => void) | null>(null);
  const value = useMemo(
    (): Leave => ({
      hold: () => {
        const mine = {};
        held.current.add(mine);
        return () => void held.current.delete(mine);
      },
      leave: (go) => (held.current.size > 0 ? setGoing(() => go) : go()),
    }),
    [],
  );
  const question = going && (
    <Modal title="Leave without saving?" onClose={() => setGoing(null)}>
      <p className="mb-5 text-[14px] text-[var(--pc-text-2)]">
        What you changed here isn't saved yet.
      </p>
      <div className="flex flex-wrap justify-end gap-2">
        <GhostButton
          onClick={() => {
            setGoing(null);
            going();
          }}
        >
          Leave without saving
        </GhostButton>
        <PrimaryButton autoFocus onClick={() => setGoing(null)}>
          Stay
        </PrimaryButton>
      </div>
    </Modal>
  );
  return { value, question, leave: value.leave };
}
export const LeaveProvider = LeaveContext.Provider;
