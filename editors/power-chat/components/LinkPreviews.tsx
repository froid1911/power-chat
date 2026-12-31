/**
 * What the links in a message lead to, each in a box of its own: a page, a
 * video that plays here, a post on X, or another message in the chat.
 */
import {
  type FocusEvent,
  type ReactNode,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { ChatMessage, LinkPreview } from "../lib/api.js";
import { useChat } from "../lib/chat.js";
import {
  fileUrl,
  filesLabel,
  fitBox,
  gifOf,
  holdFile,
  isImage,
} from "../lib/files.js";
import { playing, stopped } from "../lib/playback.js";
import { renderMessage, stamp } from "../lib/format.js";
import { type ChatLink, ChatLinks, readLink } from "../lib/links.js";
import { meetingLinkIn } from "../lib/meeting-link.js";
import { type Meeting, withMeeting } from "../lib/meetings.js";
import {
  type ClosedNote,
  playerUrl,
  previewName,
  showsLinks,
  X_ORIGIN,
  xPostHeight,
  xPostUrl,
} from "../lib/previews.js";
import { useNames } from "../lib/profiles.js";
import { CloseIcon, PlayIcon } from "./icons.js";
import {
  GifEmbed,
  PlayCard,
  useFile,
  useNear,
  useSeen,
} from "./MessageFiles.js";
import { Avatar, AuthorBadge } from "./ui.js";

const BOX =
  "max-w-full rounded-lg border border-[var(--pc-line)] bg-[var(--pc-side)] max-md:w-full!";
const TITLE = "font-semibold text-[#8fb8ff] hover:underline";
/** The room for a picture inside a box, in pixels. */
const INNER = 406;
/**
 * The × is its circle, 24 px, at the corner of its preview. Under a finger
 * it is 44 px, grown into the preview only: 36 px to the left of the
 * preview's edge and below its top, so that it covers nothing but its own
 * preview, which is at least that large there.
 */
const X_BUTTON =
  "absolute -right-2 -top-2 z-10 flex h-6 w-6 items-center justify-center rounded-full border border-[var(--pc-line)] bg-[var(--pc-side)] text-[var(--pc-text-2)] shadow hover:text-[var(--pc-text)] pointer-coarse:before:absolute pointer-coarse:before:left-[-21px] pointer-coarse:before:top-[7px] pointer-coarse:before:h-9 pointer-coarse:before:w-9";
const X_ROOM = "pointer-coarse:min-h-9 pointer-coarse:min-w-9";
/** Under a finger Undo is 44 px high, and the line it stands in with it. */
const UNDO =
  "font-medium text-[#8fb8ff] hover:underline pointer-coarse:flex pointer-coarse:min-h-11 pointer-coarse:items-center pointer-coarse:px-3";

function useLinkPreviews(message: ChatMessage): readonly LinkPreview[] {
  const { previews } = useChat();
  const { id, authorId, content, deleted, pending, failed } = message;
  const has = useMemo(
    () => showsLinks({ id, authorId, content, deleted, pending, failed }),
    [id, authorId, content, deleted, pending, failed],
  );
  useEffect(
    () => (has ? previews.show(id, content) : undefined),
    [has, previews, id, content],
  );
  return useSyncExternalStore(previews.subscribe, () =>
    previews.of(has ? id : ""),
  );
}

/** What the note under the previews says. */
function saidBy(note: ClosedNote, own: boolean): string {
  switch (note.state) {
    case "closed":
      return own
        ? "Preview removed for everyone."
        : "Preview closed. Others still see it.";
    case "refused":
      return note.said ?? "That didn't work.";
    case "unable":
      return "Closing previews isn't available here yet.";
    default:
      return "That didn't work.";
  }
}

export function LinkPreviews({
  message,
  is24h,
}: {
  message: ChatMessage;
  is24h: boolean;
}) {
  const { previews: all, me } = useChat();
  const previews = useLinkPreviews(message).filter(
    (preview) => !preview.message || placeOf(preview.link, preview.message),
  );
  const note = useSyncExternalStore(all.subscribe, () => all.noteOf(message));
  const nameOf = useNames();
  const closable = useSyncExternalStore(all.subscribe, all.closable);
  const own = message.authorId === me.id;
  const noteId = useId();
  const { box, said, undo, xOf, acted, acting, noteHandlers } = useNoteFocus(
    message.id,
    note,
  );
  if (previews.length === 0 && !note) return null;
  return (
    <div ref={box} className="mt-1.5" {...acting}>
      <div className="flex flex-col items-start gap-1.5">
        {previews.map((preview) => (
          <div
            key={preview.link}
            className={`relative max-w-[min(432px,100%)] max-md:w-full! ${X_ROOM}`}
          >
            <Preview preview={preview} is24h={is24h} />
            {closable && (
              <button
                type="button"
                ref={xOf(preview.link)}
                onClick={() => {
                  acted(preview.link);
                  all.close(message.id, preview.link);
                }}
                aria-label={`${own ? "Remove" : "Close"} the preview of ${previewName(preview, nameOf)}`}
                title={own ? "Remove for everyone" : "Close the preview"}
                className={X_BUTTON}
              >
                <CloseIcon size={13} />
              </button>
            )}
          </div>
        ))}
      </div>
      <div
        className={
          note
            ? // The gap leaves room for the ring around Undo when it has the focus.
              `flex items-center gap-2 text-[13px] text-[var(--pc-text-2)] ${previews.length > 0 ? "mt-1.5" : ""}`
            : undefined
        }
        {...noteHandlers}
      >
        {/* There before it says anything, so that what it says is read out. */}
        <span ref={said} id={noteId} role="status" tabIndex={-1}>
          {note ? saidBy(note, own) : ""}
        </span>
        {note?.offers && (
          <button
            type="button"
            ref={undo}
            onClick={() => {
              acted(note.link);
              all.follow(message.id);
            }}
            aria-describedby={noteId}
            className={UNDO}
          >
            {note.offers === "undo" ? "Undo" : "Try again"}
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * Keeps the note while someone points at it or has the focus in it, and
 * keeps the focus when what had it goes: from a × that was pressed on the
 * keyboard to Undo, and from Undo to the × that is back.
 */
function useNoteFocus(messageId: string, note: ClosedNote | null) {
  const { previews } = useChat();
  const box = useRef<HTMLDivElement>(null);
  const said = useRef<HTMLSpanElement>(null);
  const undo = useRef<HTMLButtonElement>(null);
  const xs = useRef(new Map<string, HTMLButtonElement>());
  /** What had the focus in here, and the link last closed or put back. */
  const had = useRef<Element | null>(null);
  const link = useRef<string | null>(null);
  /** A × clicked with the mouse: the focus is left where it falls. */
  const byMouse = useRef(false);
  const at = useRef({ over: false, within: false });
  useLayoutEffect(() => {
    const lost = had.current;
    if (!lost || lost.isConnected) return;
    had.current = null;
    const dropped =
      !document.activeElement || document.activeElement === document.body;
    if (!dropped || byMouse.current) return;
    const back = link.current ? xs.current.get(link.current) : undefined;
    (undo.current ?? back ?? (note ? said.current : null))?.focus();
  });
  useEffect(() => {
    // The note that was pointed at is gone, and the next one is another.
    if (!note) at.current = { over: false, within: false };
  }, [note]);
  useEffect(() => () => previews.hold(messageId, false), [previews, messageId]);
  const hold = (now: Partial<typeof at.current>) => {
    at.current = { ...at.current, ...now };
    previews.hold(messageId, at.current.over || at.current.within);
  };
  return {
    box,
    said,
    undo,
    xOf: (of: string) => (button: HTMLButtonElement | null) => {
      if (button) xs.current.set(of, button);
      else xs.current.delete(of);
    },
    acted: (on: string) => {
      link.current = on;
    },
    acting: {
      onFocus: (event: FocusEvent) => {
        had.current = event.target;
      },
      onBlur: (event: FocusEvent) => {
        // Taken out of the page, it didn't lose the focus to anything.
        if (event.target.isConnected) had.current = null;
      },
      onKeyDown: () => {
        byMouse.current = false;
      },
      onPointerDown: (event: { target: EventTarget }) => {
        const on = event.target instanceof Element ? event.target : null;
        byMouse.current = [...xs.current.values()].some((x) => x.contains(on));
      },
    },
    noteHandlers: {
      onPointerEnter: () => hold({ over: true }),
      onPointerLeave: () => hold({ over: false }),
      onFocus: () => hold({ within: true }),
      onBlur: () => hold({ within: false }),
    },
  };
}

/** Where a link to a message leads, if it leads into this Connect. */
function placeOf(to: string, message: ChatMessage): ChatLink | null {
  const link = readLink(to, window.location.origin);
  // Another Connect has links of the same form; they don't lead here.
  const place = link?.kind === "dm" ? message.serverId : message.channelId;
  return link?.id === place ? link : null;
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
  if (meetingLinkIn(preview.link))
    return <MeetingPage preview={preview} is24h={is24h} />;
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
  // Of a post on X there is no picture: only X's own view shows it.
  const large = picture?.large || (player && player.kind !== "X");
  return (
    <div className={`${BOX} p-3 ${large || player ? "w-[432px]" : "w-fit"}`}>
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

/** Of meetings shown before, so that the list doesn't move for them again. */
const meetings = new Map<string, { at: number; meeting: Meeting }>();
const MEETING_FRESH_MS = 60_000;

/** A guest link to the Calendar: which meeting it is, and when. */
function MeetingPage({ preview, is24h }: Shown) {
  const { link } = preview;
  const { api } = useChat();
  const [ref, seen] = useSeen<HTMLDivElement>();
  const [, setAt] = useState(0);
  const known = meetings.get(link);
  useEffect(() => {
    const at = meetings.get(link)?.at ?? 0;
    if (!seen || Date.now() - at < MEETING_FRESH_MS) return;
    let live = true;
    api
      .meetingBehind(link)
      .then((meeting) => {
        if (!meeting) return;
        meetings.set(link, { at: Date.now(), meeting });
        if (live) setAt(Date.now());
      })
      // Then the preview stays as the server made it.
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [api, link, seen]);
  return (
    <div ref={ref}>
      <Page
        preview={known ? withMeeting(preview, known.meeting, is24h) : preview}
        is24h={is24h}
      />
    </div>
  );
}

/** A page's picture. Switchboard fetched it, so the site isn't asked. */
function LinkPicture({ path, className }: { path: string; className: string }) {
  const { api } = useChat();
  const [ref, near] = useNear<HTMLSpanElement>();
  const [state, setState] = useState<{ url?: string; failed?: boolean }>({});
  useEffect(() => {
    if (!near) return;
    let live = true;
    // It stays while it shows, whatever else loads.
    const letGo = holdFile(path);
    fileUrl(path, () => api.fetchPicture(path))
      .then((url) => live && setState({ url }))
      .catch(() => live && setState({ failed: true }));
    return () => {
      live = false;
      letGo();
      // The address may be gone when this shows again: it asks anew.
      setState({});
    };
  }, [api, path, near]);
  return (
    <span
      ref={ref}
      className={`block overflow-hidden bg-[var(--pc-raised)] ${near && !state.url && !state.failed ? "pc-shimmer" : ""} ${className}`}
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
        onPlay={(e) => playing(e.currentTarget)}
        onPause={(e) => stopped(e.currentTarget)}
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
  const link = placeOf(props.link, message);
  if (!links || !link) return null;
  const name = nameOf(message.authorId, message.authorName);
  const gif = gifOf(message.content);
  const picture = message.attachments.find((file) => isImage(file.mimeType));
  const others = message.attachments.filter((file) => file !== picture);
  return (
    <div
      className={`${BOX} relative w-fit min-w-[220px] px-3 py-2.5 transition hover:border-[var(--pc-text-3)]`}
    >
      <div className="flex items-center gap-2">
        <Avatar
          userId={message.authorId}
          name={name}
          color={message.authorColor}
          size={20}
        />
        <span className="truncate text-[13.5px] font-semibold">{name}</span>
        <AuthorBadge authorId={message.authorId} messageId={message.id} />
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
          <div className="pc-message-text mt-1 line-clamp-6 max-h-[200px] text-[14px]">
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

/** A picture in a message that is linked to, or pinned. */
export function Shot({
  message,
  file,
}: {
  message: ChatMessage;
  file: ChatMessage["attachments"][number];
}) {
  const [ref, near] = useNear<HTMLDivElement>();
  const { url, error } = useFile(message, file, near);
  const { width, height } = fitBox(file.width, file.height, 280, 180);
  return (
    <div
      ref={ref}
      style={{ width, maxWidth: "100%", aspectRatio: `${width}/${height}` }}
      className={`mt-1.5 overflow-hidden rounded-md bg-[var(--pc-raised)] ${near && !url && !error ? "pc-shimmer" : ""}`}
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
