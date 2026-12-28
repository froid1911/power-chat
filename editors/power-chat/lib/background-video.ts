import { VideoTransformer } from "@livekit/track-processors";
import { ImageSegmenter } from "@mediapipe/tasks-vision";
import { lastingUrl } from "./app-version.js";
import type { Background } from "./background.js";
import { model } from "./background-model.js";
import { picture } from "./background-pictures.js";

export function asset(url: URL) {
  return lastingUrl(url.href) ?? url.href;
}

const files = {
  wasmLoaderPath: asset(
    new URL(
      "../../../node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.js",
      import.meta.url,
    ),
  ),
  wasmBinaryPath: asset(
    new URL(
      "../../../node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.wasm",
      import.meta.url,
    ),
  ),
};

// MediaPipe installs the loader on window. Two cameras starting together
// (preview and call) mustn't take each other's factory.
let starting = Promise.resolve();

export class Camera extends VideoTransformer<{ background: Background }> {
  private segmenter?: ImageSegmenter;
  private image?: ImageBitmap;

  private timestamp = 0;
  private skip = false;
  /** Whether the graphics card has drawn a picture yet. */
  private warm = false;
  /** For slow devices: a mask for every second picture, and half its size. */
  reduced = false;
  small = false;

  async open(track: MediaStreamTrack) {
    const modelAssetPath = asset(model);
    const { width = 640, height = 360 } = track.getSettings();
    const canvas = new OffscreenCanvas(width, height);
    await super.init({
      outputCanvas: canvas,
      inputElement: document.createElement("video"),
    });
    if (!this.gl) throw new Error("WebGL isn't available.");
    this.gl.setTemporalSmoothing(true);
    this.gl.setAlphaRange([0.15, 0.88]);
    const ready = starting.then(() =>
      ImageSegmenter.createFromOptions(files, {
        baseOptions: { modelAssetPath, delegate: "GPU" },
        canvas,
        runningMode: "VIDEO",
        outputConfidenceMasks: true,
        outputCategoryMask: false,
      }),
    );
    starting = ready.then(
      () => {},
      () => {},
    );
    this.segmenter = await ready;
  }

  async update({ background }: { background: Background }) {
    if (background === "none") return;
    if (
      background !== "blur-light" &&
      background !== "blur-strong" &&
      !background.startsWith("picture:")
    )
      throw new Error("Unknown background.");
    const image = background.startsWith("picture:")
      ? await picture(background.slice(8))
      : undefined;
    try {
      await this.gl!.setBackgroundImage(image ?? null);
      this.gl!.setBlurRadius(
        background === "blur-light"
          ? 10
          : background === "blur-strong"
            ? 64
            : null,
      );
    } catch (error) {
      image?.close();
      throw error;
    }
    this.image?.close();
    this.image = image;

    this.skip = false;
  }

  // LiveKit's BackgroundTransformer sends an untreated first frame and
  // catches segmentation failures. Use its WebGL passes only after a mask.
  transform(
    frame: VideoFrame,
    controller: TransformStreamDefaultController<VideoFrame>,
  ) {
    try {
      const canvas = this.canvas!;
      const half = (side: number) =>
        this.small ? 2 * Math.round(side / 4) : side;
      const w = half(frame.displayWidth);
      const h = half(frame.displayHeight);
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
        this.skip = false;
      }
      if (canvas.getContext("webgl2")!.isContextLost())
        throw new Error("Lost WebGL context.");
      if (!this.skip) {
        this.timestamp = Math.max(this.timestamp + 1, performance.now());
        let masked = false;
        this.segmenter!.segmentForVideo(frame, this.timestamp, (result) => {
          try {
            const mask = result.confidenceMasks?.[0];
            if (!mask) throw new Error("Missing person mask.");
            this.gl!.updateMask(
              mask.getAsWebGLTexture(),
              "alpha",
              false,
              frame,
            );
            masked = true;
          } finally {
            result.close();
          }
        });
        if (!masked) throw new Error("Missing person mask.");
      }
      this.skip = this.reduced && !this.skip;
      this.gl!.renderFrame(frame);
      // The first picture waits for the graphics card to start up. Sent that
      // late, the call server puts the small copy ahead of the bigger ones and
      // can't switch to them any more: the others keep the small one.
      if (this.warm)
        controller.enqueue(
          new VideoFrame(canvas, { timestamp: frame.timestamp }),
        );
      this.warm = true;
    } finally {
      frame.close();
    }
  }

  override async destroy() {
    try {
      this.segmenter?.close();
    } finally {
      this.image?.close();
      await super.destroy();
    }
  }
}
