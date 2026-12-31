/** The app for a drive: who is here, whether they may come in, and its chat. */
import {
  getDriveName,
  useSelectedDriveSafe,
} from "@powerhousedao/reactor-browser";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { driveIconAction } from "../kit/browser-icon.js";
import { ChatApi, useGraphqlBase } from "../lib/api.js";
import { ChatProvider } from "../lib/chat.js";
import { nameProblem } from "../lib/names.js";
import { isBanned } from "../lib/bans.js";
import { useBanned } from "../lib/use-banned.js";
import { useSession } from "../lib/use-session.js";
import { usePushSignOut } from "../lib/push-browser.js";
import {
  AVATAR_COLORS,
  profileAtRenown,
  profileIn,
  useMe,
} from "../lib/identity.js";
import { plainError } from "../lib/plain-error.js";
import { useOwnProfile, useRenownEditUrl } from "../lib/profiles.js";

import { ProfileDialog } from "./parts.js";
import { PowerChatMark } from "./icons.js";
import { PrimaryButton } from "./ui.js";
import { SignedOut } from "./SignedOut.js";
import { KeptOut } from "./KeptOut.js";
import { useDriveServer } from "../lib/use-drive-server.js";
import { ServerScreen } from "./ServerScreen.js";
import { Shell } from "./Shell.js";

/** The drive's copy in Connect is a new one with each change in any drive. */
const Screen = memo(ServerScreen);

export function PowerChatApp() {
  const base = useGraphqlBase();
  const api = useMemo(() => new ChatApi(base), [base]);
  const { me: stored, save } = useMe();
  const session = useSession(api);
  const signedInId = session.address;
  usePushSignOut();
  const [drive, dispatchDrive] = useSelectedDriveSafe();
  const driveId = drive?.header.id;
  const { id, state, hasDoc, live, addCreated, refresh, loaded, problem } =
    useDriveServer(api);
  const refreshHere = useCallback(async () => {
    if (id) await refresh(id);
  }, [id, refresh]);
  const [firstColor] = useState(
    () => AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)],
  );
  // New here and signed in: the name may be known at Renown already.
  const own = useOwnProfile(api, stored ? null : signedInId);
  const editUrl = useRenownEditUrl();
  const me = useMemo(
    () =>
      profileIn(stored, signedInId, state?.members ?? []) ??
      profileAtRenown(signedInId, own, firstColor),
    [stored, signedInId, state?.members, own, firstColor],
  );
  const askDrive = useMemo(
    () => (!id && driveId && me ? () => api.ensureServer(driveId, me) : null),
    [api, id, driveId, me],
  );
  const enter = useCallback(
    () =>
      id
        ? refresh(id)
        : (askDrive?.().then(
            () => true,
            () => false,
          ) ?? Promise.resolve(true)),
    [id, refresh, askDrive],
  );
  const { banned, onRefused, ask } = useBanned(
    api,
    id ?? driveId ?? null,
    signedInId ?? stored?.id ?? null,
    askDrive,
    enter,
  );
  /** Why drives couldn't be set up, by their ids. */
  const [failed, setFailed] = useState<Readonly<Record<string, string>>>({});
  const setupError = driveId ? failed[driveId] : undefined;
  const [attempt, setAttempt] = useState(0);
  /** The drives whose setup is under way: each has its own. */
  const settingUp = useRef(new Set<string>());
  const iconTried = useRef<string | null>(null);
  const ensured = useRef(new Set<string>());
  const driveName = drive ? getDriveName(drive) : "this drive";

  // Give the drive the Power Chat tile, signed by the person opening it, once
  // a session. Someone who can't change the drive is refused quietly.
  useEffect(() => {
    if (!drive || !dispatchDrive || iconTried.current === drive.header.id)
      return;
    iconTried.current = drive.header.id;
    const action = driveIconAction(drive);
    if (!action) return;
    try {
      (
        dispatchDrive as (
          action: unknown,
          onErrors?: (errors: Error[]) => void,
        ) => void
      )(action, () => undefined);
    } catch {
      // No write access: the API sets it when someone who has access opens it.
    }
  }, [drive, dispatchDrive]);

  // Each session's first visit to a drive sets it up: its server the first
  // time, and the Power Chat tile when it has no icon. The API returns the
  // existing server when it's there, so a stale list here creates nothing twice.
  useEffect(() => {
    if (!me || !driveId || !loaded || banned) return;
    if (ensured.current.has(driveId) || settingUp.current.has(driveId)) return;
    settingUp.current.add(driveId);
    api
      .ensureServer(driveId, me)
      .then((serverId) => {
        ensured.current.add(driveId);
        if (!hasDoc) addCreated(driveId, serverId);
        return live ? undefined : refresh(serverId);
      })
      .catch((e: Error) => {
        if (isBanned(e)) {
          onRefused();
          return;
        }
        // With a server already here (say, for someone who can't change the
        // drive), chat still works; the error matters only when there's none.
        if (!id) {
          const why =
            (e as { code?: string }).code === "FORBIDDEN"
              ? "You can't change this drive, so you can't start its chat. Ask someone who can edit it to open it first."
              : plainError(e, "open this chat");
          setFailed((all) => ({ ...all, [driveId]: why }));
        } else ensured.current.add(driveId);
      })
      .finally(() => {
        settingUp.current.delete(driveId);
      });
  }, [
    api,
    me,
    driveId,
    loaded,
    hasDoc,
    live,
    id,
    refresh,
    addCreated,
    attempt,
    // Let in again, it is set up as on a first visit.
    banned,
    onRefused,
  ]);

  if (session.problem) {
    return (
      <Shell>
        <SignedOut
          problem={session.problem}
          onSignIn={session.signIn}
          onGuest={session.goOnAsGuest}
        />
      </Shell>
    );
  }

  if (banned) {
    return (
      <Shell>
        <KeptOut why="BANNED" onSignIn={session.signIn} onRetry={ask} />
      </Shell>
    );
  }

  // On a new device a member needs no name: wait until the server is known.
  if (!me && signedInId && ((!state && !loaded) || own === undefined)) {
    return <Shell>{null}</Shell>;
  }

  if (!me) {
    return (
      <Shell>
        <ProfileDialog
          firstRun
          initialName=""
          initialColor={firstColor}
          renownUrl={own ? editUrl : null}
          // A signed-in member setting up a new browser keeps their name.
          checkName={(name) =>
            nameProblem(state?.members ?? [], signedInId, name)
          }
          onSave={save}
        />
      </Shell>
    );
  }

  if (!id || !state) {
    // Of a server that the drive has, only why it stays closed matters.
    const trouble = id ? problem : setupError;
    return (
      <Shell>
        <div className="flex flex-1 flex-col items-center justify-center gap-4 bg-[var(--pc-chat)] p-8 text-center">
          <PowerChatMark size={56} />
          {trouble ? (
            <>
              <p className="max-w-md text-[15px] text-[var(--pc-text-2)]">
                {trouble}
              </p>
              <PrimaryButton
                onClick={() => {
                  setFailed({});
                  setAttempt((n) => n + 1);
                  if (id) void refresh(id);
                }}
              >
                Try again
              </PrimaryButton>
            </>
          ) : (
            <p className="text-[15px] text-[var(--pc-text-2)]">
              Setting up chat for {driveName}…
            </p>
          )}
        </div>
      </Shell>
    );
  }

  return (
    <Shell>
      <ChatProvider key={id} api={api} me={me} serverId={id}>
        <Screen
          name={state.name || driveName}
          state={state}
          address={signedInId}
          driveId={driveId ?? null}
          driveIcon={
            (drive?.state as { global?: { icon?: string | null } } | undefined)
              ?.global?.icon ?? null
          }
          onRefresh={refreshHere}
          onSaveProfile={save}
          onSignIn={session.signIn}
        />
      </ChatProvider>
    </Shell>
  );
}
