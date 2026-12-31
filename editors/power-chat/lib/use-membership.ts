/** Being a member of the open chat: joining it, and being let in. */
import { useCallback, useEffect, useRef, useState } from "react";
import type { Refused } from "../components/KeptOut.js";
import { type ChatApi, ChatApiError } from "./api.js";
import type { Me } from "./identity.js";
import { plainError } from "./plain-error.js";

export function useMembership({
  api,
  serverId,
  me,
  isMember,
  onRefresh,
  onNameTaken,
  toast,
}: {
  api: ChatApi;
  serverId: string;
  me: Me;
  isMember: boolean;
  onRefresh: () => void;
  /** The server's reason for refusing the name. */
  onNameTaken: (why: string) => void;
  toast: (text: string) => void;
}) {
  /** Joins, or with `update` changes the profile of a member. */
  const join = useCallback(
    (
      profile: Me,
      update: boolean,
      /** Told whether the server lets this person in. */
      onDoor?: (refused: Refused | null) => void,
    ) =>
      api
        .join(serverId, profile, update)
        .then(() => {
          onDoor?.(null);
          onRefresh();
        })
        .catch((e: Error) => {
          const code = e instanceof ChatApiError ? e.code : undefined;
          if (onDoor && (code === "BANNED" || code === "MEMBERS_ONLY")) {
            onDoor(code);
          } else if (e instanceof ChatApiError && e.code === "NAME_TAKEN") {
            onNameTaken(e.message.replace(/\s*Pick another name\.?$/, ""));
          } else
            toast(
              plainError(
                e,
                update ? "save your profile" : "add you to this chat",
              ),
            );
        }),
    [api, serverId, onRefresh, onNameTaken, toast],
  );
  // Joins the first time this person opens the server. A member's profile is
  // the server's: a device that differs takes it over and never writes its own.
  // A member asks too, each time the server changed: they may be banned now,
  // or guests no longer wanted.
  const [refused, setRefused] = useState<Refused | null>(null);
  const [knocks, setKnocks] = useState(0);
  const knocking = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (knocking.current) clearTimeout(knocking.current);
    },
    [],
  );
  /** Not everyone at once, when a change reaches a full room. */
  const knock = useCallback((within: number) => {
    knocking.current ??= setTimeout(() => {
      knocking.current = null;
      setKnocks((n) => n + 1);
    }, Math.random() * within);
  }, []);
  const joining = useRef(false);
  const missed = useRef(false);
  useEffect(() => {
    if (joining.current) {
      missed.current = true;
      return;
    }
    joining.current = true;
    missed.current = false;
    const enter = isMember
      ? api.join(serverId, me, false)
      : join(me, false, setRefused);
    void enter
      .then(() => isMember && setRefused(null))
      .catch((e: ChatApiError) => {
        if (e.code === "BANNED" || e.code === "MEMBERS_ONLY")
          setRefused(e.code);
      })
      .finally(() => {
        joining.current = false;
        // Something changed while asking, such as who is here.
        if (missed.current) setKnocks((n) => n + 1);
      });
  }, [api, serverId, me, isMember, join, knocks]);
  return { join, refused, knock };
}
