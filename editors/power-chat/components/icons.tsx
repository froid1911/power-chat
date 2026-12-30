/** A small, consistent icon set: 1.8px strokes on a 24px grid. */
import type { SVGProps } from "react";
import { APP_ICON_URL } from "../kit/app-icon.js";

type IconProps = SVGProps<SVGSVGElement> & { size?: number };

function make(paths: React.ReactNode) {
  return function Icon({ size = 20, ...props }: IconProps) {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.8}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        {...props}
      >
        {paths}
      </svg>
    );
  };
}

export const HashIcon = make(<path d="M5 9h15M4 15h15M10 3 8 21M16 3l-2 18" />);
export const PauseIcon = make(<path strokeWidth={3} d="M8 5v14M16 5v14" />);
export const SpeakerOffIcon = make(
  <path d="M11 5 6 9H3v6h3l5 4zM16 10l5 5m0-5-5 5" />,
);
export const SpeakerIcon = make(
  <>
    <path d="M11 5 6 9H3v6h3l5 4z" />
    <path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13" />
  </>,
);
export const EarIcon = make(
  <>
    <path d="M6.5 9a5.5 5.5 0 0 1 11 0c0 3.2-2.7 4.2-3.4 6.2-.7 2.1-1.4 4.8-4.1 4.8a3.4 3.4 0 0 1-3.3-2.7" />
    <path d="M9.5 9.5a2.5 2.5 0 0 1 5 0c0 1.6-1.9 1.8-1.9 3.4" />
  </>,
);
export const MegaphoneIcon = make(
  <>
    <path d="M3 11v2a1 1 0 0 0 1 1h2l5 4V6L6 10H4a1 1 0 0 0-1 1z" />
    <path d="M15 8a5 5 0 0 1 0 8M11 18v2" />
    <path d="M18 5l3-2M18 19l3 2M19 12h3" />
  </>,
);
export const UsersIcon = make(
  <>
    <circle cx="9" cy="8" r="3.5" />
    <path d="M2.5 20a6.5 6.5 0 0 1 13 0" />
    <path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14.5a6.5 6.5 0 0 1 3.5 5.5" />
  </>,
);
export const SearchIcon = make(
  <>
    <circle cx="11" cy="11" r="6.5" />
    <path d="m20 20-4.2-4.2" />
  </>,
);
export const BoltIcon = make(<path d="M13 2 4 14h7l-1 8 9-12h-7z" />);
export const PlusIcon = make(<path d="M12 5v14M5 12h14" />);
export const MinusIcon = make(<path d="M5 12h14" />);
export const CheckIcon = make(<path d="m5 12.5 4.5 4.5L19 7.5" />);
export const CopyIcon = make(
  <>
    <rect x="9" y="9" width="11" height="11" rx="2" />
    <path d="M5 15V6a2 2 0 0 1 2-2h9" />
  </>,
);
export const ChevronIcon = make(<path d="m6 9 6 6 6-6" />);
export const MicIcon = make(
  <>
    <rect x="9" y="3" width="6" height="11" rx="3" />
    <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
  </>,
);
export const MicOffIcon = make(
  <>
    <path d="M15 9.3V6a3 3 0 0 0-5.7-1.3M9 9v2a3 3 0 0 0 5 2.2" />
    <path d="M19 11a7 7 0 0 1-1.2 3.9M5 11a7 7 0 0 0 11 5.7M12 18v3M3 3l18 18" />
  </>,
);
export const HeadphonesIcon = make(
  <>
    <path d="M4 15v-3a8 8 0 0 1 16 0v3" />
    <rect x="3" y="14" width="5" height="7" rx="2" />
    <rect x="16" y="14" width="5" height="7" rx="2" />
  </>,
);
export const SettingsIcon = make(
  <>
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
  </>,
);
export const MoreIcon = make(
  <>
    <circle cx="5" cy="12" r="1.6" fill="currentColor" stroke="none" />
    <circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none" />
    <circle cx="19" cy="12" r="1.6" fill="currentColor" stroke="none" />
  </>,
);
export const MenuIcon = make(<path d="M4 6h16M4 12h16M4 18h16" />);
export const BellIcon = make(
  <path d="M6 9a6 6 0 0 1 12 0c0 6 2.5 7 2.5 8h-17c0-1 2.5-2 2.5-8M10 20.5a2.2 2.2 0 0 0 4 0" />,
);
export const BellOffIcon = make(
  <path d="M8 4.6A6 6 0 0 1 18 9c0 2.6.5 4.3 1.1 5.5M6.3 8Q6 8.5 6 9c0 6-2.5 7-2.5 8H17M10 20.5a2.2 2.2 0 0 0 4 0M3 3l18 18" />,
);
export const ReplyIcon = make(
  <path d="M9 14 4 9l5-5M4 9h10a6 6 0 0 1 6 6v4" />,
);
export const ForwardIcon = make(
  <path d="m15 14 5-5-5-5M20 9H10a6 6 0 0 0-6 6v4" />,
);
export const EditIcon = make(<path d="M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4" />);
export const TrashIcon = make(
  <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />,
);
export const SmileIcon = make(
  <>
    <circle cx="12" cy="12" r="9" />
    <path d="M8.5 14.5a4.5 4.5 0 0 0 7 0M9 9.5h.01M15 9.5h.01" />
  </>,
);
export const CloseIcon = make(<path d="M6 6l12 12M18 6 6 18" />);
export const StopIcon = make(<path d="M5.5 5.5h13v13h-13z" />);
export const SendIcon = make(<path d="M4 12 20 4l-6 16-3-7z" />);
export const ArrowDownIcon = make(<path d="M12 5v14M6 13l6 6 6-6" />);
export const VideoIcon = make(
  <>
    <rect x="3" y="6" width="12" height="12" rx="2.5" />
    <path d="m15 11 6-3.5v9L15 13" />
  </>,
);
export const VideoOffIcon = make(
  <>
    <path d="M10 6h2.5A2.5 2.5 0 0 1 15 8.5V11l6-3.5v9L18 14.7M15 15v.5a2.5 2.5 0 0 1-2.5 2.5h-7A2.5 2.5 0 0 1 3 15.5v-7a2.5 2.5 0 0 1 2-2.45M3 3l18 18" />
  </>,
);
export const FlipCameraIcon = make(
  <>
    <path d="M20 11a8 8 0 0 0-14.5-3.6M4 13a8 8 0 0 0 14.5 3.6" />
    <path d="M5 3.5v4.2h4.2M19 20.5v-4.2h-4.2" />
    <circle cx="12" cy="12" r="2.4" />
  </>,
);
export const ScreenIcon = make(
  <>
    <rect x="3" y="4" width="18" height="13" rx="2.5" />
    <path d="M8 21h8M12 14V8M9.5 10.5 12 8l2.5 2.5" />
  </>,
);
export const ScreenOffIcon = make(
  <>
    <rect x="3" y="4" width="18" height="13" rx="2.5" />
    <path d="M8 21h8M9.5 8l5 5M14.5 8l-5 5" />
  </>,
);
export const EyeIcon = make(
  <>
    <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" />
    <circle cx="12" cy="12" r="2.8" />
  </>,
);
export const CodeIcon = make(<path d="m8 7-5 5 5 5M16 7l5 5-5 5" />);
export const WrapIcon = make(
  <path d="M4 6h16M4 12h13a3.5 3.5 0 0 1 0 7h-4M4 18h4M15 16l-3 3 3 3" />,
);
export const FolderIcon = make(
  <path d="M3 7a2 2 0 0 1 2-2h4l2.5 3H19a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />,
);
export const ExpandIcon = make(
  <path d="M8 4H4v4M16 4h4v4M8 20H4v-4M16 20h4v-4" />,
);
export const HandIcon = make(
  <path d="M7 12V6.5a1.5 1.5 0 0 1 3 0V11m0-6.5a1.5 1.5 0 0 1 3 0V11m0-5.5a1.5 1.5 0 0 1 3 0V12m0-3.5a1.5 1.5 0 0 1 3 0V15a6 6 0 0 1-6 6h-1.5a6 6 0 0 1-4.7-2.3L3.6 14.800a1.6 1.6 0 0 1 2.400-2.100L7 13.7" />,
);
export const RecordIcon = make(
  <>
    <circle cx="12" cy="12" r="9" />
    <circle cx="12" cy="12" r="4" fill="currentColor" stroke="none" />
  </>,
);
const handset = (
  <path d="M9.5 8a1 1 0 0 0 .2-1.1L8 3.6A1 1 0 0 0 6.8 3L3.8 4a1 1 0 0 0-.7 1A17.5 17.5 0 0 0 19 20.9a1 1 0 0 0 1-.7l1-3a1 1 0 0 0-.6-1.2l-3.3-1.7a1 1 0 0 0-1.1.2l-1.6 1.6a12.5 12.5 0 0 1-6.5-6.5z" />
);
export const PhoneIcon = make(handset);
export const PhoneMissedIcon = make(
  <>
    {handset}
    <path d="M15 3l6 6M21 3l-6 6" />
  </>,
);
export const PhoneOffIcon = make(
  <path d="M2 13c0-3.3 4.5-6 10-6s10 2.7 10 6v2.5a1.5 1.5 0 0 1-2 1.4l-3-1a1.5 1.5 0 0 1-1-1.4V12a13 13 0 0 0-8 0v2.5a1.5 1.5 0 0 1-1 1.4l-3 1a1.5 1.5 0 0 1-2-1.4z" />,
);
export const LayersIcon = make(
  <>
    <path d="m12 3 9 5-9 5-9-5z" />
    <path d="m3 13 9 5 9-5" />
  </>,
);

export const LockIcon = make(
  <>
    <rect x="5" y="11" width="14" height="10" rx="2" />
    <path d="M8 11V7a4 4 0 0 1 8 0v4" />
  </>,
);

export const PlusCircleIcon = make(
  <>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 8v8M8 12h8" />
  </>,
);
export const FileIcon = make(
  <>
    <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
    <path d="M14 3v5h5" />
  </>,
);
/** A page with lines on it: a note. */
export const NoteIcon = make(
  <>
    <rect x="4.5" y="3.5" width="15" height="17" rx="2" />
    <path d="M8 8.5h8M8 12h8M8 15.5h5" />
  </>,
);
/** Things that belong together: a map of notes. */
export const MapIcon = make(
  <>
    <circle cx="12" cy="5.5" r="2.5" />
    <circle cx="5.5" cy="18" r="2.5" />
    <circle cx="18.5" cy="18" r="2.5" />
    <path d="M10.8 7.7 6.7 15.8M13.2 7.7l4.1 8.1M8 18h8" />
  </>,
);
/** Two that point at each other: a contradiction. */
export const OpposedIcon = make(
  <path d="M3 12h7M7 8.5l3.5 3.5L7 15.5M21 12h-7M17 8.5 13.5 12l3.5 3.5" />,
);
/** Something that needs a look. */
export const AlertIcon = make(
  <path d="M12 4 2.8 19.5h18.4zM12 10v4.2M12 16.9v.1" />,
);
export const BriefcaseIcon = make(
  <>
    <rect x="3" y="7.5" width="18" height="12.5" rx="2" />
    <path d="M8.5 7.5V6a2 2 0 0 1 2-2h3a2 2 0 0 1 2 2v1.5M3 12.5h18" />
  </>,
);
export const PersonIcon = make(
  <>
    <circle cx="12" cy="8" r="3.8" />
    <path d="M4.5 20.5a7.5 7.5 0 0 1 15 0" />
  </>,
);
export const DownloadIcon = make(
  <>
    <path d="M12 4v11M7 10l5 5 5-5" />
    <path d="M5 19h14" />
  </>,
);
export const ShareIcon = make(
  <>
    <circle cx="17.5" cy="5.5" r="2.5" />
    <circle cx="6.5" cy="12" r="2.5" />
    <circle cx="17.5" cy="18.5" r="2.5" />
    <path d="m8.7 10.7 6.6-3.9M8.7 13.3l6.6 3.9" />
  </>,
);
export const RotateIcon = make(
  <path d="M20 4v5.5h-5.5M19.7 14a8 8 0 1 1-1.5-7.3L20 9.5" />,
);
export const PlayIcon = make(<path d="M8 5v14l11-7z" />);
export const ImageIcon = make(
  <>
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <circle cx="9" cy="10" r="2" />
    <path d="m21 16-5-5-9 9" />
  </>,
);

/** One large tile, with the others at its side. */
export const LayoutIcon = make(
  <>
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <path d="M14.5 4v16M14.5 12H21" />
  </>,
);

export const ClockIcon = make(
  <>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7v5l3.5 2" />
  </>,
);

export const PinIcon = make(
  <>
    <path d="M9 3h6M10 3v6.5L6.5 13v2h11v-2L14 9.5V3" />
    <path d="M12 15v6" />
  </>,
);

export const ShieldIcon = make(
  <>
    <path d="M12 3 5 6v5c0 4.5 3 8.5 7 10 4-1.5 7-5.5 7-10V6z" />
    <path d="m9 12 2 2 4-4" />
  </>,
);

/** The Power Chat app icon, the same tile its drives show in Connect. */
export function PowerChatMark({ size = 28 }: { size?: number }) {
  return (
    <img
      src={APP_ICON_URL}
      width={size}
      height={size}
      alt=""
      style={{ borderRadius: size * 0.133 }}
    />
  );
}

/** The sidebar, open or closed. */
export const SidebarIcon = make(
  <>
    <rect x="3" y="4" width="18" height="16" rx="2.5" />
    <path d="M9 4v16" />
  </>,
);

/** One picture for the other. */
export const SwapIcon = make(
  <path d="M4 8h15M15 4l4 4-4 4M20 16H5M9 12l-4 4 4 4" />,
);
/** Two pictures of one size. */
export const HalvesIcon = make(
  <>
    <rect x="3" y="5" width="8" height="14" rx="1.5" />
    <rect x="13" y="5" width="8" height="14" rx="1.5" />
  </>,
);
/** A small picture over a large one. */
export const SmallOverIcon = make(
  <>
    <rect x="3" y="5" width="18" height="14" rx="2" />
    <rect x="13" y="12" width="5" height="4" rx="1" fill="currentColor" />
  </>,
);
/** All of an upright picture, with room at its sides. */
export const WholeIcon = make(
  <>
    <rect x="3" y="5" width="18" height="14" rx="2" />
    <rect x="9.5" y="8" width="5" height="8" rx="1" fill="currentColor" />
  </>,
);
