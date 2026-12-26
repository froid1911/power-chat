/** What the pages of the server settings share. */
import { type ReactNode, useEffect, useRef, useState } from "react";
import type { ChatApi } from "../lib/api.js";
import type { Me } from "../lib/identity.js";
import type { Role, ServerState } from "../lib/server.js";
import { DangerButton, GhostButton } from "./ui.js";

export type Action = { type: string; input: Record<string, unknown> };
export type PageProps = {
  state: ServerState;
  me: Me;
  api: ChatApi;
  serverId: string;
  driveId: string | null;
  /** Applies changes; false when they were refused, and the reason shows. */
  run: (work: () => Promise<void>) => Promise<boolean>;
  manage: (actions: Action[]) => Promise<void>;
  busy: boolean;
};

export const countOf = (count: number, what: string) =>
  `${count} ${what}${count === 1 ? "" : "s"}`;

export function Note({ children }: { children: ReactNode }) {
  return (
    <p className="mb-3 text-[13px] leading-5 text-[var(--pc-text-2)]">
      {children}
    </p>
  );
}

export function Heading({ children }: { children: ReactNode }) {
  return <h3 className="mb-1 text-[15px] font-semibold">{children}</h3>;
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
          disabled={busy || !ready}
          onClick={() => {
            close();
            onConfirm();
          }}
        >
          {confirm}
        </DangerButton>
        {/* The button that was pressed is gone: the keyboard goes on here. */}
        <GhostButton autoFocus onClick={close}>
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
