/** Where a server's recorded meetings go besides Power Chat. */
import { useCallback, useEffect, useRef, useState } from "react";
import type { MeetingVault } from "../lib/api.js";
import { pollWhileSeen } from "../lib/poll.js";
import { shortId } from "../lib/server.js";
import { setUpWorkflow, useWorkflowsDrive } from "../lib/set-up-workflow.js";
import { DriveLink } from "./DriveLink.js";
import {
  Heading,
  Note,
  type PageProps,
  smallSelect,
} from "./settings-parts.js";
import { GhostButton, Switch } from "./ui.js";

/** While it waits for the workflow's first look, and to notice a stop. */
const AGAIN_MS = 5000;

export function MeetingsSettings({
  state,
  me,
  api,
  serverId,
  run,
  busy,
  summarizedBy,
}: PageProps & { summarizedBy: string | null }) {
  const [vault, setVault] = useState<MeetingVault | null>(null);
  const [chosen, setChosen] = useState("");
  const workflows = useWorkflowsDrive();
  const changes = useRef(0);
  const load = useCallback(async () => {
    const before = changes.current;
    const now = await api.meetingVault(serverId, me.id);
    // One that was asked before a change may still tell how it was.
    if (changes.current === before) setVault(now);
  }, [api, serverId, me.id]);
  const change = async (to: { driveId: string; workflowId: string } | null) => {
    const now = await api.setMeetingVault(serverId, me.id, to);
    changes.current++;
    setVault(now);
  };
  useEffect(() => {
    // Through `run`, so that the reason shows.
    load().catch((e: Error) => run(() => Promise.reject(e), "load this page"));
    const timer = pollWhileSeen(
      () => void load().catch(() => undefined),
      AGAIN_MS,
    );
    return () => clearInterval(timer);
  }, [run, load]);
  if (!vault) return <Note>Loading…</Note>;

  const on = vault.driveId !== null;
  const mine = vault.setBy === me.id;
  const by = mine
    ? "you"
    : (state.members.find((m) => m.id === vault.setBy)?.name ??
      shortId(vault.setBy ?? ""));
  const target =
    vault.choices.find((c) => c.id === (chosen || vault.driveId)) ??
    vault.choices.at(0);
  const turnOn = (driveId: string) =>
    void run(async () => {
      if (!workflows) {
        throw new Error(
          "This Connect doesn't have the Workflows drive. Add it, then try again.",
        );
      }
      const workflowId = await setUpWorkflow(
        workflows,
        vault.ownWorkflowId,
        me.id,
      );
      await change({ driveId, workflowId });
      setChosen("");
    });
  const turnOff = () =>
    void run(async () => {
      const before = vault.driveId;
      await change(null);
      // Turned on again, it goes to the same vault, not to the first.
      setChosen(before ?? "");
    });
  return (
    <div className="space-y-5">
      <section>
        <div className="flex items-start justify-between gap-4">
          <div>
            <Heading>Send meetings to a knowledge vault</Heading>
            <Note>
              The text of each recorded meeting
              {summarizedBy ? `, with a summary by ${summarizedBy},` : ""} is
              added to the vault's sources. Everyone who can open the vault can
              read it there.
            </Note>
          </div>
          <Switch
            label="Send meetings to a knowledge vault"
            checked={on}
            disabled={busy || (!on && !target)}
            onChange={(next) =>
              next ? target && turnOn(target.id) : turnOff()
            }
          />
        </div>
        {vault.choices.length > 0 && (
          <label className="flex flex-wrap items-center gap-2 text-[14px]">
            Vault
            <select
              aria-label="Vault"
              className={smallSelect}
              value={vault.driveId ?? target?.id}
              disabled={busy}
              onChange={(e) => {
                if (on) turnOn(e.target.value);
                else setChosen(e.target.value);
              }}
            >
              {on && !vault.choices.some((c) => c.id === vault.driveId) && (
                <option value={vault.driveId!}>{vault.driveName}</option>
              )}
              {vault.choices.map((choice) => (
                <option key={choice.id} value={choice.id}>
                  {choice.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {!on && vault.choices.length === 0 && (
          <Note>
            You don't manage a knowledge vault in your workspace. Whoever
            manages both this server and the vault can turn this on.
          </Note>
        )}
      </section>
      {on && (
        <section
          role="status"
          className="rounded-xl border border-[var(--pc-line)] p-3 text-[14px]"
        >
          <p>
            On: meetings go to <b>{vault.driveName}</b>, chosen by {by}.
          </p>
          <p className="mt-1 text-[var(--pc-text-2)]">
            {!vault.allowed
              ? "Nothing is sent now: this person no longer manages both this server and the vault."
              : vault.runs
                ? "The workflow that brings them there is running."
                : "The workflow that brings them there isn't running. Just after it was set up this takes up to a minute."}
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            {workflows && vault.workflowId && (
              <DriveLink driveId={workflows} documentId={vault.workflowId}>
                Open the workflow
              </DriveLink>
            )}
            {(!vault.runs || !vault.allowed) &&
              vault.choices.some((c) => c.id === vault.driveId) && (
                <GhostButton
                  disabled={busy}
                  onClick={() => turnOn(vault.driveId!)}
                >
                  {mine ? "Set it up again" : "Take it over"}
                </GhostButton>
              )}
          </div>
        </section>
      )}
      <section>
        <Heading>What goes there</Heading>
        <ul className="list-disc space-y-1 pl-5 text-[13.5px] leading-5 text-[var(--pc-text-2)]">
          <li>
            By itself: complete meetings from rooms everyone can use, recorded
            from now on. People are told before they agree.
          </li>
          <li>
            Only when someone presses Send to the vault: meetings from private
            rooms, or with a part missing.
          </li>
          <li>Never: the sound, or anyone who declined to be recorded.</li>
          <li>
            Deleting words or a whole meeting in Power Chat later doesn't touch
            the copy in the vault. Only someone who can change the vault can
            remove it, and the history of its documents may keep it.
          </li>
        </ul>
      </section>
    </div>
  );
}
