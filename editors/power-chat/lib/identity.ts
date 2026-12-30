/**
 * Who is chatting in this browser: the signed-in Renown address when there is
 * one, otherwise a guest id kept in localStorage. A guest chooses a name and
 * color; a signed-in person's come from Renown when they have a name there.
 */
import { useUser } from "@powerhousedao/reactor-browser";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { OwnProfile } from "./api.js";
import { shortId } from "./server.js";

export type Me = { id: string; name: string; color: string; signedIn: boolean };

type Stored = { id: string; name: string; color: string };

const KEY = "power-chat:me";

export const AVATAR_COLORS = [
  "#ffb547",
  "#3dd6c4",
  "#f472b6",
  "#a78bfa",
  "#60a5fa",
  "#4ade80",
  "#fb7185",
  "#facc15",
];

function read(): Stored | null {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Stored) : null;
  } catch {
    return null;
  }
}

function guestId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return `guest-${[...bytes].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}

/**
 * Who someone is in one chat server. There, a member's name and color are the
 * server's: the same on all their devices. What this browser remembers only
 * counts until they join, or when they change it themselves.
 */
export function profileIn(
  me: Me | null,
  address: string | null,
  members: Array<{ id: string; name: string; avatarColor?: string | null }>,
): Me | null {
  const id = me?.id ?? address;
  const member = members.find((m) => m.id === id);
  if (!id || !member) return me;
  return {
    id,
    name: member.name,
    color: member.avatarColor ?? me?.color ?? AVATAR_COLORS[0],
    signedIn: me?.signedIn ?? true,
  };
}

/**
 * Who a signed-in person is before they are in the chat and without a name
 * in this browser: as Renown knows them. Null when they should choose a name,
 * because Renown has none. While Renown can't say, their address will do.
 */
export function profileAtRenown(
  address: string | null,
  own: OwnProfile | null | undefined,
  color: string,
): Me | null {
  if (!address || !own || (own.known && !own.name)) return null;
  const name = own.name ?? shortId(address);
  return { id: address, name, color, signedIn: true };
}

export function useMe(): {
  me: Me | null;
  save: (name: string, color: string) => void;
} {
  const user = useUser() as
    | { address?: string; ens?: { name?: string } }
    | undefined;
  const [stored, setStored] = useState<Stored | null>(() => read());

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === KEY) setStored(read());
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const save = useCallback(
    (name: string, color: string) => {
      const next = { id: stored?.id ?? guestId(), name: name.trim(), color };
      try {
        localStorage.setItem(KEY, JSON.stringify(next));
      } catch {
        // Full, or refused: it lasts as long as the page then.
      }
      setStored(next);
    },
    [stored],
  );

  const address = user?.address;
  const ens = user?.ens?.name;
  // The same object until something changes: a lot starts over with a new one.
  const me = useMemo<Me | null>(
    () =>
      stored && {
        // Lower case, as the Power Chat API records a signed-in member.
        id: address?.toLowerCase() ?? stored.id,
        name: stored.name || ens || "Someone",
        color: stored.color,
        signedIn: !!address,
      },
    [stored, address, ens],
  );
  return { me, save };
}
