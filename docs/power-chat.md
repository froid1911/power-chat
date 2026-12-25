# Power Chat

A chat app in the style of Discord, built on Powerhouse: servers, channels (text, voice and announcement), roles and permissions, replies, reactions, edits, search, typing indicators and presence. Its history is built to grow to millions of messages without getting slower.

## Run it

1. `npm run vetra`, or let a coding agent call any `reactor-mcp` tool.
2. Open Connect at the `connectUrl` in `.ph/vetra-runtime.json` (for this project `http://localhost:2463/`).
3. Open the **Power Chat** drive and pick a display name. (Signed in, on a Switchboard that checks identity, it comes from Renown.)

Each drive is one chat server, and Connect's drive list is the server list. To start another server, create a drive in Connect and choose **Power Chat** as its app. The first person to open it gets a server named after the drive, with channels, voice rooms and roles, and becomes its admin.

## Show it in five minutes

1. **Chat.** Post in `#general`. Use `**bold**`, `` `code` ``, `:fire:` and `@name` (type `@` to pick someone). Drop a picture or a file on the chat to send it, or press GIF for a GIF. Right-click a message (long-press on a touch screen) to react, reply, copy, edit or delete it. With the keyboard, Tab to the message list, pick a message with the arrow keys and press Enter. React with any of 1,570 emoji from the picker, which keeps your recent ones first; a reply to you is highlighted and counts as a mention. Rest the mouse on a reaction to see who it is from (hold it on a touch screen).
2. **History.** Scroll up. Older pages load in a few milliseconds each, however many messages the channel holds. The amber strip under the channel header shows the channel's history as documents, and how long the last page took.
3. **Search.** Type a word in the search box. It searches every message on the server; `from:ada` narrows it to one person. Select a result to jump to it in its channel.
4. **Scale Lab.** Select the bolt in the header. It shows how many messages are stored, how many documents hold them, and the newest documents filling up. **Add 10,000 messages** writes synthetic history through the same path as real posts, so you can watch the numbers move.
5. **Live.** Open a second browser profile. Typing, new messages, reactions and who sits in which voice room show up on both at once.

## How it holds millions of messages

```
            Connect (browser)                              Switchboard (server)
 ┌──────────────────────────────────┐          ┌─────────────────────────────────────────────┐
 │ Power Chat drive app             │ GraphQL  │ power-chat-api subgraph                     │
 │  servers, channels, roles  ◄─────┼──────────┼─ Chat Server documents ("Power Chat" drive) │
 │  history pages, search     ◄─────┼──────────┼─ reads the message index tables             │
 │  post, edit, react         ──────┼──────────┼► Message Bucket documents (archive drive)   │
 │  live events (SSE)         ◄─────┼──────────┼─ in-process event bus                       │
 └──────────────────────────────────┘          │        │ operations                         │
                                               │        ▼                                    │
                                               │ Message Index processor ─► SQL tables       │
                                               │  buckets · messages · reactions + full-text │
                                               └─────────────────────────────────────────────┘
```

- **A drive is a server.** Each drive holds one Chat Server document with its categories, channels, roles and members. It changes when someone renames a channel, not when someone posts. The API creates it the first time the drive is opened, and returns the existing one after that, even when two people open a new drive at once.
- **Messages live in Message Bucket documents of at most 500 messages.** When a bucket is full the server seals it and opens the next one. A post therefore never loads, stores or snapshots more than one small document. One busy channel never becomes one huge document with one queue.
- **Buckets stay on the server.** They live in the Power Chat Archive drive, which browsers read through the API instead of syncing. A browser downloads one page of history, never the whole channel.
- **Reads come from an index.** The Message Index processor turns each bucket operation into rows: one per message and one per reaction, with a full-text index. A history page is one keyset query on `(channel, time, id)`, so page 1 and page 10,000 cost the same.
- **A lost connection heals itself.** History that didn't load is tried again until Switchboard answers. When the live stream comes back after a break, the open channel catches up with what was sent, edited or deleted meanwhile.
- **An unsent message is kept.** It stays in the browser, for its writer only, until Switchboard has it: through a lost connection, another channel or a reload. A message the server refuses says why, with "Try again" and "Discard". Unsent messages are dropped after a week.
- **Typing and presence are never stored.** They go through an event bus and expire on their own, so they don't fill history.
- **Permissions are enforced on the server.** Every post, edit, delete, reaction and channel change is checked against the member's roles in the Chat Server document. The UI only hides what someone can't do.

## Measured on a laptop (Vetra, PGlite storage)

| What                             | With about 150,000 messages |
| -------------------------------- | --------------------------- |
| A page of 60 messages            | 3–11 ms on the server       |
| Jump to a message from search    | about 5 ms                  |
| Full-text search over the server | 6–40 ms                     |
| Stats for the Scale Lab          | 3–14 ms                     |
| Post a message, idle server      | about 30 ms                 |
| Synthetic history written        | about 140 messages a second |

Read times stay flat as history grows; write throughput here is bounded by PGlite, the single-threaded database Vetra uses for development.

## On a Switchboard with document permissions

Power Chat's API writes as Switchboard itself, with its own key, never as the caller: chat server documents, message buckets, the archive drive and drive icons. The caller's access is checked by the API, against the chat's drive. The app sends the signed-in Renown user's token with every request; signed out, requests are anonymous.

| Who                                                                                                 | Needs                                                                      |
| --------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Anyone who joins, reads or posts in a chat                                                          | Read on the chat drive                                                     |
| The first person to open a new chat drive, which sets up its server, its icon and the archive drive | Write on the chat drive                                                    |
| People who manage channels, roles or other people's messages                                        | A Power Chat role in that chat (Admin, Moderator), not a Switchboard grant |
| The archive drive, `power-chat-archive`                                                             | Nobody: only Switchboard writes to it, and nobody opens it                 |

So an admin grants read on a chat drive to the people who should chat there, and write to whoever sets it up; the person who sets it up becomes the chat's Admin. Switchboard admins (`ADMINS`) pass every check.

The drive gets the Power Chat icon twice over: the API sets it when the chat is set up, and the app sets it from the browser, signed by the person who opens the drive, when they may change it. Neither replaces an icon someone chose. A failed icon write is logged by Switchboard as `[power-chat] couldn't set the icon of drive …`.

Not tested: a Switchboard with the reactor's `authEnforcement` flag on, which also checks the signer of every write. There, Switchboard's own key must be allowed to write to chat drives and to the archive.

## Private channels

A channel can be public or private, and a private channel is shared like a drive. Its access list gives each person one level, and anyone whose role lets them manage channels (Admin, or a role with Manage channels) can always see it:

| Level   | In the app | What it allows                                                                                     |
| ------- | ---------- | -------------------------------------------------------------------------------------------------- |
| `READ`  | Can read   | See the channel, its history, search hits and live events; react                                   |
| `WRITE` | Can post   | All of the above, and post and type                                                                |
| `ADMIN` | Can manage | All of the above, delete others' messages, rename or delete it, change who's on it, make it public |

Anyone else doesn't see it: the channel list leaves it out, and the API refuses its history, jump-to-message, reactions and edits, leaves it out of search and the Scale Lab, and drops its live events and typing. Public channels work as before: every member reads them, and posting follows Send messages (Manage messages in announcement channels).

Create a private channel with the Private switch in Create a channel; the creator gets Can manage, and the people ticked get Can post. Change it later with the shield button in the channel header, which opens Who can see #channel.

**Synced only to the people on it.** On a Switchboard with document permissions, the API mirrors each private channel's access list onto its bucket documents: every bucket is protected, and each person on the list who signs in with Renown gets `READ` on it. So the reactor itself (sync, Connect, the document API) serves those messages to them alone. Nobody gets write: every message still goes through the API. When people are added or removed, roles change or the channel turns public, the grants follow; a public channel's buckets carry no grants and fall back to the archive drive's protection, which also keeps every bucket from anyone who isn't on a list. A failed grant is logged as `[power-chat] couldn't set the permissions of bucket …`.

What stays visible: the channel's name, topic and access list live in the chat server document, which everyone with read on the chat drive can open. Only messages are private. Replies stay in their channel, so a quote never carries a private message's text into another channel or into someone else's search results.

**Private only as far as identity goes.** Signed in with Renown, the API takes the caller from their token. On a Switchboard that checks identity, a request without a token can act only as a guest and can't claim an address, so nobody reads a signed-in member's private channels. Guests (no Renown sign-in) can be on a list and read through the API, but a guest id is visible to every member in the chat server document and can't hold a grant, so a guest's place on a list is not protected: add only signed-in people to channels that must stay private. On an open Switchboard, which checks nothing (local Vetra), the API trusts whatever id the app sends.

## Files and GIFs

**Files.** Attach up to 10 files to a message with the + button, by pasting, or by dropping them on the chat. Each file uploads to Switchboard's attachment storage as soon as it is added, with progress in the tray; the message goes out once they are up. Pictures show in the chat at their own size and open full size on a click; video and audio play in place; other files show as a card with a download button.

How it works: the app hashes and uploads the bytes with Connect's attachment client, then posts the message with each file's `attachment://` reference. Switchboard writes them into the bucket's `POST_MESSAGE` operation as `AttachmentRef` fields. Nobody downloads a file from the bucket directly: the Power Chat API serves it at `/api/@froid1911/power-chat/files/<message>/<file>`, after checking that the caller can read the chat's drive and see the message's channel, so a private channel's files stay with its members. Deleting a message stops serving its files.

**Safety.**

- Only plain pictures (PNG, JPEG, GIF, WebP, AVIF, BMP), video and audio are shown in the page. Everything else, HTML and SVG included, is served as an opaque download (`application/octet-stream`, `nosniff`, a sandboxing content security policy), so an uploaded file never runs as a page on Switchboard.
- Files that can run code (programs, installers, scripts, shortcuts, disk images, Office files with macros) ask "Download anyway?" first, and say when the server doesn't scan for viruses.
- Files are never public links: every download goes through the checks above.
- With `CLAMAV_HOST` set, every file is scanned by ClamAV the first time anyone downloads it, once per content. An infected file is never served and shows as blocked. If ClamAV can't be reached, files are held back rather than served unchecked.

**GIFs.** With `GIPHY_API_KEY` set on Switchboard, the composer gets a GIF button: trending GIFs, and search after a pause in typing. A picked GIF is sent as its Giphy link and shows as the GIF. Searches go through the Power Chat API, which keeps the key. A Giphy beta key allows 100 calls an hour for the whole Switchboard, so answers are kept for an hour, and the API spends at most `GIPHY_MAX_CALLS_PER_HOUR` calls; past that it serves earlier answers or says when to try again. Readers' browsers load the GIFs from Giphy's servers, which see their IP address; only Giphy's media hosts are embedded.

| Setting on Switchboard                            | Default                 | What it does                                                                                         |
| ------------------------------------------------- | ----------------------- | ---------------------------------------------------------------------------------------------------- |
| `POWER_CHAT_MAX_FILE_MB`                          | `8`                     | The largest file a message may carry.                                                                |
| `POWER_CHAT_BLOCKED_FILE_TYPES`                   | none                    | Extensions nobody may send, such as `exe,msi,bat,scr`.                                               |
| `POWER_CHAT_LINK_PREVIEWS`                        | `on`                    | `off` stops this Switchboard from looking up the pages that messages link to.                        |
| `CLAMAV_HOST`, `CLAMAV_PORT`, `CLAMAV_TIMEOUT_MS` | off, `3310`, `30000`    | Scan files with a clamd server before anyone downloads them.                                         |
| `RENOWN_URL`                                      | `https://www.renown.id` | Where sign-ins are checked, and names come from.                                                     |
| `GIPHY_API_KEY`                                   | off                     | Turns on GIF search. Keep it out of git: in Vetra, put it in the project's `.env`, which is ignored. |
| `GIPHY_MAX_CALLS_PER_HOUR`                        | `100`                   | Giphy calls this Switchboard may make an hour. Raise it with a production key.                       |
| `GIPHY_RATING`                                    | `r`                     | The highest Giphy content rating shown.                                                              |
| `LIVEKIT_URL`                                     | off                     | The LiveKit server for voice, such as `wss://voice.example.com`.                                     |
| `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`           | off                     | That server's API key and its secret. Keep the secret out of git.                                    |

The package manifest declares these settings under `config`, so a host that reads it can ask for them. Files need Switchboard's `attachments` plugin, which `ph init` and Vetra include. On a deployed Switchboard with filesystem storage, set `PH_ATTACHMENT_URL_SIGNING_SECRET` (32 characters or more), or use S3 storage; see the Powerhouse docs on storing attachments. Switchboard reads `.env` only when it starts, so restart it after changing these settings.

## Links and their previews

A message shows what its links lead to, each in a box: the page's site, title, a few words and its picture. Four links in a message get one. A link in code gets none, nor does one written as `<https://…>`, which is how to send a link without a box.

**Videos play in the chat.** A YouTube, Vimeo or Loom link shows the video's picture, and plays there on a click. So does a link to a video file. A post on X with a photo or a video shows as X's own view of it, with X's player, since X gives those to nobody else; until that is there, or where it is blocked, the box holds the post's text.

**A link to a message** (**Copy link** in its menu) shows that message: who wrote it, its text and first picture, and where it is. Only to those who may read it: for others the server leaves it out, and only the link remains. An edit shows in the box at once, and a deleted message leaves it. A click opens the message in its channel.

**Who learns what.** Switchboard fetches pages and pictures, once for everyone, and hands them out itself, so a site doesn't learn who reads the message. Two things come from elsewhere: X's view of a post, as soon as it is on the screen, and a player or a video file, on a click. Those sites then see the reader's IP address, like with any video in a page.

**What it fetches.** Anyone who can write can make Switchboard ask for an address, so it takes only public ones: names are looked up first, with the name servers themselves, each redirect is checked anew, and addresses inside a network, other ports and logins are refused (`subgraphs/power-chat-api/public-fetch.ts`). It reads at most 1.5 MB of a page and 8 MB of a picture, whose type it tells from the bytes; SVG isn't shown. A page is looked up again after 7 days, one whose picture didn't come after an hour, and a site that fails after 5 minutes. That makes at most 1,000 pages an hour, of which 200 from one person's links. The answers are kept in their own table (`power-chat-previews`) until nobody has looked at them for a month; it may be lost at any time.

`POWER_CHAT_LINK_PREVIEWS=off` turns the looking up off. Links to messages still show the message then.

## Names are unique in a server

Two members of a server can't have the same name. Names are compared the way @mentions read them: without case, spaces or punctuation, with full-width forms and look-alike Cyrillic and Greek letters read as the Latin ones, so "Frank", "frank", "F r a n k" and "Frаnk" (with a Cyrillic а) are one name. "everyone" and "here" are reserved for @mentions. The first member to take a name keeps it; someone choosing it in the chat sees "That name is taken in this server by Frank (0x9273…f1c5)" as they type, and can't save it. Each member in the list shows their wallet address, or "guest", so people can check who is who.

The Chat Server model enforces this from version 2, so a member can't take another's name by writing to the document directly either. The API moves a server to version 2 the next time someone joins it or changes it; the upgrade keeps everything, including names two members already shared, until one of them changes theirs. Messages always show the author's name from the server, never one the app sends.

## Names and pictures from Renown

On a Switchboard that checks identity, someone signed in with Renown is called what they are called there: their display name, else their handle, else their username, which is their ENS name if they have one. Their profile dialog shows name and picture with a link to edit them at the Renown that Connect uses. Guests, and an open Switchboard, know nothing of Renown and stay as they were.

**Choosing among them.** Whoever has several of these names picks in the profile dialog which one people see, such as `ada.eth` instead of `ada`. The choice counts at once, in every chat of the Switchboard and on all their devices, and @mentions of the other name still find them. The server takes no name that Renown doesn't have for them. If Renown loses the chosen one, the first of the others takes its place until it is back.

**No real name there.** Empty, only an address such as `0x2BbE...3aC6`, or a name reserved for @mentions: then they choose a name and color in the chat, until Renown has one. The dialog tells them.

**Two with the same name.** Renown's names aren't unique, a server's are. Whoever has a name in the server keeps it, guest or not. Anyone who comes later with the same name, or a look-alike, gets a piece of their address after it: "Frank (3aC6)", or a longer piece if that is taken too. A Renown name that already ends in such a piece loses it, so nobody can wear another's. A name someone had before stays theirs while they are a member: nobody else from Renown gets it without the piece.

**After a new name.** It shows on older messages too. An @mention of an earlier name, in an old message or a draft, still reaches whoever had it, unless someone else has that name now. And `@Frank` means the one called exactly that, not also "Frank (3aC6)" or "Frank Smith".

**How fresh.** The server asks Renown itself (`RENOWN_URL`, by default `https://www.renown.id`, the same setting Switchboard checks sign-ins with) and trusts nothing the browser says about a signed-in person. Members of a chat that is open are looked up every 90 seconds or so, one's own profile on a reload or on coming back to the tab. While Renown is slow or down, the last known name stays; someone new waits at most 2.5 seconds and goes in with their short address, which the real name replaces later. Roles and access go by the address, never the name.

**Pictures don't go through the server.** The browser gets them from Renown itself, as Connect does with one's own. It asks the Renown that Connect uses (`connect.renown.url`) about everyone on the page at once, at most 100 people per question, and shows the picture they uploaded there, as Renown's own pages do. Without one, or while it can't be loaded, it shows the one at the https address in their profile, which is the one Connect shows. It asks again after 5 minutes, and about one's own on coming back to the tab. A new picture replaces the old one once it has loaded. Without a picture, or with a broken one, initials on a color show.

An uploaded picture comes from Renown. An address someone typed may lead anywhere, so whoever runs that place can see that somebody loads the picture and from which IP address, but not from which page.

**The card of a person.** A click on someone's picture or name, in a message, the member list, under a voice room or among those who reacted, opens a card with what is known of them: their names and bio at Renown, their roles, their wallet address to copy, when they joined the chat and Renown, their links there, and buttons to write to them or call them. The page at Renown is one click away. What an empty profile lacks is left out.

## Several devices, and signing out

A member's name and color belong to the server, so they are the same on all their devices, and a new device asks for neither. Only the profile dialog, or a change at Renown, writes them. Each open window reports for itself: someone is online while any of them is, and stays in a voice room that only one of them is in.

Without a session the server shows no messages and takes none. The app then says "You're signed out", or "Your login has expired" when Switchboard rejects the login, and offers to sign in. When Switchboard only couldn't check a login that is fine, such as while it restarts, the app asks again by itself, and at once when you come back to the tab.

**Connect's own card.** Up to 6.3.9, Connect stops syncing a drive for good after one refused request and shows "You don't have access to this drive" instead of the app, also to people who are signed in: a phone that was asleep sends a request late, and the pass on it was good for 10 seconds. Only a reload helps. So Power Chat asks Switchboard for the drive with a fresh pass, and reloads the page if that is accepted, at most three times an hour and never during a call (`editors/power-chat/lib/unlock.ts`). Someone who truly may not read the drive keeps the card.

## On a phone

Below 768px the chat fills the screen, and its header and composer always show. ☰ in the header slides the channel list in from the left; the members button slides the member list in from the right, as do search and the Scale Lab. Swiping to the right goes back to the channels from anywhere in the chat, or closes the panel on the right. Swiping to the left closes the channels; on the header or beside the messages it opens the members.

A message follows a finger to the left, as in Discord, and the gap shows what letting go does: reply, or, pulled further, edit when it is your own. A code block that scrolls sideways scrolls first, and dialogs and players keep their own touches.

Tapping outside a panel, picking a channel or pressing Escape closes it too. The composer uses 16px text, so phones don't zoom into it, and keeps clear of the screen's bottom edge; long-press a message for its menu. An open chat takes the whole screen: Connect's bar of apps, which it shows under the page on a phone, comes with the channel list instead, by swiping to the right or with ☰.

Behind the clock and the battery, a phone shows the page's color, which Connect 6.3.9 sets by its own theme: in light mode a white strip above a dark chat. While the chat is open it gives the page its own color, and Connect's back afterwards (`editors/power-chat/lib/page-color.ts`).

## Unread messages and the drive badge

Each person's place is kept on Switchboard: for every channel, the time of the newest message they have read. Opening a channel marks it read, and so does a message arriving in the open channel while you use the window: it has the focus, and saw the mouse, keys or a finger in the last two minutes. A window that merely shows may stand on a desk where nobody is, so there it stays unread until you are back. On a phone or tablet the page on the screen is the one in use, focus or not: Safari gives a page the focus only once it was tapped. From those places the API counts, per channel the person may read, the messages by others since then, and how many of them @mention the person, @everyone, or reply to them. Private channels they aren't on are left out.

- **In the app,** unread channels show bold with a dot, and channels with mentions a red count. The counts survive a reload and follow you to another device.
- **In Connect** (6.3.3 and later), the drive gets a badge on its home page tile and its sidebar icon, as Discord marks a server: a red number for mentions, or, with none, a dot on the tile and a bar at the sidebar's edge for unread messages. It shows on the home page too, while the chat isn't open.
- A channel you never opened counts from when you were first seen in the server, so old history never shows as unread.

The app and the badge share one request per server, asked again every 30 seconds and when the window gets focus; live events count new messages in between. What you read on one device is read on the others within a second: they are told live. Read places live in their own tables (`power-chat-reads`), apart from the message index, so rebuilding the index loses nobody's place.

## Push notifications

The bell in a channel's header, and on a phone also next to your name under the channel list, turns on notifications for this device. They arrive when you aren't using Power Chat: in another tab, with Connect closed, and on a phone. Clicking one opens its channel. They need Connect 6.3.4 or later, built with offline support (the default); in Vetra's development Connect they aren't available.

- **What you hear about** is set per server: all messages, only mentions (@you, @everyone and replies to you; the default), or nothing.
- **Mute** a server or a channel for 1 hour, 8 hours, or until you turn it back on. It applies on all your devices. A muted channel shows no unread mark, in the app and on the drive's badge, but still counts mentions.
- **Signed-in people only.** Subscriptions belong to the wallet in the request's Renown token. Guests get none, and signing out ends them on that device.
- **On iPhone and iPad** they need iOS 16.4 or later and Connect on the Home Screen. This hasn't been tested on a real device yet.
- **On Android,** the phone may show the browser's logo as the small icon; the drive's icon is the larger picture.

**With several devices,** you aren't told twice of what you have seen:

- While you use Power Chat on one, none of them gets notifications, and the others play no sound for the chat you use or for direct messages.
- While it is open somewhere, but not in use, it plays its sound there first. The other devices are notified 25 seconds later, if the message is still unread.
- Read on one, a message's notification goes away on the others. That takes Connect being open there, if only in the background: its push worker can show a notification but not take one down, so on a phone with Connect closed it goes when you next open Connect.

After a message is posted, the API waits 5 seconds. It then leaves out whoever is using Power Chat, has read the message, or may no longer read the channel, and sends the rest. On each device a channel has one notification, which updates in place with the number of new messages: mentions always make a sound, other messages at most every 30 seconds. The text travels encrypted through the browser maker's push service (Google, Mozilla, Apple or Microsoft); "Hide who wrote and what" leaves it out altogether.

There is nothing to configure. The API makes its signing keys on first use and keeps them with the subscriptions in its own tables (`power-chat-push`). If those tables are lost, each browser subscribes again the next time its chat opens.

## After an update or a restart

Switchboard stores a message at once, but reads its whole log again for the message index after a package update, and after a restart in the middle of that. Until the index is through, new messages aren't in anybody's history: they show as they are sent, and are gone when the page reloads, until the index has them. Nothing is lost.

The app says so meanwhile: **"The server is catching up. Newer messages will appear shortly; nothing is lost."** above the composer of a channel or conversation that lacks something, and a shorter line under **Direct Messages**. It asks again every 10 seconds, shows what has come in, and drops the line by itself.

A subgraph isn't told how far a processor is, so the API looks for itself (`subgraphs/power-chat-api/catching-up.ts`): 5 seconds after storing a message or conversation it checks whether the index has it, and keeps the ids of those it lacks in its own table (`power-chat-catching-up`). That table is empty except during a replay. A channel's line shows only to those who may read it, the other only to those in the conversation. Nothing counts as late for more than 6 hours, and when the API can't tell, it says nothing. It doesn't know of messages a version before 1.11.3 stored, nor of one stored in the 5 seconds before a restart.

## Direct messages and groups

**Direct Messages** above the channels holds a person's conversations, the same in every chat drive of one Switchboard. Click a member and choose **Message**, or use **+** to pick several people for a group of up to 10. A conversation does what a channel does: files, GIFs, replies, reactions, edits and search.

**Who can read it.** The people in it, and nobody else: no admin of the chat, and nobody who manages the drive. Each conversation is a `powerchat/conversation` document in the Switchboard-only archive drive; its participants, and only they, get `READ` on it and on its message buckets. Nobody owns it, and only the API changes it. It isn't end-to-end encrypted: whoever runs the Switchboard, its `ADMINS` or its database, can read it.

**Who can write to whom.** Members of a chat server one is in too. Both must be signed in with Renown where the Switchboard checks identity. Whoever is blocked can't start a conversation with, write to or call the one who blocked them; in a shared group both still see each other. At most 30 new conversations an hour.

**Direct and group.** Two people have exactly one direct conversation. It shows up for the other one with the first message. Adding someone to it starts a new, empty group; whoever is added to a group can read all of it. Anyone in a group can add people and rename it, its creator can remove people, and anyone can leave. A closed conversation comes back with its next message.

**Notifications** go to every device that gets them for any chat on this Switchboard, for each message, unless the conversation is muted. Unread ones count on the badge of the chat drive last used on a device, not on all of them.

**How it works.** To the rest of the API a conversation is a small chat server without anyone to manage it (`subgraphs/power-chat-api/conversations.ts`), and its id is the `serverId` and `channelId` of its messages. A call takes chat servers only, unless it says `"ANY"` where it checks access; a test lists the ones that do. The app follows all conversations through one stream, `powerChatMyEvents`.

**Only the archive counts.** Anyone signed in may create a document of any type on a Switchboard and write into it what they like. So a message bucket or a conversation counts only if it is in the archive drive, where nobody but the API writes. The message index looks that up; others stay hidden (`untrusted:` before their ids). Until 1.10.0 it didn't, and a planted bucket could show forged messages in a channel and receive its next ones.

## Calls

The phone and the camera in a conversation's header, or on a person's card, call whoever is in it. It needs what voice rooms need: a LiveKit server.

- **It rings** for up to 45 seconds, wherever the other one has Connect open with a chat drive in it, also on Connect's home page, and as a notification on every device that gets them. **Accept**, **With video** and **Decline** are on the card that comes up. Answered on one device, it stops on the others.
- **In the call** there is what a voice room has: camera, screen, reactions, and on a phone the switch between its cameras. The messages stay beside it. The call goes on while you read something else, with a bar to come back.
- **When it is over.** Between two people, once one of them hangs up or closes the window. In a group the others go on, and whoever is in the group can join while it runs. A call that moves to another device ends on the first.
- **It leaves a line** in the conversation: how long it took, or that it was missed or declined, with a button to call back.
- **Not everyone rings.** Whoever muted the conversation isn't rung, but sees that a call is on. A blocked person's call isn't put through. The caller isn't told of a mute. One person can start 12 calls in 10 minutes.
- **On iPhones and Macs** a call rings once and then says that it was missed. Apple's push service shows each reminder as one more notification, so the ones other devices get while it rings are left out.

Calls are kept in memory, like presence (`subgraphs/power-chat-api/calls.ts`). After a restart, a running call goes on and is taken up again; its line then says only "Call".

## Server settings

A click on the server's name opens them. **General** holds name, description and icon. **People** holds everyone in the chat and everyone who may open its drive. **Channels** creates, renames, moves and deletes channels and categories, and opens who may use a private one. **Roles** says what each role may do. **Security**, for who may manage the server, holds bans and guests.

**Two kinds of access.** The drive decides who gets in, by Switchboard's own authorization tables; the role decides what they may do in the chat. The People page shows both in one list, joined by wallet address. A row shows the access to the drive (can read, edit or manage), who gave it and when; **More** has the roles, removing from the chat and banning. Changes to the drive's access go to Switchboard's own `auth` API with the caller's sign-in, so only people who manage the drive can see or change them, and they count for every app on the drive. Anyone else sees the chat's members and roles, without the access.

Reading the drive is enough to chat, because the API writes every message. A member who isn't on a protected drive's list can't open the chat; the page names them, with a button to let them read. It can't know a Switchboard's own admins (`ADMINS`), who get in without being on the list.

**Locks.** The page doesn't change the owner's row, one's own, or the last one who can manage the drive, so nobody shuts everyone out by a slip. They are a help in the page, not a rule of the server: Switchboard's `auth` API takes such a change from anyone who manages the drive.

**The API checks every change.** Nobody hands out a permission they don't hold, or acts on a member who has more than they do. Somebody always stays an administrator. Several changes sent together all count or none does. On a Switchboard that checks identity, guests can't manage a server that has a signed-in administrator, since anyone could claim their id.

**Removed or banned.** A removed member can join again as long as they can open the drive. A banned one can't use the chat's API at all: not read, write, join, download files or stay in a voice room, and their open window says so at once. Bans are kept in the API's own tables (`power-chat-moderation`), not in the Chat Server document, which everyone in the drive can read. Two limits: a banned person who may still open the drive can read its documents through Switchboard itself, so take away their drive access as well; and on a drive open to anyone they can return as a guest, unless guests are kept out.

**Guests** can be kept out on a Switchboard that checks identity. An open one can't tell guests apart, so the switch is off there.

## Voice rooms

Voice channels carry sound once Switchboard knows a [LiveKit](https://docs.livekit.io) server: set `LIVEKIT_URL`, `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET`, and restart it. One's own server or LiveKit Cloud both work. Without the three, the app hides voice channels, the mic and the headphones; the channels stay in the server and show up once voice is there. On Vetra, the environment's **LiveKit** add-on sets all three.

**Trying it locally.** `livekit-server --dev` listens on `ws://localhost:7880` with the key `devkey` and the secret `secret`. Browsers give a page the microphone only on `https://` or `localhost`.

**Who gets in.** The API checks each person and signs a pass for one room, good for five minutes. It takes being able to see the channel and the `CONNECT_VOICE` permission. In a private channel, READ access is for listening, WRITE and above for talking. On a Switchboard that checks identity only people signed in with Renown can join, because a guest's id is visible to others. A room holds 50 people.

**Losing access.** Every 30 seconds, and after each change to roles or channels, the API checks everyone in the rooms, drive access included. If someone may no longer be there, the channel gets a new LiveKit room, the others move over by themselves, and the old room closes. LiveKit can't cancel a pass, so removing the person alone wouldn't keep them out. Removing a member who can still open the drive isn't a ban: the app makes them a member again.

**Camera and screen.** Whoever may talk may also turn on their camera or share a screen, a window or a tab, a tab with its sound. Someone else's screen comes to the front by itself; a click on any picture enlarges it or shows all again. Both are off in every new call. After a short break in the connection the camera comes back, a shared screen doesn't. Pictures are sent only as large as somebody shows them, and to nobody who doesn't have the room open. On a phone, the button beside the camera's switches between the front camera and the one on the back. Phones can't share their screen from a browser.

**Reactions and raised hands.** The smiley shows an emoji to everyone in the room for a moment; nothing is stored. A raised hand shows on the tile and in the channel list, numbered in the order people raised it, with a soft sound for the others. Both work for listeners too. The hand goes down with a click, or when the call ends.

**In the call.** The mic starts off, and the browser asks for it at the first unmute. A call belongs to the page: it goes on in other drives, with a small bar to mute, leave or go back. One person has one call, so joining on another device ends it on the first. If the connection drops, the app tries for about a minute to get back. The sound runs between the browsers and LiveKit, encrypted on the way; the LiveKit server itself could hear it. Switchboard never does.

LiveKit needs its UDP or TCP media port open to the internet, not only the web address; see [ports and firewall](https://docs.livekit.io/transport/self-hosting/ports-firewall/). In a local test with 20 people, 5 of them talking, it used about 140 MB of memory and a tenth of a core.

### Echo and background noise

The gear in a voice room opens **Voice settings**, which hold for this device.

**On phones and tablets: Echo guard**, on by default. A phone's loudspeaker plays the others into its microphone, and some phones' own echo cancellation removes too little of it. While the others sound, the guard turns the microphone down by 24 dB, and for 0.35 s after them. It lets a voice through that is 9 dB louder than the loudest echo to expect. That starts out as an echo 6 dB below what is played and is learned during the call, so with headphones a quiet voice is soon enough. In a test call with an echo 2 to 6 dB below the others' voices, 22 to 23 dB less of it came back. Talking over each other gets harder: a voice no louder than the others is partly held back. The browser is also asked to cancel everything the device plays (`echoCancellation: "all"`), where it knows that. Headphones remain the sure way.

**On computers: Suppress background noise**, on by default: [RNNoise](https://github.com/xiph/rnnoise), on top of the browser's own. In a test with recorded speech and synthetic typing, typing got 17 dB quieter between words and 6 dB during them; the level of the speech changed by less than 0.1 dB, also for quiet speech. It adds 20 ms of delay and takes under 1% of a processor core. It takes out music too, so turn it off to play an instrument.

Both run in this browser; no sound goes anywhere else for it, and RNNoise is part of the package. Where they can't run, the plain microphone is sent. The last line in the dialog shows what the microphone goes through at the moment.

## Recording a call

Whoever manages a voice channel can record the call they are in. Everyone in the room sees a red sign and is asked. **Only who agrees is recorded**, muted people send nothing, and whoever takes it back, during the call or any time later, has their sound and words deleted. A recording ends with the button, when the room has been empty for a minute and a half, or after four hours. A few minutes later **Recordings**, at the top of the room, has the text with names and times; a click on a line plays it. Whoever can see the room can open it. Its starter and whoever manages the channel can delete it, sound and text.

**What it needs.** Sign-in, since on a Switchboard that believes any id someone could agree for another person; voice (see above), a LiveKit [recorder](https://docs.livekit.io/transport/self-hosting/egress/) with the Redis both share, an S3-compatible storage, and a key for OpenRouter. Without one of them the Record button stays hidden.

| Setting on Switchboard                                                                 | Default                     | What it does                                                                                         |
| -------------------------------------------------------------------------------------- | --------------------------- | ---------------------------------------------------------------------------------------------------- |
| `RECORDING_S3_ENDPOINT`, `_REGION`, `_BUCKET`, `_PREFIX`, `_ACCESS_KEY`, `_SECRET_KEY` | off                         | Where the recorder puts the files. The bucket must not be public.                                    |
| `RECORDING_KEEP_DAYS`                                                                  | `30`                        | Days until the sound is deleted. The text stays.                                                     |
| `OPENROUTER_API_KEY`                                                                   | off                         | This environment's OpenRouter key. A Vetra Studio environment has one already, with a monthly limit. |
| `TRANSCRIPTION_API_KEY`                                                                | off                         | A key for transcription alone, used instead.                                                         |
| `TRANSCRIPTION_MODEL`, `TRANSCRIPTION_LANGUAGE`                                        | `cohere/transcribe-2`, `en` | The model and the language.                                                                          |
| `TRANSCRIPTION_URL`                                                                    | OpenRouter                  | Another service with the same interface; it needs `TRANSCRIPTION_API_KEY`.                           |

**The recorder's settings.** By default it reserves a whole CPU per person and refuses the rest. Set `cpu_cost: { track_cpu_cost: 0.03 }`: in a test, 20 people at once took 0.8 of a core and 470 MB.

**How it works.** LiveKit writes one Opus file per microphone, so nobody has to guess who spoke. Switchboard cuts each file at its pauses, leaves out silence, and sends the pieces to be transcribed, only to providers that don't store them. If that fails or the budget is used up, it says so and tries again by itself; after a day it gives up what is missing, which can be tried again while the sound is kept. The text is kept in tables of its own, not in a document, whose history would keep deleted words. A `powerchat/meeting` document in the protected archive drive only says that there was a meeting and whether its text is ready, so a workflow can start from it. A restart in the middle loses nothing. Recordings of a deleted channel or server are deleted too.

**Before you use it.** Recording people without their consent is a crime in some countries, Germany among them, and at work more rules apply. Have the wording of the question and the 30 days checked.

## Meetings in a knowledge vault

The text of a recorded meeting can also go to a [Knowledge Vault](https://www.npmjs.com/package/@powerhousedao/knowledge-note) drive on the same Switchboard: one source of type `TRANSCRIPT` with a summary, the people who agreed, and who said what in order, plus a task for the vault's pipeline if it has one.

**To turn it on**, open **Server settings → Meetings**, pick the vault and flip the switch. It is off by default, and only someone who may manage both the chat server and the vault drive can turn it on. Connect needs the **Workflows** drive, and Switchboard has to run workflows. The switch makes and publishes a workflow, **Meetings to the knowledge vault**, in that drive. It works with the rights of the person who turned it on: once they may no longer manage the server or the vault, nothing is sent until someone else takes it over there. The page says whether the workflow is running.

| Meeting                                                  | What happens                                                                          |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Complete, from a room open to all                        | Goes there by itself, usually within a minute or two of its text being ready.         |
| From a private room, or with a part missing              | Waits until its starter or whoever manages the channel presses **Send to the vault**. |
| Recorded before the vault was chosen, or told of another | Never goes there: its people didn't agree to that.                                    |

Under **Recordings**, each meeting says whether it is in the vault, with a link, or why not.

**What people are told.** The question before a recording names the vault, says that everyone who can open it can read the text, and that it stays there. Someone who declines isn't in the text or the list of people. Others may still mention their name. People carry the name Renown gives them when the text is sent, else the one they had when they agreed; never their full address.

**Words deleted later.** Until the meeting is in the vault, words someone takes back don't go there, and the summary is written anew without them. A copy that is already there stays, also when the whole meeting is deleted: Power Chat doesn't change it, since the document's history would keep the words anyway. The app says so before it deletes. Someone who can change the vault has to remove the source, and any notes made from it. In the seconds while the workflow is carrying a meeting over, words taken back can still arrive.

| Setting on Switchboard    | Default                      | What it does                                                                 |
| ------------------------- | ---------------------------- | ---------------------------------------------------------------------------- |
| `OPENROUTER_API_KEY`      | off                          | Pays for the summary too. Without a key, meetings go there without one.      |
| `MEETING_SUMMARY_API_KEY` | off                          | A key for summaries alone, used instead.                                     |
| `MEETING_SUMMARY_MODEL`   | `anthropic/claude-haiku-5.5` | The text model.                                                              |
| `MEETING_SUMMARY_URL`     | OpenRouter                   | Another service with the same interface; it needs `MEETING_SUMMARY_API_KEY`. |

At OpenRouter only providers that store nothing may take the text (`zdr`, `data_collection: "deny"`). If the summary fails three times, the transcript goes without it.

**How it works.** The API decides what may go and writes the summary. The package's workflow piece (`pieces/meetings/`) asks it twice a minute what to bring, and writes the source and the task as the person who published the workflow. Its run journal, which is kept for 30 days, gets ids only, never what was said. The API chooses the source's id once and keeps it, and every step first looks whether it is done, so a retry, a restart or a double click makes no second source or task. A failed run is tried again, less and less often. A document that a workflow creates is normally readable only by the person behind the workflow; the piece opens the source to whoever the vault's drive lets in.

## Sounds

While the chat is open in a tab, a message you'd be notified of plays a short sound: not in a muted channel, and not in the one you are reading. With several tabs open only one plays, at most every 3 seconds. In a voice room you hear people come and go, and your own mic switch; only for the call of this page. A call rings, unless **Ringing** is off. The bell's dialog has a choice of three message sounds and a switch for each kind, kept on the device. While you use the chat on another device, this one stays quiet.

The sounds are Power Chat's own, made of a few notes when they play (`editors/power-chat/lib/sound.ts`), so there are no audio files. Browsers allow sound only after the first click or key press on a page. With the chat closed, the system's notification sound plays instead: a website can't choose it. Where an open window plays its own sound, that browser's push notifications are silent, so there is one sound, not two. On a phone that is put away the page is about to be stopped, so there the notification makes the sound.

## Known limits and next steps

- **Voice rooms** have no end-to-end encryption. Networks that allow only HTTPS on port 443 can't reach it unless the LiveKit server offers TURN over TLS. How long a phone keeps the call with its screen locked is up to the phone.
- **Identity** is a guest id per browser unless the user signs in with Renown. Signed in, the app sends the Renown token and the API takes the caller's address from it instead of from the client; on an open Switchboard without authentication, the API trusts the id the client sends.
- **One Switchboard process.** The event bus is in memory; several replicas need a shared pub/sub such as Redis behind the same interface. Who is active, and how recently each channel notified someone, are in memory too, so several replicas could send an extra notification.
- **Production storage** should be Postgres (`PH_REACTOR_DATABASE_URL`, `DATABASE_URL`). PGlite caps write throughput, and a very long bulk import grows Vetra's memory.
- **Deleting a message hides it but keeps its text in the operation history.** Real erasure works on whole documents; options are compacting a bucket into a new one or encrypting message text with keys kept outside the history.
- **Very large servers.** Members live in the Chat Server document, which suits thousands of members, not hundreds of thousands. Reactor permission groups also cap at 1,000 members, which is why roles are evaluated by the API.
- **One name per server.** Joining a server uses the name from Renown, else the one this browser remembers; if that is taken there, you pick another, which counts for that server.
- **Names in the text of earlier things.** `from:` in search finds messages by the name they were posted under.

## Where the code is

| Path                              | What it is                                                                                                                                   |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `document-models/chat-server/`    | Servers: profile, categories, channels, roles, members                                                                                       |
| `document-models/message-bucket/` | One bucket of a channel's history: post, edit, delete, react, seal                                                                           |
| `processors/message-index/`       | Builds the `buckets`, `messages` and `reactions` tables from bucket operations                                                               |
| `subgraphs/power-chat-api/`       | The API: history, search, posting with bucket rollover, permissions, presence, live events, read places and unread counts, synthetic history |
| `pieces/meetings/`                | The workflow piece that brings recorded meetings to a knowledge vault                                                                        |
| `editors/power-chat/`             | The drive app: the chat UI                                                                                                                   |
| `hosts/switchboard/host.js`       | Declares the Power Chat and Power Chat Archive drives                                                                                        |
