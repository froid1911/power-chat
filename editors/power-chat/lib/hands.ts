import type { PresenceUser } from "./api.js";

type Person = Pick<PresenceUser, "userId" | "voiceChannelId" | "handSince">;

/** Who has their hand up in a voice room, in the order they raised it. */
export function handsIn(
  people: readonly Person[],
  channelId: string,
): string[] {
  return people
    .filter((p) => p.voiceChannelId === channelId && p.handSince)
    .sort(
      (a, b) =>
        (a.handSince ?? "").localeCompare(b.handSince ?? "") ||
        a.userId.localeCompare(b.userId),
    )
    .map((p) => p.userId);
}
