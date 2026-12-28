/** Pictures, videos and sounds that the chat shows only on a click, or that are in an archive. */
import {
  type RefObject,
  type SyntheticEvent,
  useEffect,
  useState,
} from "react";
import { playing, stopped } from "../lib/playback.js";
import { useRoom } from "../lib/use-room.js";
import { fitWhole, type Size } from "../lib/zoom.js";

/**
 * An address for a file. Of a drawing it is a `data:` one: someone may open
 * the picture in a tab of its own, and scripts in it would then run as if they
 * were the app's.
 */
function useUrl(bytes: Blob, type: string, onFail: (why: string) => void) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    const typed = bytes.slice(0, bytes.size, type);
    if (type !== "image/svg+xml") {
      const made = URL.createObjectURL(typed);
      const timer = setTimeout(() => setUrl(made), 0);
      return () => {
        clearTimeout(timer);
        URL.revokeObjectURL(made);
      };
    }
    const reader = new FileReader();
    reader.onload = () => setUrl(reader.result as string);
    reader.onerror = () => onFail("This picture can't be shown.");
    reader.readAsDataURL(typed);
    return () => reader.abort();
  }, [bytes, type, onFail]);
  return url;
}

type Props = {
  bytes: Blob;
  name: string;
  type: string;
  onFail: (why: string) => void;
};

const ELSEWHERE = "Download it to open it in another app.";

export function PictureView({
  bytes,
  name,
  type,
  zoom,
  area,
  onFail,
}: Props & { zoom: number; area: RefObject<HTMLElement | null> }) {
  const url = useUrl(bytes, type, onFail);
  const [size, setSize] = useState<Size | null>(null);
  const { width, height } = useRoom(area);
  const room = { width: width - 32, height: height - 32 };
  // A drawing is sharp at any size; a photo isn't shown larger than it is.
  const drawing = type === "image/svg+xml";
  const fit = size && fitWhole(size, room, drawing ? 20 : 1);
  return (
    <div className="flex min-h-full w-fit min-w-full items-center justify-center p-4">
      {url && (
        <img
          src={url}
          alt={name}
          draggable={false}
          onLoad={({ currentTarget: { naturalWidth, naturalHeight } }) =>
            // Firefox gives a drawing without a size none.
            setSize({
              width: naturalWidth || 600,
              height: naturalHeight || 600,
            })
          }
          onError={() =>
            onFail(`This browser can't show this picture. ${ELSEWHERE}`)
          }
          className="pc-checkers max-w-none! rounded-[2px]"
          style={
            fit
              ? { width: fit.width * zoom, height: fit.height * zoom }
              : { visibility: "hidden", position: "absolute" }
          }
        />
      )}
    </div>
  );
}

export function MediaView({
  bytes,
  name,
  type,
  sound,
  onFail,
}: Props & { sound: boolean }) {
  const url = useUrl(bytes, type, onFail);
  const player = {
    onPlay: (e: SyntheticEvent<HTMLMediaElement>) => playing(e.currentTarget),
    onPause: (e: SyntheticEvent<HTMLMediaElement>) => stopped(e.currentTarget),
    ...{ src: url ?? undefined, controls: true, "aria-label": name },
    onError: () =>
      url &&
      onFail(
        `This browser can't play this ${sound ? "sound" : "video"}. ${ELSEWHERE}`,
      ),
  };
  return (
    <div className="flex h-full items-center justify-center p-4">
      {sound ? (
        <audio {...player} className="w-[480px] max-w-full" />
      ) : (
        <video {...player} playsInline className="max-h-full max-w-full" />
      )}
    </div>
  );
}
