/**
 * Videos are read and written without the graphics card, wherever a browser
 * can. With one, Chromium on Linux says that it can, and then its graphics
 * process ends, or nothing comes any more. That process belongs to all tabs,
 * so it isn't even tried. Phones keep theirs: they are made for it, and slow
 * and hot without.
 */
import { type InputVideoTrack, VideoSampleSink } from "mediabunny";

type Coder = {
  isConfigSupported(config: object): Promise<{ supported?: boolean }>;
};
type Way = { hardwareAcceleration?: "prefer-software" };

const isPhone = () => /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);

/** What to add to a config for it, or nothing where that can't be had. */
export async function withoutCard(coder: Coder, config: object): Promise<Way> {
  const way = { hardwareAcceleration: "prefer-software" as const };
  if (isPhone()) return {};
  const answer = await coder
    .isConfigSupported({ ...config, ...way })
    .catch(() => null);
  return answer?.supported ? way : {};
}

/** The pictures of a video. */
export async function picturesOf(
  track: InputVideoTrack,
): Promise<VideoSampleSink> {
  const config = await track.getDecoderConfig().catch(() => null);
  return new VideoSampleSink(
    track,
    config ? await withoutCard(VideoDecoder, config) : {},
  );
}
