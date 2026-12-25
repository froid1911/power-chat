/**
 * What the links in a message lead to, each in a box of its own: a page, a
 * video that plays here, a post on X, or another message in the chat.
 */
import {
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { ChatMessage, LinkPreview } from "../lib/api.js";
import { isCallNote } from "../lib/call-note.js";
import { useChat } from "../lib/chat.js";
import { fileUrl, filesLabel, fitBox, gifOf, isImage } from "../lib/files.js";
import { renderMessage, stamp } from "../lib/format.js";
import { ChatLinks, readLink } from "../lib/links.js";
import { linksIn } from "../lib/links-in.js";
import { playerUrl, X_ORIGIN, xPostHeight, xPostUrl } from "../lib/previews.js";
import { useNames } from "../lib/profiles.js";
import { PlayIcon } from "./icons.js";
import { GifEmbed, PlayCard, useFile, useSeen } from "./MessageFiles.js";
import { Avatar } from "./ui.js";

const BOX =
  "max-w-full rounded-lg border border-[var(--pc-line)] bg-[var(--pc-side)]";
const TITLE = "font-semibold text-[#8fb8ff] hover:underline";
/** The room for a picture inside a box, in pixels. */
const INNER = 406;

function useLinkPreviews(message: ChatMessage): readonly LinkPreview[] {
  const { previews } = useChat();
  const { id, content, deleted, pending, failed } = message;
  const has = useMemo(
    () =>
      !deleted &&
      !pending &&
      !failed &&
      !isCallNote(id) &&
      !gifOf(content) &&
      linksIn(content).length > 0,
    [id, content, deleted, pending, failed],
  );
  useEffect(() => {
    if (has) previews.want(id, content);
  }, [has, previews, id, content]);
  return useSyncExternalStore(previews.subscribe, () =>
    previews.of(has ? id : ""),
  );
}

export function LinkPreviews({
  message,
  is24h,
}: {
  message: ChatMessage;
  is24h: boolean;
}) {
  const previews = useLinkPreviews(message);
  if (previews.length === 0) return null;
  return (
    <div className="mt-1.5 flex flex-col items-start gap-1.5">
      {previews.map((preview) => (
        <Preview key={preview.link} preview={preview} is24h={is24h} />
      ))}
    </div>
  );
}

type Shown = { preview: LinkPreview; is24h: boolean };

function Preview({ preview, is24h }: Shown) {
  const { message, player, picture, title, text } = preview;
  if (message)
    return (
      <LinkedMessage link={preview.link} message={message} is24h={is24h} />
    );
  if (player?.kind === "X")
    return <XPost preview={preview} id={player.id} is24h={is24h} />;
  if (player?.kind === "FILE")
    return <VideoFile preview={preview} url={player.id} />;
  if (picture && !title && !text) return <Media preview={preview} most={400} />;
  return <Page preview={preview} is24h={is24h} />;
}

/** A link out of the chat. */
function Out(props: {
  to: string;
  label?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <a
      href={props.to}
      target="_blank"
      rel="noreferrer noopener"
      aria-label={props.label}
      className={props.className}
    >
      {props.children}
    </a>
  );
}

function Page({ preview, is24h }: Shown) {
  const { link, site, author, title, text, at, picture, player } = preview;
  const large = player !== null || picture?.large;
  return (
    <div
      className={`${BOX} p-3 ${large ? "w-[432px]" : "w-fit max-w-[min(432px,100%)]!"}`}
    >
      <div className="flex gap-4">
        <div className="min-w-0 flex-1">
          {site && !at && (
            <p className="mb-0.5 truncate text-[12px] text-[var(--pc-text-3)]">
              {site}
            </p>
          )}
          {author && (
            <p className="truncate text-[13.5px] font-semibold">
              {title ? (
                author
              ) : (
                <Out to={link} className="hover:underline">
                  {author}
                </Out>
              )}
            </p>
          )}
          {title && (
            <Out
              to={link}
              className={`${TITLE} line-clamp-3 text-[15px] leading-snug`}
            >
              {title}
            </Out>
          )}
          {text && (
            <p
              className={`mt-1 whitespace-pre-wrap text-[13.5px] leading-[1.45] [overflow-wrap:anywhere] ${title ? "line-clamp-4 text-[var(--pc-text-2)]" : "line-clamp-[14]"}`}
            >
              {text}
            </p>
          )}
        </div>
        {picture && !large && (
          <Out to={link} label={title ?? link} className="shrink-0">
            <LinkPicture
              path={picture.path}
              className="h-[72px] w-[72px] rounded-md"
            />
          </Out>
        )}
      </div>
      {large && (
        <div className="mt-2.5">
          <Media preview={preview} most={INNER} />
        </div>
      )}
      {at && (
        <p className="mt-2 text-[12px] text-[var(--pc-text-3)]">
          {site} · {stamp(at, is24h)}
        </p>
      )}
    </div>
  );
}

/** A page's picture. Switchboard fetched it, so the site isn't asked. */
function LinkPicture({ path, className }: { path: string; className: string }) {
  const { api } = useChat();
  const [ref, seen] = useSeen<HTMLSpanElement>();
  const [state, setState] = useState<{ url?: string; failed?: boolean }>({});
  useEffect(() => {
    if (!seen) return;
    let live = true;
    fileUrl(path, () => api.fetchPicture(path))
      .then((url) => live && setState({ url }))
      .catch(() => live && setState({ failed: true }));
    return () => {
      live = false;
    };
  }, [api, path, seen]);
  return (
    <span
      ref={ref}
      className={`block overflow-hidden bg-[var(--pc-raised)] ${state.url || state.failed ? "" : "pc-shimmer"} ${className}`}
    >
      {state.url && (
        <img
          src={state.url}
          alt=""
          draggable={false}
          className="h-full w-full object-cover"
        />
      )}
    </span>
  );
}

/** A page's large picture, or its video, which plays in the same place. */
function Media({ preview, most }: { preview: LinkPreview; most: number }) {
  const { link, title, picture, player } = preview;
  const [plays, setPlays] = useState(false);
  const url = player && playerUrl(player);
  const { width, height } = !url
    ? fitBox(picture?.width ?? null, picture?.height ?? null, most, 320)
    : player.tall
      ? { width: 225, height: 400 }
      : { width: INNER, height: (INNER * 9) / 16 };
  const shape = { width, maxWidth: "100%", aspectRatio: `${width}/${height}` };
  const still = picture && (
    <LinkPicture path={picture.path} className="h-full w-full rounded-md" />
  );
  if (!url) {
    return (
      <Out
        to={link}
        label={title ?? link}
        className="block transition hover:brightness-110"
      >
        <span className="block" style={shape}>
          {still}
        </span>
      </Out>
    );
  }
  if (plays) {
    return (
      <iframe
        src={url}
        title={title ?? "Video"}
        style={shape}
        className="block rounded-md bg-black"
        allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
        allowFullScreen
        referrerPolicy="strict-origin-when-cross-origin"
        sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-presentation"
      />
    );
  }
  return (
    <button
      type="button"
      aria-label={title ? `Play ${title}` : "Play the video"}
      onClick={() => setPlays(true)}
      style={shape}
      className="group/play relative block overflow-hidden rounded-md bg-black"
    >
      {still}
      <span className="absolute inset-0 flex items-center justify-center">
        <span className="flex h-14 w-14 items-center justify-center rounded-full bg-black/65 text-white transition group-hover/play:bg-[var(--pc-amber)]! group-hover/play:text-[var(--pc-amber-ink)]!">
          <PlayIcon size={26} />
        </span>
      </span>
    </button>
  );
}

function VideoFile({ preview, url }: { preview: LinkPreview; url: string }) {
  const [state, setState] = useState<"idle" | "plays" | "failed">("idle");
  if (state === "plays") {
    return (
      <video
        src={url}
        controls
        autoPlay
        playsInline
        onError={() => setState("failed")}
        className="max-h-[320px] w-[400px] max-w-full rounded-lg bg-black"
      />
    );
  }
  return (
    <PlayCard
      name={preview.title ?? preview.link}
      onPlay={() => setState("plays")}
    >
      {state === "failed"
        ? "This video doesn't play here. Open its link instead."
        : `Video, ${preview.site}`}
    </PlayCard>
  );
}

/** Of posts shown before, so that the list doesn't move for them again. */
const postHeights = new Map<string, number>();

/**
 * A post on X with a photo or a video, which only X itself shows. Its own view
 * takes the place of ours once it is there; blocked, ours stays.
 */
function XPost({ preview, id, is24h }: Shown & { id: string }) {
  const [ref, seen] = useSeen<HTMLDivElement>();
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState<number | null>(null);
  useEffect(() => {
    if (!seen) return;
    const hear = (event: MessageEvent) => {
      if (event.origin !== X_ORIGIN) return;
      if (event.source !== frame.current?.contentWindow) return;
      const said = xPostHeight(event.data);
      if (!said) return;
      postHeights.set(id, said);
      setHeight(said);
    };
    window.addEventListener("message", hear);
    return () => window.removeEventListener("message", hear);
  }, [seen, id]);
  return (
    <div
      ref={ref}
      className="relative w-[432px] max-w-full overflow-hidden rounded-xl"
      style={{ height: height ?? postHeights.get(id) }}
    >
      {!height && <Page preview={preview} is24h={is24h} />}
      {seen && (
        <iframe
          ref={frame}
          src={xPostUrl(id)}
          title={`${preview.author ?? "A post"} on X`}
          className={`absolute inset-0 h-full w-full ${height ? "" : "pointer-events-none opacity-0"}`}
          allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
          allowFullScreen
          sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox"
        />
      )}
    </div>
  );
}

/** A message that is linked to, as far as a glance goes. */
function LinkedMessage(props: {
  link: string;
  message: ChatMessage;
  is24h: boolean;
}) {
  const { message, is24h } = props;
  const links = useContext(ChatLinks);
  const nameOf = useNames();
  const link = readLink(props.link, window.location.origin);
  // Another Connect has links of the same form; they don't lead here.
  const place = link?.kind === "dm" ? message.serverId : message.channelId;
  if (!links || link?.id !== place) return null;
  const name = nameOf(message.authorId, message.authorName);
  const gif = gifOf(message.content);
  const picture = message.attachments.find((file) => isImage(file.mimeType));
  const others = message.attachments.filter((file) => file !== picture);
  return (
    <div
      className={`${BOX} relative w-fit min-w-[220px] max-w-[min(432px,100%)]! px-3 py-2.5 transition hover:border-[var(--pc-text-3)]`}
    >
      <div className="flex items-center gap-2">
        <Avatar
          userId={message.authorId}
          name={name}
          color={message.authorColor}
          size={20}
        />
        <span className="truncate text-[13.5px] font-semibold">{name}</span>
        <time
          dateTime={message.createdAt}
          className="shrink-0 text-[12px] text-[var(--pc-text-3)]"
        >
          {stamp(message.createdAt, is24h)}
        </time>
      </div>
      {gif ? (
        <GifEmbed url={gif} />
      ) : (
        message.content && (
          <div className="pc-message-text mt-1 line-clamp-6 text-[14px]">
            {renderMessage(message.content)}
          </div>
        )
      )}
      {picture && <Shot message={message} file={picture} />}
      {others.length > 0 && (
        <p className="mt-1 truncate text-[13px] text-[var(--pc-text-2)]">
          {filesLabel(others)}
        </p>
      )}
      <p className="mt-1.5 truncate text-[12px] text-[var(--pc-text-3)]">
        {links.nameOf(link)}
      </p>
      <button
        type="button"
        aria-label={`Open the message from ${name}`}
        onClick={() => links.open(link)}
        className="absolute inset-0 rounded-lg"
      />
    </div>
  );
}

/** A picture in a message that is linked to. */
function Shot({
  message,
  file,
}: {
  message: ChatMessage;
  file: ChatMessage["attachments"][number];
}) {
  const [ref, seen] = useSeen<HTMLDivElement>();
  const { url, error } = useFile(message, file, seen);
  const { width, height } = fitBox(file.width, file.height, 280, 180);
  return (
    <div
      ref={ref}
      style={{ width, maxWidth: "100%", aspectRatio: `${width}/${height}` }}
      className={`mt-1.5 overflow-hidden rounded-md bg-[var(--pc-raised)] ${url || error ? "" : "pc-shimmer"}`}
    >
      {url && (
        <img
          src={url}
          alt={file.fileName}
          className="h-full w-full object-cover"
        />
      )}
    </div>
  );
}
