/**
 * How the pictures of a call are arranged: who is large, where the others
 * stand, how large each tile is, and what is on which page. The chat and the
 * calendar go by the same rules, so nothing of either app or of React is here.
 *
 * Only tiles with a place are drawn, and only what is drawn is received.
 */

/** In the order they are offered. */
export const LAYOUTS = [
  { id: "auto", name: "Auto", line: "Changes with the call" },
  { id: "tiled", name: "Tiled", line: "Everyone the same size" },
  { id: "spotlight", name: "Spotlight", line: "One large" },
  { id: "sidebar", name: "Sidebar", line: "One large, the others beside" },
] as const;
export type Layout = (typeof LAYOUTS)[number]["id"];

/** How many tiles one may choose to see at most. Six is what fits on a phone. */
export const tileCounts = (phone: boolean): readonly number[] =>
  phone ? [4, 6, 9, 16, 25] : [4, 9, 16, 25];

/** Whether the chosen number of tiles counts: else it is what there is room for. */
export const limitsTiles = (layout: Layout) =>
  layout === "auto" || layout === "tiled";

const STEPS = new Map([
  ["ArrowRight", 1],
  ["ArrowDown", 1],
  ["ArrowLeft", -1],
  ["ArrowUp", -1],
]);

/** The layout that an arrow key leads to; undefined for any other key. */
export function layoutAfter(layout: Layout, key: string): Layout | undefined {
  const by = STEPS.get(key);
  if (!by) return undefined;
  const at = LAYOUTS.findIndex(({ id }) => id === layout) + by;
  return LAYOUTS[(at + LAYOUTS.length) % LAYOUTS.length].id;
}

export type Choice = {
  layout: Layout;
  /** Tiles at most, the large one included. */
  tiles: number;
  /** Leaves out people without video. */
  hideEmpty: boolean;
};

export type CallTile = {
  id: string;
  userId: string;
  /** A shared screen, not a person. */
  screen: boolean;
  video: boolean;
  mine: boolean;
  /** Called, and not in the call yet. */
  waiting?: boolean;
};

export type Size = { width: number; height: number };

/** Picked instead of a tile: everyone the same size, also beside a screen. */
export const EVERYONE = "all";

/** How long one speaks before one gets the large place, and at least keeps it. */
export const SPEAKS_MS = 1500;
export const KEEPS_MS = 4000;

export type Speakers = {
  /** Since when they speak, of those who do now. */
  since: ReadonlyMap<string, number>;
  /** Who had the large place; the one who has it is the last. */
  had: readonly string[];
  /** When they got it. */
  at: number;
};
export const NO_SPEAKERS: Speakers = { since: new Map(), had: [], at: 0 };

/**
 * Who gets the large place by speaking. Whoever has it keeps it while they
 * speak, unless somebody begins after them: a noisy microphone would hold it
 * for good. If they leave, whoever had it before is back.
 */
export function follow(
  was: Speakers,
  speaking: ReadonlySet<string>,
  /** Who may have it: everyone who is shown, without oneself. */
  here: readonly string[],
  now: number,
): Speakers {
  const since = new Map(
    here
      .filter((id) => speaking.has(id))
      .map((id) => [id, was.since.get(id) ?? now]),
  );
  const had = was.had.filter((id) => here.includes(id));
  const holder = had.at(-1);
  const isFree = holder === undefined || holder !== was.had.at(-1);
  const next = [...since]
    .filter(([id, from]) => id !== holder && now - from >= SPEAKS_MS)
    .filter(
      ([, from]) =>
        isFree ||
        (now - was.at >= KEEPS_MS && (!since.has(holder) || from > was.at)),
    )
    .sort(([, a], [, b]) => a - b)
    .at(0)?.[0];
  if (next === undefined) return { since, had, at: was.at };
  return { since, had: [...had.filter((id) => id !== next), next], at: now };
}

/** In how many milliseconds follow() may say something else by itself. */
export function nextLook(
  { since, had, at }: Speakers,
  now: number,
): number | null {
  const holder = had.at(-1);
  const times = [...since]
    .filter(
      ([id, from]) =>
        id !== holder &&
        (holder === undefined || !since.has(holder) || from > at),
    )
    .map(([, from]) =>
      Math.max(from + SPEAKS_MS, holder === undefined ? 0 : at + KEEPS_MS),
    );
  return times.length > 0 ? Math.max(1, Math.min(...times) - now) : null;
}

/** Follows the speakers of a call as time goes by. */
export function watchSpeakers(tell: (speaker: string | null) => void) {
  let speakers = NO_SPEAKERS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const look = (speaking: ReadonlySet<string>, here: readonly string[]) => {
    clearTimeout(timer);
    const now = Date.now();
    speakers = follow(speakers, speaking, here, now);
    tell(speakers.had.at(-1) ?? null);
    const wait = nextLook(speakers, now);
    if (wait !== null) timer = setTimeout(() => look(speaking, here), wait);
  };
  return { look, stop: () => clearTimeout(timer) };
}

const GAP = 12;
const RATIO = 16 / 9;
/** The widest tile of someone who is alone. */
const ALONE = 960;
/** The width of a tile in the strip: three fit beside each other on a phone. */
const STRIP = { share: 0.18, least: 104, most: 220 };
/** Narrower than this, a strip at the side leaves too little for the large one. */
const ROOM_BESIDE = 640;

/** The column count that gives `count` tiles of `ratio` the most area. */
export function tileGrid(
  count: number,
  width: number,
  height: number,
  gap = GAP,
  ratio = RATIO,
) {
  let best = { columns: 1, tileWidth: 0, tileHeight: 0 };
  for (let columns = 1; columns <= Math.max(1, count); columns += 1) {
    const rows = Math.ceil(Math.max(1, count) / columns);
    const availableWidth = (width - gap * (columns - 1)) / columns;
    const availableHeight = (height - gap * (rows - 1)) / rows;
    const tileWidth = Math.floor(
      Math.min(availableWidth, availableHeight * ratio),
    );
    if (tileWidth > best.tileWidth)
      best = { columns, tileWidth, tileHeight: Math.floor(tileWidth / ratio) };
  }
  return best;
}

/** One page of the tiles; the last one there is, if people have left. */
export function pageOf<T>(all: readonly T[], wanted: number, size: number) {
  const pages = Math.max(1, Math.ceil(all.length / size));
  const page = Math.min(wanted, pages - 1);
  const start = page * size;
  return { items: all.slice(start, start + size), page, pages };
}

/**
 * The tiles without those that are hidden. If nobody else has video everyone
 * shows: with only their own picture, one would look at nobody but oneself.
 */
export function tilesToShow<T extends CallTile>(
  tiles: readonly T[],
  hideEmpty: boolean,
  pick: string | null,
): readonly T[] {
  if (!hideEmpty || !tiles.some((t) => t.video && !t.mine)) return tiles;
  return tiles.filter((t) => t.video || t.waiting || t.id === pick);
}

/** Who is large, if anyone: the pick, else as the layout says. */
export function frontOf<T extends CallTile>(
  tiles: readonly T[],
  layout: Layout,
  pick: string | null,
  /** Who speaks, or spoke last, as told by `watchSpeakers`. */
  speaker: string | null,
): T | undefined {
  if (pick === EVERYONE) return undefined;
  const picked = tiles.find((t) => t.id === pick);
  if (picked || layout === "tiled") return picked;
  // A screen that shows itself is a picture without an end.
  const screen = tiles.find((t) => t.screen && !t.mine);
  if (screen || layout === "auto") return screen;
  const people = tiles.filter((t) => !t.screen);
  const others = people.filter((t) => !t.mine && !t.waiting);
  return (
    others.find((t) => t.userId === speaker) ??
    others.find((t) => t.video) ??
    others.at(0) ??
    people.find((t) => !t.mine) ??
    people.at(0)
  );
}

/**
 * What is picked once a tile was pressed. On the large one, that lets go of a
 * pick; where the layout made it large, everyone shows.
 */
export function pickAfter(
  pick: string | null,
  { id, large }: { id: string; large: boolean },
): string | null {
  if (!large) return id;
  return pick === id ? null : EVERYONE;
}

export type Plan = {
  /** The id of the large tile. */
  large: string | undefined;
  /** Equal tiles, only the large one, or it with a strip of the others. */
  form: "grid" | "large" | "side" | "below";
  /** How many tiles a page has, without the large one. */
  perPage: number;
  /** A tile of the strip. */
  small: Size;
  /** No tile of a grid gets wider. */
  widest: number;
};

/** What the stage looks like, for the tiles that `tilesToShow` leaves. */
export function planOf(
  tiles: readonly CallTile[],
  { layout, tiles: most }: Pick<Choice, "layout" | "tiles">,
  pick: string | null,
  speaker: string | null,
  { width, height }: Size,
): Plan {
  const large = frontOf(tiles, layout, pick, speaker)?.id;
  const smallWidth = Math.round(
    Math.min(STRIP.most, Math.max(STRIP.least, width * STRIP.share)),
  );
  const small = { width: smallWidth, height: Math.round(smallWidth / RATIO) };
  const plan = { large, small, widest: Infinity };
  const only = tiles.length === 1 ? tiles[0] : undefined;
  if (only && !only.screen && (only.mine || !only.video) && only.id !== pick)
    return { form: "grid", large: undefined, perPage: 1, small, widest: ALONE };
  if (large === undefined) return { ...plan, form: "grid", perPage: most };
  if (layout === "spotlight" || only)
    return { ...plan, form: "large", perPage: 0 };
  const form = width < Math.max(height, ROOM_BESIDE) ? "below" : "side";
  const length = form === "side" ? height : width;
  const each = form === "side" ? small.height : small.width;
  // Without a length, nothing is measured yet.
  const room = length > 0 ? Math.floor((length + GAP) / (each + GAP)) : most;
  const perPage = limitsTiles(layout) ? Math.min(room, most - 1) : room;
  return { ...plan, form, perPage: Math.max(1, perPage) };
}

export type Placed<T> = Size & {
  tile: T;
  large: boolean;
  left: number;
  top: number;
};

/** Where the first of `count` begins that stand in the middle of `length`. */
const firstAt = (length: number, count: number, each: number) =>
  Math.round((length - count * each - (count - 1) * GAP) / 2);

/**
 * Where each tile stands that is seen, in the order they came in: whoever is
 * drawn by this keeps their element, and can glide to a new place.
 */
export function placesOf<T extends { id: string }>(
  { large, form, perPage, small, widest }: Plan,
  tiles: readonly T[],
  wantedPage: number,
  { width, height }: Size,
): { places: Placed<T>[]; page: number; pages: number } {
  const front = tiles.find((t) => t.id === large);
  if (front && form === "large") {
    const all = { tile: front, large: true, left: 0, top: 0, width, height };
    return { places: [all], page: 0, pages: 1 };
  }
  const { items, page, pages } = pageOf(
    tiles.filter((t) => t !== front),
    wantedPage,
    Math.max(1, perPage),
  );

  if (!front) {
    const { columns, tileWidth, tileHeight } = tileGrid(
      items.length,
      Math.min(width, widest),
      height,
    );
    const rows = Math.ceil(items.length / columns);
    const places = items.map((tile, at) => {
      const row = Math.floor(at / columns);
      const inRow = Math.min(columns, items.length - row * columns);
      const left = firstAt(width, inRow, tileWidth);
      return {
        tile,
        large: false,
        left: left + (at % columns) * (tileWidth + GAP),
        top: firstAt(height, rows, tileHeight) + row * (tileHeight + GAP),
        width: tileWidth,
        height: tileHeight,
      };
    });
    return { places, page, pages };
  }

  const beside = form === "side";
  const box = {
    width: Math.max(0, beside ? width - small.width - GAP : width),
    height: Math.max(0, beside ? height : height - small.height - GAP),
  };
  const places = tiles.flatMap((tile): Placed<T>[] => {
    if (tile === front) return [{ tile, large: true, left: 0, top: 0, ...box }];
    const at = items.indexOf(tile);
    if (at === -1) return [];
    const length = beside ? height : width;
    const each = beside ? small.height : small.width;
    const along = firstAt(length, items.length, each) + at * (each + GAP);
    const left = beside ? box.width + GAP : along;
    const top = beside ? along : box.height + GAP;
    return [{ tile, large: false, left, top, ...small }];
  });
  return { places, page, pages };
}
