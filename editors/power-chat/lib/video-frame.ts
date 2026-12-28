import { ALL_FORMATS, CanvasSink, CustomSource, Input } from "mediabunny";
import { fitBox, type Still } from "./files.js";

export async function videoFrame(
  size: number,
  read: (start: number, end: number) => Promise<Blob>,
  signal: AbortSignal,
): Promise<Still> {
  // Even a malformed index or a long run between keyframes has a limit.
  let left = Math.min(size - 1, 4 * 1024 * 1024);
  const source = new CustomSource({
    getSize: () => size,
    prefetchProfile: size < 512 * 1024 ? "none" : "fileSystem",
    async read(start, end) {
      signal.throwIfAborted();
      left -= end - start;
      if (left < 0) throw new Error("Too much data for a preview.");
      const bytes = await read(start, end);
      if (bytes.size !== end - start) throw new Error("Incomplete video.");
      return new Uint8Array(await bytes.arrayBuffer());
    },
  });
  const input = new Input({ formats: ALL_FORMATS, source });
  const dispose = () => input.dispose();
  signal.addEventListener("abort", dispose, { once: true });
  try {
    signal.throwIfAborted();
    const track = await input.getPrimaryVideoTrack();
    if (!track || !(await track.canDecode()))
      throw new Error("No playable video.");
    const seconds =
      (await input.getDurationFromMetadata()) ??
      (await track.computeDuration());
    if (!Number.isFinite(seconds) || seconds <= 0)
      throw new Error("Unknown length.");
    const { width, height } = fitBox(
      await track.getDisplayWidth(),
      await track.getDisplayHeight(),
      640,
      560,
    );
    const sink = new CanvasSink(track, { width, height, fit: "fill" });
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d")!;
    const start = await track.getFirstTimestamp();
    const first = await sink.getCanvas(start);
    if (!first) throw new Error("No frame.");
    context.drawImage(first.canvas, 0, 0);
    const pixels = context.getImageData(0, 0, width, height).data;
    let bright = 0;
    for (let i = 0; i < pixels.length; i += 4)
      if (Math.max(pixels[i], pixels[i + 1], pixels[i + 2]) > 30) bright++;
    if (bright < width * height * 0.03) {
      const later = await sink.getCanvas(start + Math.min(3, seconds / 10));
      if (later) context.drawImage(later.canvas, 0, 0);
    }
    return { url: canvas.toDataURL("image/jpeg", 0.82), seconds };
  } finally {
    signal.removeEventListener("abort", dispose);
    input.dispose();
  }
}
