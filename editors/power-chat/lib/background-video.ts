import { ImageSegmenter } from "@mediapipe/tasks-vision";
import { lastingUrl } from "./app-version.js";
import type { Background } from "./background.js";
import { createView, type View } from "./background-gl.js";
import { model } from "./background-model.js";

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

export class Camera {
  private segmenter?: ImageSegmenter;
  private canvas?: OffscreenCanvas;
  private view?: View;
  private image?: ImageBitmap;

  private timestamp = 0;
  private skip = false;
  /** Whether the graphics card has drawn a picture yet. */
  private warm = false;
  /** For slow devices: a mask for every second picture, and half its size. */
  reduced = false;
  small = false;

  /** `pictureOf` is given: blurring needs no pictures, and works without them. */
  constructor(private pictureOf: (id: string) => Promise<ImageBitmap>) {}

  async open(track: MediaStreamTrack) {
    const modelAssetPath = asset(model);
    const { width = 640, height = 360 } = track.getSettings();
    const canvas = new OffscreenCanvas(width, height);
    this.canvas = canvas;
    this.view = createView(canvas);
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
    if (background.startsWith("picture:")) {
      const image = await this.pictureOf(background.slice(8));
      try {
        this.view!.picture(image);
      } finally {
        image.close();
      }
    } else this.view!.blur(background === "blur-light" ? "light" : "strong");
    this.skip = false;
  }

  // Nothing is sent before the first mask: no picture leaves untreated.
  transform(
    frame: VideoFrame,
    controller: TransformStreamDefaultController<VideoFrame>,
  ) {
    try {
      const canvas = this.canvas!;
      const view = this.view!;
      const half = (side: number) =>
        this.small ? 2 * Math.round(side / 4) : side;
      const w = half(frame.displayWidth);
      const h = half(frame.displayHeight);
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
        this.skip = false;
      }
      if (view.lost()) throw new Error("Lost WebGL context.");
      view.load(frame);
      if (!this.skip) {
        this.timestamp = Math.max(this.timestamp + 1, performance.now());
        let masked = false;
        // The segmenter makes the canvas as large as the picture it gets, so a
        // slow device hands it the same picture marked as half the size.
        const seen = this.small
          ? new VideoFrame(frame, { displayWidth: w, displayHeight: h })
          : frame;
        try {
          // The mask of this very picture: the segmenter answers before it returns.
          this.segmenter!.segmentForVideo(seen, this.timestamp, (result) => {
            try {
              const mask = result.confidenceMasks?.[0];
              if (!mask) throw new Error("Missing person mask.");
              view.mask(mask.getAsWebGLTexture(), mask.width, mask.height);
              masked = true;
            } finally {
              result.close();
            }
          });
        } finally {
          if (seen !== frame) seen.close();
        }
        if (!masked) throw new Error("Missing person mask.");
      }
      this.skip = this.reduced && !this.skip;
      view.draw();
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

  async destroy() {
    try {
      this.segmenter?.close();
    } finally {
      this.view?.destroy();
      this.view = undefined;
      this.canvas = undefined;
    }
  }
}
