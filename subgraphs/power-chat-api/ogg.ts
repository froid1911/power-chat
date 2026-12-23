/**
 * Reads the recorder's Ogg Opus files and cuts them at pauses, without
 * decoding the sound: Opus says silence in a few bytes and speech in hundreds,
 * and its packets can be put into a new file as they are.
 */

const RATE = 48_000;
/** Up to this many bytes, 20 ms of sound are silence. */
const QUIET_BYTES = 12;
/** A pause this long ends a piece: about when others answer. */
const PAUSE = 0.8 * RATE;
/** Kept of the silence before and after speech. */
const MARGIN = 0.2 * RATE;
/** Loud packets this close belong together, as the sounds of one word. */
const CLOSE = 0.1 * RATE;
/** Shorter than this it is a click; even a quick "yes" is longer. */
const LEAST = 0.15 * RATE;
/** A piece at most, and from where on a good moment to cut is looked for. */
const MOST = 30 * RATE;
const EARLIEST_CUT = 15 * RATE;
/** The stretch that has to be quiet for a cut, about a gap between words. */
const LULL_PACKETS = 10;

/** `at` and `samples` in 48,000ths of a second, as Opus counts. */
export type OpusPacket = { data: Buffer; at: number; samples: number };

/** How long a packet sounds, from its first bytes (RFC 6716, section 3.1). */
function samplesOf(packet: Uint8Array): number {
  if (packet.length === 0) return 0;
  const config = packet[0] >> 3;
  const frame =
    config < 12
      ? [480, 960, 1920, 2880][config & 3]
      : config < 16
        ? [480, 960][config & 1]
        : [120, 240, 480, 960][config & 3];
  const code = packet[0] & 3;
  const frames = code === 0 ? 1 : code < 3 ? 2 : (packet[1] ?? 0) & 63;
  // No packet may be longer than 120 ms. One that says so would make a short
  // file look like hours, all to be paid for.
  if (frame * frames > 5760) throw new Error("This isn't Opus sound.");
  return frame * frames;
}

type Page = {
  /** Where it starts in the file. */
  from: number;
  packets: Uint8Array[];
};

/**
 * Takes a file as it comes in, in chunks of any size, and hands on the packets
 * of each page with their time. Only the page at hand is kept.
 */
class PageReader {
  private held: Buffer = Buffer.alloc(0);
  private offset = 0;
  private rest: Uint8Array[] = [];
  private end = 0;
  private started = false;
  private broken = false;

  constructor(
    private readonly onPage: (page: Page, at: number, last: number) => void,
    /** In a part of a file, the first packet may lack its beginning. */
    private readonly part = false,
  ) {}

  push(chunk: Uint8Array): void {
    if (this.broken) return;
    this.held = this.held.length
      ? Buffer.concat([this.held, chunk])
      : Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
    let at = 0;
    for (;;) {
      const { held } = this;
      if (held.length - at < 27) break;
      if (held.toString("latin1", at, at + 4) !== "OggS") {
        if (!this.started) throw new Error("This isn't an Ogg file.");
        this.broken = true;
        break;
      }
      const count = held[at + 26];
      if (held.length - at < 27 + count) break;
      const sizes = held.subarray(at + 27, at + 27 + count);
      const body = sizes.reduce((sum, size) => sum + size, 0);
      if (held.length - at < 27 + count + body) break;
      this.page(held.subarray(at, at + 27 + count + body), count);
      this.started = true;
      this.offset += 27 + count + body;
      at += 27 + count + body;
    }
    this.held = this.held.subarray(at);
  }

  /** To be called at the end, for a file with nothing in it. */
  finish(): void {
    if (!this.started) throw new Error("This isn't an Ogg file.");
  }

  private page(page: Buffer, count: number): void {
    const granule = Number(page.readBigInt64LE(6));
    let from = 27 + count;
    // The rest of a packet whose beginning isn't in this part.
    let orphan = this.part && !this.started && (page[5] & 1) === 1;
    const packets: Uint8Array[] = [];
    for (const size of page.subarray(27, 27 + count)) {
      this.rest.push(page.subarray(from, from + size));
      from += size;
      if (size === 255) continue;
      const data =
        this.rest.length > 1 ? Buffer.concat(this.rest) : this.rest[0];
      this.rest = [];
      if (orphan) orphan = false;
      else if (!isHeader(data)) packets.push(data);
    }
    // Bytes that go on in the next page outlive this chunk.
    this.rest = this.rest.map((bytes) => Buffer.from(bytes));
    if (packets.length === 0) return;
    const length = packets.reduce((sum, p) => sum + samplesOf(p), 0);
    // The page says when it ends. A later time than counted is a gap.
    const at = Math.max(this.end, granule - length);
    this.end = at + length;
    this.onPage({ from: this.offset, packets }, at, this.offset + page.length);
  }
}

const isHeader = (data: Uint8Array) =>
  data.length >= 8 &&
  /^Opus(Head|Tags)$/.test(Buffer.from(data.subarray(0, 8)).toString("latin1"));

/** All packets of a file, or of whole pages cut out of one. */
export function readOpus(
  bytes: Uint8Array,
  part = false,
): { packets: OpusPacket[] } {
  const packets: OpusPacket[] = [];
  const reader = new PageReader((page, start) => {
    let at = start;
    for (const data of page.packets) {
      const samples = samplesOf(data);
      packets.push({ data: Buffer.from(data), at, samples });
      at += samples;
    }
  }, part);
  reader.push(bytes);
  reader.finish();
  return { packets };
}

const CRC = Uint32Array.from({ length: 256 }, (_, i) => {
  let value = i << 24;
  for (let bit = 0; bit < 8; bit++) {
    value = value & 0x80000000 ? (value << 1) ^ 0x04c11db7 : value << 1;
  }
  return value >>> 0;
});

function page(
  packets: Buffer[],
  granule: number,
  sequence: number,
  flags: number,
): Buffer {
  const sizes: number[] = [];
  for (const { length } of packets) {
    for (let left = length; ; left -= 255) {
      sizes.push(Math.min(left, 255));
      if (left < 255) break;
    }
  }
  const head = Buffer.alloc(27 + sizes.length);
  head.write("OggS", 0, "latin1");
  head[5] = flags;
  head.writeBigInt64LE(BigInt(granule), 6);
  head.writeUInt32LE(1, 14);
  head.writeUInt32LE(sequence, 18);
  head[26] = sizes.length;
  head.set(sizes, 27);
  const whole = Buffer.concat([head, ...packets]);
  let crc = 0;
  for (const byte of whole) crc = (crc << 8) ^ CRC[(crc >>> 24) ^ byte];
  whole.writeUInt32LE(crc >>> 0, 22);
  return whole;
}

/** A page's worth: half a second, or fewer when they are large. */
const PAGE_PACKETS = 25;
const PAGE_SEGMENTS = 255;

export function writeOpus(packets: OpusPacket[]): Buffer {
  const head = Buffer.alloc(19);
  head.write("OpusHead", 0, "latin1");
  head[8] = 1;
  head[9] = packets[0] && !(packets[0].data[0] & 4) ? 1 : 2;
  head.writeUInt32LE(RATE, 12);
  const tags = Buffer.alloc(16);
  tags.write("OpusTags", 0, "latin1");
  const pages = [page([head], 0, 0, 2), page([tags], 0, 1, 0)];
  let batch: OpusPacket[] = [];
  let segments = 0;
  const flush = (last: boolean) => {
    const final = batch.at(-1);
    if (!final && !last) return;
    pages.push(
      page(
        batch.map((p) => p.data),
        final ? final.at + final.samples : 0,
        pages.length,
        last ? 4 : 0,
      ),
    );
    batch = [];
    segments = 0;
  };
  for (const packet of packets) {
    const before = batch.at(-1);
    const needs = Math.floor(packet.data.length / 255) + 1;
    if (
      batch.length >= PAGE_PACKETS ||
      segments + needs > PAGE_SEGMENTS ||
      (before && before.at + before.samples !== packet.at)
    ) {
      flush(false);
    }
    batch.push(packet);
    segments += needs;
  }
  flush(true);
  return Buffer.concat(pages);
}

/** One stretch of speech: when it is, and which bytes of the file hold it. */
export type Piece = {
  startMs: number;
  endMs: number;
  /** In 48,000ths of a second. */
  from: number;
  to: number;
  fromByte: number;
  /** The first byte after it. */
  toByte: number;
};

const ms = (samples: number) => Math.round((samples / RATE) * 1000);

/**
 * Finds someone's speech in a file that comes in chunks: pieces of at most 30
 * seconds, long pauses left out. Keeps a few numbers for each packet, never
 * the sound, so that hours of it take little memory.
 */
export async function findSpeech(
  chunks: AsyncIterable<Uint8Array> | Iterable<Uint8Array>,
): Promise<Piece[]> {
  const size: number[] = [];
  const at: number[] = [];
  const samples: number[] = [];
  const pageOf: number[] = [];
  const pages: Array<[from: number, to: number]> = [];
  const reader = new PageReader((page, start, last) => {
    pages.push([page.from, last]);
    let time = start;
    for (const data of page.packets) {
      size.push(data.length);
      at.push(time);
      samples.push(samplesOf(data));
      pageOf.push(pages.length - 1);
      time += samples.at(-1)!;
    }
  });
  for await (const chunk of chunks) reader.push(chunk);
  reader.finish();
  const end = (i: number) => at[i] + samples[i];

  // Loud packets in a row. In silence a browser still sends a few of full size
  // every 0.4 seconds: too short for speech, they must not hide a pause.
  const runs: Array<{ from: number; to: number; loud: number }> = [];
  for (let i = 0; i < size.length; i++) {
    if (size[i] <= QUIET_BYTES) continue;
    const last = runs.at(-1);
    if (last && at[i] - end(last.to) <= CLOSE) {
      last.to = i;
      last.loud += samples[i];
    } else {
      runs.push({ from: i, to: i, loud: samples[i] });
    }
  }
  // From the first speech to the last before a pause.
  const stretches: Array<{ from: number; to: number }> = [];
  for (const { from, to, loud } of runs) {
    if (loud < LEAST) continue;
    const last = stretches.at(-1);
    if (last && at[from] - end(last.to) < PAUSE) last.to = to;
    else stretches.push({ from, to });
  }
  /** Where a piece ends: at the end, or at the quietest moment before 30 s. */
  const lastOfPiece = (from: number, to: number): number => {
    const ends = (i: number) => end(i) - at[from];
    if (ends(to) <= MOST) return to;
    let best = from;
    let least = Infinity;
    let sum = 0;
    for (let i = from; i <= to && ends(i) <= MOST; i++) {
      sum += size[i];
      if (i - from >= LULL_PACKETS) sum -= size[i - LULL_PACKETS];
      // Of two equal moments the later one, for fewer pieces.
      if (ends(i) < EARLIEST_CUT || sum <= least) {
        if (ends(i) >= EARLIEST_CUT) least = sum;
        best = i;
      }
    }
    // The middle of the lull, not its end.
    return ends(best) > EARLIEST_CUT
      ? Math.max(from, best - LULL_PACKETS / 2)
      : best;
  };
  const pieces: Piece[] = [];
  for (const stretch of stretches) {
    let { from, to } = stretch;
    const [start, stop] = [at[from], end(to)];
    while (from > 0 && start - at[from - 1] <= MARGIN) from -= 1;
    while (to < size.length - 1 && end(to + 1) - stop <= MARGIN) to += 1;
    while (from <= to) {
      const until = lastOfPiece(from, to);
      // A packet may have begun on the page before.
      const page = Math.max(0, pageOf[from] - 1);
      pieces.push({
        startMs: ms(at[from]),
        endMs: ms(end(until)),
        from: at[from],
        to: end(until),
        fromByte: pages[page][0],
        toByte: pages[pageOf[until]][1],
      });
      from = until + 1;
    }
  }
  return pieces;
}

/** A piece as a file of its own, from the bytes that hold it. */
export function cutOut(
  bytes: Uint8Array,
  { from, to }: Pick<Piece, "from" | "to">,
): Buffer {
  const { packets } = readOpus(bytes, true);
  const inside = packets.filter((p) => {
    const middle = p.at + p.samples / 2;
    return middle >= from && middle < to;
  });
  const first = inside[0]?.at ?? 0;
  return writeOpus(inside.map((p) => ({ ...p, at: p.at - first })));
}
