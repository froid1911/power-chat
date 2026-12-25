/**
 * Pictures of signed-in people. The browser gets them from Renown itself, as
 * Connect gets the one of whoever is signed in; the chat's server has no part
 * in it.
 */

/** One profile, as Renown's read model or its profile call gives it. */
type RawProfile = {
  documentId?: string | null;
  ethAddress?: string | null;
  avatar?: string | null;
  userImage?: string | null;
};

/** At most this many people in one question. */
const BATCH = 100;
/** Renown's profile call answers for one person, so only a few are asked for. */
const MAX_SINGLE = 20;
const TIMEOUT_MS = 8_000;
/** Avatars that appear within this time are asked about together. */
const GATHER_MS = 30;
/** Someone may have a new picture after this long. */
const FRESH_MS = 5 * 60_000;
/** After a failure, or a picture that can't be loaded, it is tried again. */
const RETRY_MS = 30_000;
/** A picture that takes longer than this counts as one that can't be loaded. */
const LOAD_MS = 10_000;

const PICTURES = `query($input: RenownUsersInput!) {
  renownUsers(input: $input) { documentId ethAddress avatar userImage }
}`;

/**
 * Where someone's picture is, best first: on Renown's media route if they
 * uploaded one, as Renown's own pages show it; then at the address in their
 * profile, which is the one Connect shows.
 */
function picturesOf(profile: RawProfile, switchboard?: string): string[] {
  const urls: string[] = [];
  const upload = /^attachment:\/\/v1:([0-9a-f]{12})/.exec(profile.avatar ?? "");
  if (upload && profile.documentId && switchboard) {
    urls.push(
      `${switchboard}/api/@powerhousedao/renown-package/media/${encodeURIComponent(profile.documentId)}/avatar?v=${upload[1]}`,
    );
  }
  const url = profile.userImage?.trim() ?? "";
  if (/^https:\/\//i.test(url) && url.length <= 2048) urls.push(url);
  return urls;
}

async function json(url: string, body?: unknown): Promise<unknown> {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
    ...(body !== undefined && {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  });
  if (!response.ok) throw new Error(`Renown answered ${response.status}.`);
  return response.json();
}

/**
 * Where these people's pictures are, by address in lower case: best first,
 * none for someone without one. Fails when Renown can't be asked, which says
 * nothing about anyone.
 */
export async function readPictures(
  addresses: string[],
  renownUrl: string,
): Promise<Map<string, string[]>> {
  try {
    // As @renown/sdk does it: Renown names its Switchboard, which knows all.
    const found = (await json(`${renownUrl}/api/switchboard`)) as {
      endpoint: string;
    };
    const endpoint = new URL(found.endpoint).href;
    const switchboard = endpoint.replace(/\/graphql(?:\/.*)?$/, "");
    const said = (await json(endpoint, {
      query: PICTURES,
      variables: { input: { ethAddresses: addresses } },
    })) as { data?: { renownUsers?: RawProfile[] } | null };
    const users = said.data?.renownUsers;
    if (!Array.isArray(users)) throw new Error("Renown gave no profiles.");
    const byAddress = new Map(
      users.map((user) => [user.ethAddress?.toLowerCase(), user]),
    );
    return new Map(
      addresses.map((address) => {
        const user = byAddress.get(address);
        return [address, user ? picturesOf(user, switchboard) : []];
      }),
    );
  } catch {
    // Connect's own way, for one person at a time. It knows no uploads.
    const ask = async (address: string) => {
      const { profile } = (await json(`${renownUrl}/api/profile`, {
        ethAddress: address,
      })) as { profile?: RawProfile | null };
      return [address, profile ? picturesOf(profile) : []] as const;
    };
    const [one, ...others] = addresses.slice(0, MAX_SINGLE);
    // Without an answer to this one, Renown is away altogether.
    const first = await ask(one);
    return new Map([first, ...(await Promise.all(others.map(ask)))]);
  }
}

/** Loads the picture there. As long as it is held on to, it shows at once. */
function loadImage(url: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    const fail = () => reject(new Error("There is no picture."));
    image.referrerPolicy = "no-referrer";
    image.onload = () => resolve(image);
    image.onerror = fail;
    image.src = url;
    setTimeout(fail, LOAD_MS);
  });
}

type Known = {
  /** Null without one, undefined while it can't be told or shown. */
  url: string | null | undefined;
  /** When to ask again. */
  until: number;
  image?: unknown;
};

/** The pictures of everyone on the page, each found once for all avatars. */
export class Pictures {
  private readonly known = new Map<string, Known>();
  private readonly watchers = new Map<string, Set<() => void>>();
  private readonly asking = new Set<string>();
  private readonly wanted = new Set<string>();
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly read: (
      addresses: string[],
    ) => Promise<Map<string, string[]>>,
    private readonly load: (url: string) => Promise<unknown> = loadImage,
  ) {}

  /** Someone's picture, ready to show; null without one, undefined until known. */
  of(address: string): string | null | undefined {
    return this.known.get(address)?.url;
  }

  /** Looks after someone's picture until the returned call. */
  watch(address: string, changed: () => void): () => void {
    const watchers = this.watchers.get(address) ?? new Set();
    this.watchers.set(address, watchers.add(changed));
    this.want(address);
    return () => {
      watchers.delete(changed);
      if (watchers.size === 0) this.watchers.delete(address);
    };
  }

  /** Asks again about everyone shown whose time has come, and about `now`. */
  refresh(now?: string): void {
    if (now !== undefined) {
      const known = this.known.get(now);
      if (known) known.until = 0;
    }
    for (const address of this.watchers.keys()) this.want(address);
  }

  private want(address: string): void {
    if (Date.now() < (this.known.get(address)?.until ?? 0)) return;
    if (this.asking.has(address)) return;
    this.wanted.add(address);
    this.timer ??= setTimeout(() => {
      this.timer = undefined;
      const all = [...this.wanted];
      this.wanted.clear();
      for (let i = 0; i < all.length; i += BATCH) {
        void this.ask(all.slice(i, i + BATCH));
      }
    }, GATHER_MS);
  }

  private async firstThatLoads(
    urls: string[],
    shown?: Known,
  ): Promise<Omit<Known, "until"> | undefined> {
    for (const url of urls) {
      if (url === shown?.url) return shown;
      const image = await this.load(url).catch(() => undefined);
      if (image) return { url, image };
    }
    return undefined;
  }

  private async ask(addresses: string[]): Promise<void> {
    for (const address of addresses) this.asking.add(address);
    const found = await this.read(addresses).catch(() => null);
    await Promise.all(
      addresses.map(async (address) => {
        const urls = found?.get(address);
        const before = this.known.get(address);
        const picture = urls?.length
          ? await this.firstThatLoads(urls, before)
          : urls && { url: null };
        // What shows now stays until the new one is here.
        this.known.set(
          address,
          picture
            ? { ...picture, until: Date.now() + FRESH_MS }
            : { ...before, url: before?.url, until: Date.now() + RETRY_MS },
        );
        this.asking.delete(address);
        if (this.of(address) !== before?.url) {
          for (const changed of this.watchers.get(address) ?? []) changed();
        }
      }),
    );
  }
}

const all = new Map<string, Pictures>();

/** The pictures from one Renown. */
export function picturesAt(renownUrl: string): Pictures {
  const base = renownUrl.replace(/\/+$/, "");
  let pictures = all.get(base);
  if (!pictures) {
    pictures = new Pictures((addresses) => readPictures(addresses, base));
    all.set(base, pictures);
  }
  return pictures;
}
