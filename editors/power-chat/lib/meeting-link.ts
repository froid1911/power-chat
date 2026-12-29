/**
 * A guest link of the Calendar, as somebody shares it in a message. The app
 * and the Power Chat API both find it here.
 */
const PAGE = "/api/@froid1911/powerhouse-calendar/call";
/** Behind the #: the link's id and its seal, which only a browser sees. */
const KEY = /^#([\w-]{16}\.[\w-]{24})$/;

export type MeetingLink = {
  /** The Switchboard with the meeting. */
  origin: string;
  /** Where it says which meeting that is. */
  look: string;
  /** What it wants to see for that. */
  key: string;
};

export function meetingLinkIn(link: string): MeetingLink | null {
  if (!link.includes(PAGE) || !URL.canParse(link)) return null;
  const { origin, pathname, hash } = new URL(link);
  const key = KEY.exec(hash)?.[1];
  return key && pathname.replace(/\/$/, "") === PAGE
    ? { origin, look: `${origin}${PAGE}/look`, key }
    : null;
}
