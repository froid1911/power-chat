/**
 * Reads the recorder's Ogg Opus files and cuts them at pauses, without
 * decoding the sound: Opus says silence in a few bytes and speech in hundreds,
 * and its packets can be put into a new file as they are.
 */

const RATE = 48_000;
/** Up to this many bytes, 20 ms of sound are silence. */
const QUIET_BYTES = 12;
/** A pause this long ends a piece. */
const PAUSE = 1.5 * RATE;
/** Kept of the silence before and after speech. */
const MARGIN = 0.2 * RATE;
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
function samplesOf(packet: Buffer): number {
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
  return frame * frames;
}

export function readOpus(bytes: Buffer): {
  packets: OpusPacket[];
} {
  if (bytes.toString("latin1", 0, 4) !== "OggS") {
    throw new Error("This isn't an Ogg file.");
  }
  const packets: OpusPacket[] = [];
  let rest: Buffer[] = [];
  let headers = 2;
  let end = 0;
  let offset = 0;
  while (offset + 27 <= bytes.length) {
    if (bytes.toString("latin1", offset, offset + 4) !== "OggS") break;
    const granule = Number(bytes.readBigInt64LE(offset + 6));
    const count = bytes[offset + 26];
    const sizes = bytes.subarray(offset + 27, offset + 27 + count);
    let from = offset + 27 + count;
    // A page that was cut off isn't used.
    if (from + sizes.reduce((sum, size) => sum + size, 0) > bytes.length) break;
    const done: Buffer[] = [];
    for (const size of sizes) {
      rest.push(bytes.subarray(from, from + size));
      from += size;
      if (size === 255) continue;
      const data = Buffer.concat(rest);
      rest = [];
      if (headers > 0) headers -= 1;
      else done.push(data);
    }
    offset = from;
    if (done.length === 0) continue;
    const lengths = done.map(samplesOf);
    const length = lengths.reduce((sum, one) => sum + one, 0);
    // The page says when it ends. A later time than counted is a gap.
    let at = Math.max(end, granule - length);
    for (const [i, data] of done.entries()) {
      packets.push({ data, at, samples: lengths[i] });
      at += lengths[i];
    }
    end = at;
  }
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

export type Piece = { startMs: number; endMs: number; file: Buffer };

/** Someone's speech in pieces of at most 30 seconds, long pauses left out. */
export function cutSpeech(bytes: Buffer): Piece[] {
  const { packets } = readOpus(bytes);
  const end = (p: OpusPacket) => p.at + p.samples;
  // Stretches of speech: from the first loud packet to the last before a pause.
  const stretches: Array<{ from: number; to: number; loud: number }> = [];
  for (const [i, packet] of packets.entries()) {
    if (packet.data.length <= QUIET_BYTES) continue;
    const last = stretches.at(-1);
    if (last && packet.at - end(packets[last.to]) < PAUSE) {
      last.to = i;
      last.loud += packet.samples;
    } else {
      stretches.push({ from: i, to: i, loud: packet.samples });
    }
  }
  const pieces: Piece[] = [];
  for (const stretch of stretches) {
    if (stretch.loud < LEAST) continue;
    let { from, to } = stretch;
    const [start, stop] = [packets[from].at, end(packets[to])];
    while (from > 0 && start - packets[from - 1].at <= MARGIN) from -= 1;
    while (to < packets.length - 1 && end(packets[to + 1]) - stop <= MARGIN) {
      to += 1;
    }
    while (from <= to) {
      const until = lastOfPiece(packets, from, to);
      const cut = packets.slice(from, until + 1);
      const first = cut[0].at;
      pieces.push({
        startMs: Math.round((first / RATE) * 1000),
        endMs: Math.round((end(packets[until]) / RATE) * 1000),
        file: writeOpus(cut.map((p) => ({ ...p, at: p.at - first }))),
      });
      from = until + 1;
    }
  }
  return pieces;
}

/** Where a piece ends: at the end, or at the quietest moment before 30 s. */
function lastOfPiece(packets: OpusPacket[], from: number, to: number): number {
  const start = packets[from].at;
  const ends = (i: number) => packets[i].at + packets[i].samples - start;
  if (ends(to) <= MOST) return to;
  let best = from;
  let least = Infinity;
  let sum = 0;
  for (let i = from; i <= to && ends(i) <= MOST; i++) {
    sum += packets[i].data.length;
    if (i - from >= LULL_PACKETS) sum -= packets[i - LULL_PACKETS].data.length;
    if (ends(i) < EARLIEST_CUT) {
      best = i;
      continue;
    }
    // The later of two equal moments, for fewer pieces.
    if (sum <= least) {
      least = sum;
      best = i;
    }
  }
  // The middle of the lull, not its end.
  return ends(best) > EARLIEST_CUT ? best - LULL_PACKETS / 2 : best;
}
