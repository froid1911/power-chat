/**
 * What the server knows of people's Renown profiles: the last answer, asked
 * again when it is old. Nobody waits long for Renown, and a Renown that is
 * down leaves everything as it was last known.
 */
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import {
  chooseKind,
  type KnownProfile,
  type ProfilesDB,
  profilesOf,
  saveProfiles,
} from "./profile-store.js";
import {
  BATCH,
  type NameKind,
  readProfiles,
  type RenownAnswer,
  type RenownSource,
} from "./renown.js";

/** Renown is asked about each person at most this often. */
export const FRESH_MS = 90_000;
/** And about someone looking at their own profile, this often. */
export const OWN_FRESH_MS = 5_000;
/** Longer than this nobody waits for it. */
export const WAIT_MS = 2_500;
/** After a failure it is left alone for a while. */
const PAUSE_MS = 20_000;

export class ProfileBook {
  private readonly asking = new Map<string, Promise<void>>();
  private pausedUntil = 0;

  constructor(
    private readonly db: () => Promise<IRelationalDb<ProfilesDB>>,
    private readonly source: RenownSource,
    private readonly clock: () => number = Date.now,
    private readonly read: (
      addresses: string[],
      source: RenownSource,
    ) => Promise<Map<string, RenownAnswer>> = readProfiles,
  ) {}

  /** The last answers, without asking anyone. */
  async known(addresses: string[]): Promise<Map<string, KnownProfile>> {
    return profilesOf(await this.db(), addresses);
  }

  /** Asks Renown about those whose last answer is older than `maxAge`. */
  async refresh(addresses: string[], maxAge = FRESH_MS): Promise<void> {
    const known = await this.known(addresses);
    const waits = new Set<Promise<void>>();
    const old: string[] = [];
    for (const address of new Set(addresses)) {
      const last = known.get(address);
      if (last && this.clock() - last.checkedAt < maxAge) continue;
      const already = this.asking.get(address);
      if (already) waits.add(already);
      else old.push(address);
    }
    // An older Renown answers for the first few only: each gets a turn.
    const askedAt = (address: string) => known.get(address)?.checkedAt ?? 0;
    old.sort((a, b) => askedAt(a) - askedAt(b));
    if (old.length > 0) {
      if (this.clock() < this.pausedUntil) {
        throw new Error("Renown didn't answer a moment ago.");
      }
      const asked = this.ask(old).finally(() => {
        for (const address of old) this.asking.delete(address);
      });
      for (const address of old) this.asking.set(address, asked);
      waits.add(asked);
    }
    await Promise.all(waits);
  }

  private async ask(addresses: string[]): Promise<void> {
    try {
      for (let i = 0; i < addresses.length; i += BATCH) {
        const answers = await this.read(
          addresses.slice(i, i + BATCH),
          this.source,
        );
        await saveProfiles(await this.db(), answers, this.clock());
      }
    } catch (error) {
      this.pausedUntil = this.clock() + PAUSE_MS;
      throw error;
    }
  }

  /** The newest answer there is within `wait`; the last known one otherwise. */
  async latest(
    address: string,
    maxAge = OWN_FRESH_MS,
    wait = WAIT_MS,
  ): Promise<KnownProfile | undefined> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      this.refresh([address], maxAge).catch(() => undefined),
      new Promise((resolve) => {
        timer = setTimeout(resolve, wait);
      }),
    ]);
    clearTimeout(timer);
    return (await this.known([address])).get(address);
  }

  /** Has someone go by another of their names. False if they have none such. */
  async choose(address: string, kind: NameKind): Promise<boolean> {
    const profile = await this.latest(address);
    if (!profile?.names.some((name) => name.kind === kind)) return false;
    await chooseKind(await this.db(), address, kind);
    return true;
  }
}
