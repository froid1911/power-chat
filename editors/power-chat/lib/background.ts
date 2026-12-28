/**
 * What is behind someone in their own camera's picture: blurred, or another
 * picture. All of it happens on this device, before anything is sent.
 */
import type {
  Track,
  TrackProcessor,
  VideoProcessorOptions,
} from "livekit-client";

/** Kept as it is in the call settings. */
export type Background =
  | "none"
  | "blur-light"
  | "blur-strong"
  | `picture:${string}`;

export type BackgroundPicture = {
  id: string;
  name: string;
  /** Small, for choosing. */
  thumb: string;
  /** Someone added it on this device, and can remove it. */
  own: boolean;
};

/** Between the camera and LiveKit. What fails in it leaves the plain picture. */
export type BackgroundProcessor = TrackProcessor<
  Track.Kind.Video,
  VideoProcessorOptions
> & {
  /** Another background, without a break in the picture. */
  use: (background: Background) => Promise<void>;
  works: () => boolean;
};

/** False where the browser or the device can't do it. */
export const backgroundsWork = (): boolean => false;

/** Loads what it needs, before it is needed. */
export const loadBackgrounds = (): Promise<void> => Promise.resolve();

export const listPictures = (): Promise<BackgroundPicture[]> =>
  Promise.resolve([]);

export const addPicture = (_file: Blob): Promise<BackgroundPicture> =>
  Promise.reject(new Error("Not yet."));

export const removePicture = (_id: string): Promise<void> => Promise.resolve();

/** `onBroken` is told once, when it stops working after it had worked. */
export function createBackground(
  _first: Background,
  _onBroken: () => void,
): BackgroundProcessor {
  throw new Error("Not yet.");
}
