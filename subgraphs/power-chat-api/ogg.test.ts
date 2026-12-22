import { describe, expect, it } from "vitest";
import {
  cutOut,
  findSpeech,
  readOpus,
  writeOpus,
  type OpusPacket,
} from "./ogg.js";

/** 20 ms of stereo sound, as LiveKit's recorder writes it (TOC 252). */
const packet = (size: number, fill = 7) => {
  const data = Buffer.alloc(size, fill);
  data[0] = 252;
  return data;
};
const talk = (seconds: number, size = 320) =>
  Array.from({ length: seconds * 50 }, () => packet(size));
const quiet = (seconds: number) =>
  Array.from({ length: seconds * 50 }, () => packet(3));
const file = (...parts: Buffer[][]) => {
  let at = 0;
  const packets: OpusPacket[] = parts.flat().map((data) => {
    const one = { data, at, samples: 960 };
    at += 960;
    return one;
  });
  return writeOpus(packets);
};
/** In odd chunks, as a network gives them. */
function* chunked(bytes: Buffer, size = 1000) {
  for (let i = 0; i < bytes.length; i += size) {
    yield bytes.subarray(i, i + size);
  }
}
const spans = async (bytes: Buffer) =>
  (await findSpeech(chunked(bytes))).map((p) => [p.startMs, p.endMs]);

describe("Ogg Opus files", () => {
  it("reads back what it wrote, packets longer than a page segment included", () => {
    const bytes = file([packet(320), packet(255), packet(3), packet(700)]);
    const { packets } = readOpus(bytes);
    expect(packets.map((p) => p.data.length)).toEqual([320, 255, 3, 700]);
    expect(packets.map((p) => p.at)).toEqual([0, 960, 1920, 2880]);
  });

  it("writes the checksum players look for", () => {
    // The first page of any file starts the same; its checksum is known.
    const bytes = file([packet(3)]);
    const again = Buffer.from(bytes);
    again.writeUInt32LE(0, 22);
    expect(bytes.readUInt32LE(22)).not.toBe(0);
    expect(readOpus(bytes).packets).toHaveLength(1);
  });

  it("keeps the time when the recorder leaves a gap in the file", () => {
    const first = file(talk(1));
    const { packets } = readOpus(first);
    const later = packets.map((p) => ({ ...p, at: p.at + 48_000 * 10 }));
    const { packets: read } = readOpus(writeOpus([...packets, ...later]));
    expect(read[50].at).toBe(48_000 * 10);
  });

  it("refuses what isn't Ogg, and reads a file that was cut off", () => {
    expect(() => readOpus(Buffer.from("<html>nope</html>"))).toThrow(/Ogg/);
    const bytes = file(talk(3));
    const { packets } = readOpus(bytes.subarray(0, bytes.length - 500));
    expect(packets.length).toBeGreaterThan(40);
    expect(packets.length).toBeLessThan(150);
  });
});

describe("cutting at pauses", () => {
  it("leaves out long silence and keeps each piece's time", async () => {
    expect(await spans(file(quiet(5), talk(4), quiet(10), talk(2)))).toEqual([
      [4800, 9200],
      [18800, 21000],
    ]);
  });

  it("keeps a short pause inside a sentence", async () => {
    expect(await spans(file(talk(2), quiet(1), talk(2)))).toEqual([[0, 5000]]);
  });

  it("cuts someone who talks on at the quietest moment", async () => {
    const pieces = await spans(file(talk(24), talk(1, 40), talk(20)));
    expect(pieces).toHaveLength(2);
    expect(pieces[0][1]).toBeGreaterThanOrEqual(24_000);
    expect(pieces[0][1]).toBeLessThanOrEqual(25_000);
    expect(pieces[1][0]).toBe(pieces[0][1]);
  });

  it("never makes a piece longer than 30 seconds", async () => {
    for (const [start, end] of await spans(file(talk(200)))) {
      expect(end - start).toBeLessThanOrEqual(30_000);
    }
  });

  it("gives nothing for silence, a click or an empty file", async () => {
    expect(await spans(file(quiet(60)))).toEqual([]);
    expect(await spans(file(quiet(3), [packet(300)], quiet(3)))).toEqual([]);
    expect(await spans(file([]))).toEqual([]);
  });

  it("hears a quick yes", async () => {
    const yes = talk(1).slice(0, 10);
    expect(await spans(file(quiet(3), yes, quiet(3)))).toEqual([[2800, 3400]]);
  });

  it("cuts each piece out of the bytes it names, whatever the chunks", async () => {
    const whole = file(talk(40), quiet(5), talk(3), quiet(2), talk(1));
    const pieces = await findSpeech(chunked(whole, 777));
    expect(pieces).toEqual(await findSpeech([whole]));
    expect(pieces.length).toBeGreaterThanOrEqual(4);
    for (const piece of pieces) {
      const bytes = whole.subarray(piece.fromByte, piece.toByte);
      const { packets } = readOpus(cutOut(bytes, piece));
      expect(packets[0].at).toBe(0);
      expect(packets).toHaveLength((piece.to - piece.from) / 960);
    }
    const { fromByte, toByte } = pieces.at(-1)!;
    expect(toByte - fromByte).toBeLessThan(whole.length / 10);
  });

  it("refuses packets that claim to be longer than any can be", async () => {
    // 63 frames of 60 ms in a few bytes.
    const liar = Buffer.alloc(20, 7);
    liar[0] = 27;
    liar[1] = 63;
    await expect(spans(file([liar, liar]))).rejects.toThrow("Opus");
  });

  it("goes through a four-hour file quickly", async () => {
    const hours = file(
      ...Array.from({ length: 480 }, () => [talk(1), quiet(29)]).flat(),
    );
    const start = performance.now();
    expect(await spans(hours)).toHaveLength(480);
    expect(performance.now() - start).toBeLessThan(5000);
  });
});
