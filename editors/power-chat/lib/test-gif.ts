/** For tests: small GIF files, made of their blocks. */
const letters = (word: string) => [...new TextEncoder().encode(word)];

/** One picture of a single point. */
export const FRAME = [0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 1, 0, 0];
/** How often it plays again; 0 is for ever. */
export const repeats = (times: number) => [
  ...[0x21, 0xff, 11, ...letters("NETSCAPE2.0")],
  ...[3, 1, times, 0, 0],
];
export const ENDLESS = repeats(0);

export function gifUrl(...blocks: number[][]): string {
  const head = [...letters("GIF89a"), 1, 0, 1, 0, 0, 0, 0];
  const bytes = Uint8Array.from([...head, ...blocks.flat(), 0x3b]);
  return `data:image/gif;base64,${Buffer.from(bytes).toString("base64")}`;
}
