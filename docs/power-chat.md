# Power Chat

A chat app in the style of Discord, built on Powerhouse: servers, channels (text, voice and announcement), roles and permissions, replies, reactions, edits, search, typing indicators and presence, webhooks for services that write into a channel or get messages from it, and bots that answer with an AI. Its history is built to grow to millions of messages without getting slower.

## Run it

1. `bun run vetra`, or let a coding agent call any `reactor-mcp` tool.
2. Open Connect at the `connectUrl` in `.ph/vetra-runtime.json` (for this project `http://localhost:2463/`).
3. Open the **Power Chat** drive and pick a display name. (Signed in, on a Switchboard that checks identity, it comes from Renown.)

Each drive is one chat server, and Connect's drive list is the server list. To start another server, create a drive in Connect and choose **Power Chat** as its app. The first person to open it gets a server named after the drive, with channels, voice rooms and roles, and becomes its admin.

When you create a channel, choose or drop an image to give it a picture. In **Server settings → Channels**, open any channel you manage to add, change or remove its picture.

## Show it in five minutes

1. **Chat.** Post in `#general`. Use `**bold**`, `` `code` ``, lists, tables and other Markdown, `:)`, `:fire:` and `@name` (type `@` to pick someone). Enter sends, and Shift+Enter makes a new line; on a phone, Enter makes a new line and the button sends. Drop a picture or a file on the message field to send it, or press GIF for a GIF. Right-click a message (long-press on a touch screen) to react, reply, copy, edit or delete it. With the keyboard, Tab to the message list, pick a message with the arrow keys and press Enter. React with any of 1,570 emoji from the picker, which keeps your recent ones first; a reply to you is highlighted and counts as a mention. Rest the mouse on a reaction to see who it is from (hold it on a touch screen).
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
- **Everyone has room for a lot at once, not without end.** Per person: 60 messages at once and then one a second, the same again for edits and deletions together, and 100 reactions at once and then two a second (`messages/allowance.ts`). What the app writes by itself, such as a bot's answer, isn't counted; webhooks and bots that a program drives have limits of their own. A message beyond that stays in the outbox and goes out by itself, in order, when the server said; after a second or two a note under the last one says so. An edit or a reaction is refused with a short note. A program that is signed in as a person reads `retryAfterMs` in the error's `extensions`.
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

Create a private channel with the Private switch in Create a channel; the creator gets Can manage, and the people ticked get Can post. Change it later with the shield button in the channel header, which opens Who can see #channel. It also says which roles can notify everyone there with `@here`, and leads whoever may manage roles to **Roles**.

**Synced only to the people on it.** On a Switchboard with document permissions, the API mirrors each private channel's access list onto its bucket documents: every bucket is protected, and each person on the list who signs in with Renown gets `READ` on it. So the reactor itself (sync, Connect, the document API) serves those messages to them alone. Nobody gets write: every message still goes through the API. When people are added or removed, roles change or the channel turns public, the grants follow; a public channel's buckets carry no grants and fall back to the archive drive's protection, which also keeps every bucket from anyone who isn't on a list. A failed grant is logged as `[power-chat] couldn't set the permissions of bucket …`.

What stays visible: the channel's name, topic and access list live in the chat server document, which everyone with read on the chat drive can open. Only messages are private. Replies stay in their channel, so a quote never carries a private message's text into another channel or into someone else's search results.

**Private only as far as identity goes.** Signed in with Renown, the API takes the caller from their token. On a Switchboard that checks identity, a request without a token can act only as a guest and can't claim an address, so nobody reads a signed-in member's private channels. Guests (no Renown sign-in) can be on a list and read through the API, but a guest id is visible to every member in the chat server document and can't hold a grant, so a guest's place on a list is not protected: add only signed-in people to channels that must stay private. On an open Switchboard, which checks nothing (local Vetra), the API trusts whatever id the app sends.

## Long bot messages

**See more** opens a long answer from a bot, service or webhook. **See less** folds it again. Questions, errors, progress and action buttons stay visible. Copy still takes the whole message. The newest answer, an answer you watch grow and messages you jump to open in full by default. This browser remembers your last 200 choices. Turn off **Fold long bot messages** in your profile to read everything in full.

## Files and GIFs

**Files.** Attach up to 10 files to a message with the + button, by pasting, or by dropping them on the message field, which says so while you drag them. Each file uploads to Switchboard's attachment storage as soon as it is added, with progress in the tray. You can send while they upload: the message goes out once they are up, unless you change it or leave the chat before that. Pictures and videos are made smaller first, see below. Pictures and videos show small in the chat, a video with a still, its length and a play button. A click opens a picture over the whole screen, and plays a video where it is, with a button that goes on with it over the whole screen. A video starts at once and loads while it plays; the bar shows how far. One video or sound plays at a time. For a still, the browser loads only a few parts of the file; to play, the player loads it piece by piece from an address that is good for that one video for six hours, and only while the person who got it may see the message. Audio plays in place; what other files look like is below.

**Looking at a picture.** An opened picture zooms by itself: the page behind it stays as it is.

| To                  | On a phone or a tablet                    | On a computer                                                            |
| ------------------- | ----------------------------------------- | ------------------------------------------------------------------------ |
| zoom                | two fingers, or a double tap at the place | the wheel, a touchpad's pinch, a click at the place, the − and + buttons |
| look around         | one finger, while it is zoomed            | drag it, or the arrow keys, while it is zoomed                           |
| see all of it again | a double tap                              | a click, or <kbd>0</kbd>                                                 |
| see it at its size  |                                           | a click on the percentage, which counts from the picture's own size      |
| see the next one    | swipe sideways                            | the arrows at the sides, or the arrow keys                               |
| hide the bars       | a tap; another one brings them back       |                                                                          |
| close it            | swipe down or up, go back, or ✕           | a click beside it, <kbd>Esc</kbd>, the browser's back button, or ✕       |

The bars tell who sent it and when, its file name and size, and the words that came with it. The buttons download it, turn it by 90°, for the person looking only, and reply to its message; a phone also shares it with other apps, and a computer copies it, as a PNG. A file that asks before a download asks here too, and can't be shared. One can go through all pictures and videos of the channel or conversation that the chat has loaded; to see older ones, scroll up in the chat first.

**Smaller pictures and videos.** Before a picture or a video is sent, the sender's own browser makes it smaller; no server takes part. The tray shows how far it is and how long it still takes, and then both sizes, such as "42 MB → 6.8 MB", and lets the sender choose:

| Choice                  | What it does                                                                                                                                                                                 |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Smaller (pictures)      | At most 2048 pixels long, WebP at quality 0.82 (JPEG in Safari). A screenshot keeps all its pixels, without a loss, unless that takes more than 1 MB and a version with 2048 pixels far less |
| Smallest, 480p (videos) | H.264 and AAC in MP4, at most 0.9 Mbit/s for a full frame at 30 pictures a second, and 96 kbit/s for the sound. A screen recording gets 15 pictures a second                                 |
| Small, 720p (videos)    | The same with at most 2 Mbit/s and 128 kbit/s                                                                                                                                                |
| HD, 1080p               | The same with at most 4.5 Mbit/s and 192 kbit/s, and up to 60 pictures a second (a screen recording 30), offered where the video has more than 720p                                          |
| Original                | Every pixel as it was, if the server takes a file of that size (`POWER_CHAT_MAX_FILE_MB`)                                                                                                    |

- **Where and with what a picture or a video was taken never leaves the browser, in any of these sizes.** The original loses it too: a picture's EXIF (but for how it is turned), XMP and IPTC, a second picture or a short film behind a photo, a video's tags, the tracks of its place, and free words between its pictures. If that can't be done, as for raw pictures, TIFF, AVI or a broken video, the tray says so and nothing is uploaded until someone presses **Send it anyway**.
- GIFs and other moving pictures, and what is small already, stay as they are, without such words. A film in AVIF asks before it is sent. SVG goes as it is, with whatever its text says. A video that is small already, or that one can see through, is only written anew.
- Nothing is made larger, but AVIF and HEIC: they can only lose their place by being drawn anew. What doesn't get smaller goes as the original. A new video is opened once before it takes the place of the original: it has to show its first and last pictures, be as long, and have its sound.
- **The rates are the most a video may take, not what it gets.** The encoder keeps to a quality below them, so a screen on which little moves takes a small part. Where the most wouldn't surely fit `POWER_CHAT_MAX_FILE_MB`, six samples of four seconds each are made in every size first, which takes about ten seconds, and the tray says how large each size gets. A video counts as a screen recording if most of a picture is just the same a quarter of a second later. For those the encoder is told that it is text, and only every 30 seconds stands a whole picture (else every 5).
- **What doesn't fit is lowered by itself, and the tray says so,** such as "40 MB → 7.8 MB, 480p, 15 pictures a second, sound in mono". A screen recording first gets 15 pictures a second and then 480p, so that its text stays readable; what a camera filmed first gets 480p and then 15 pictures. The rate may go down to 45% of what the video would take, and the sound to 96 kbit/s, or to 64 and at last 48 kbit/s in mono, which is enough for speech. While it is made, the rate follows the room that is left, so that quiet parts keep their quality. A video is refused only if the samples say that even the smallest way is too large; then the tray says how large it would get, how many of its minutes would fit, and that whoever runs the server can raise the limit.
- `POWER_CHAT_MAX_FILE_MB` is the only limit of size that Power Chat or a Switchboard set. Two others may stand on the way: Switchboard ends an upload that takes longer than about five minutes (Node.js does that), so 50 MB need at least 1.5 Mbit/s, and a proxy in front of it may have a limit of its own, such as `client_max_body_size` in nginx, which is 1 MB unless it is set.
- A browser that can't write H.264 sends the original, if that fits.
- It is done in a worker, one video at a time, and that worker ends with it. The file is read in parts. The code loads when someone picks a file: 9 KB for a picture, 210 KB more for a video, and 288 KB more where the browser can't write AAC itself (Firefox, and every browser on Linux). In Firefox, Connect's rules keep a worker from loading that last part, so the page does such a video itself.

How it works: the app hashes and uploads the bytes with Connect's attachment client, then posts the message with each file's `attachment://` reference. Switchboard writes them into the bucket's `POST_MESSAGE` operation as `AttachmentRef` fields. Nobody downloads a file from the bucket directly: the Power Chat API serves it at `/api/@froid1911/power-chat/files/<message>/<file>`, after checking that the caller can read the chat's drive and see the message's channel, so a private channel's files stay with its members. Deleting a message stops serving its files.

**Looking into files.** Text files of up to 512 KB show how they begin in the message: Markdown as it is meant, code in colours, CSV as a table, and a web page (`.html`) as the page itself (see below). It is as wide as the message and has no frame, for the message is one. A short file shows all of it, and a longer one is folded, after 420 pixels on a large screen and 300 on a small one, with **Show all** at its end. What can be done with it lies on top and shows while the mouse is on the file or the keyboard's focus in it: a small bar with its name and size, which unfolds and folds the file, switches between what it means and how it is written (`<>`), opens it large, and has the rest behind …: download, copy the text and wrap long lines. On a phone one small button opens a menu with all of that. All other files show as a card. A click on its name opens the file large where it can be shown, over nearly the whole window or a phone's whole screen, and downloads it otherwise.

| Files                                                                                                                   | Opened large                                                                                                                                                |
| ----------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Markdown (`.md`, `.mdx`)                                                                                                | Headings, lists, tasks, tables, footnotes, notes as on GitHub, code in colours                                                                              |
| Text, logs, code in about 40 languages, JSON, YAML, diffs and patches, and names such as `Dockerfile`, `.env`, `README` | With line numbers and colours; JSON from one long line gets line breaks                                                                                     |
| CSV, TSV; Excel (`.xlsx`, `.xlsm`)                                                                                      | A grid with sheets, number formats and merged cells; formulas show the value that Excel saved; hidden rows, columns and sheets are left out, and it says so |
| Word (`.docx`, `.docm`)                                                                                                 | Pages with styles, lists, tables, pictures, notes, header and footer                                                                                        |
| PowerPoint (`.pptx`, `.ppsx`, `.pptm`)                                                                                  | Slides with shapes, pictures, tables and text; charts and other parts that can't be drawn are named                                                         |
| PDF                                                                                                                     | Pages, with words to select and links                                                                                                                       |
| Saved web pages (`.html`)                                                                                               | As they look, without their scripts and without the internet; **Run it** runs them                                                                          |
| SVG, and pictures that a message shows only as a card                                                                   | As a picture; HEIC, TIFF and JPEG XL only where the browser knows them                                                                                      |
| Archives: ZIP and its relatives (`.jar`, `.apk`, `.phd` …), `.tar`, `.tar.gz`, `.gz`                                    | A list of folders and files with a search; a file in it opens or downloads by itself                                                                        |

Not shown, only downloaded: Office formats from before 2007 (`.doc`, `.xls`, `.ppt`), files with a password, 7z and RAR, OpenDocument, RTF, a PDF of more than 20,000 pages, and anything over 64 MB. Of a very large file only the beginning shows, and it says so: 400,000 letters of a text, 20,000 rows and 256 columns of a table, 40,000 cells and pieces of text in a Word or PowerPoint file, 10,000 files of an archive.

A file gets to the reader's browser the same way as a download, after the same checks, and is read there; no server and no outside service converts it. Files load when they come near the screen, and a box takes the same room before and after. The reading is done in a worker, which gives up what takes too long, so a huge or a hostile file doesn't freeze the chat; only a saved web page is prepared in the page itself, which a slow phone feels for a second or two if the page is very large.

A small file can also be built so that drawing it never ends: a picture that repeats itself a billion times, a table with a million empty cells. Such files are recognised and not drawn, or cut, and say so (`readers/drawing.ts`, `readers/markdown.ts`, `heavy-page.ts` and `pdf.ts` in `editors/power-chat/lib`). If the browser tab ends all the same while a message shows a file, that file waits for a press on **Show it again** at the next visit, so that one file can't keep people out of a channel.

**Markdown in messages.** `**bold**`, `*italic*`, `~~struck~~`, `` `code` ``, `# headings`, lists (`-` or `1.`, and further in with two spaces), tasks (`- [ ]`, `- [x]`), `> quotes`, tables, a line (`---`) and `[a name](https://…)`. It is read for a chat rather than for a document:

- A line ends where you end it, and a list keeps the numbers you gave it.
- What only looks like Markdown stays as it is: `#general`, `>100`, `snake_case`, `C:\Users\*.txt`, a lone `---`. A `\` before a mark shows the mark itself.
- A link that calls itself by another address, such as `[bank.com](https://…)`, shows as it is written, so that everyone sees where it leads.
- An @ is a mention only where it shows as one, not in an address (`ann@example.com`), the name of a package (`@powerhousedao/issueyard`), a link, code or a web page. An @name in color means someone here: a member, a bot, a webhook's word, or everyone. One that means nobody stays plain text.
- `@here` mentions everyone who can see the channel, online or not. In Discord it reaches only who is online. `@everyone` means the same: it still counts in older messages and where somebody types it, but the list after an @ offers only `@here`. In a channel it counts only from someone whose role has **Mention everyone**, as moderators and admins have it; from anybody else it is a plain word, the list doesn't offer it, and a line above the box says so before it is sent, with the names of up to two admins who can allow it. In direct messages and groups everybody may use it.
- Notifications, the quote above a reply, and search results have the words without the marks, and of a web page its title.

`editors/power-chat/lib/message-text.ts` reads all of it, for the app and for the API, so both agree. Someone's own words are never turned into HTML: the app draws what was read.

**Code in messages.** A block between ` shows in colours when the first line names its language (```` `ts ````), in the languages that files know. The colours come with the same reader as for files, once such a message is near the screen; until then the block is plain, and nothing moves when they come. A block of `html` is a web page, see the next paragraph.

**Copying code.** Long lines wrap; only a table drawn with letters scrolls sideways, as it would fall apart. A block of code has a copy button at its top right, which takes all of it. Code in a line, written in single backticks, shows a small one while the mouse is on it; on a phone, a tap on the code copies it.

**Web pages in messages.** HTML shows as the page it makes, right in the message, over its whole width and as high as it is. Higher ones are folded, after 640 pixels on a large screen and 480 on a small one. It can be sent in three ways: as an `.html` file, as a ` ```html ` block, or pasted as it is, when the whole message is one page. A pasted page that is longer than a message may be (4,000 characters) goes along as a file.

It has the same bar on top as a file, and a thin line shows how far it goes while the mouse is on it. The message's menu, which a right click or a long press opens on the page too, has **Copy HTML**, and for a page that was written into the message **Show the code** and **Open large**. Such a page is named after its title. A few lines of HTML without a look of their own (no `<!doctype>`, `<html>`, `<body>`, `<style>`, `<svg>` or `style="…"`) stay code, with **Show the page** below.

- Without scripts and without the internet, like all saved pages. Where that leaves something out, a line below says so, and **Run it** runs it in its place, as the next paragraph says. A page that is drawn by its scripts alone has a button in its place.
- A page stands right on the chat if it has no background of its own, or the chat's. What it keeps free around itself, a limit to its width and a card or a line around everything are left out then, so that it begins and ends where the words of the message do (`editors/power-chat/lib/page-edges.ts`). A page with a background keeps its padding and only grows to the whole width. One with dark words and no background gets white paper, as in a browser.
- So whoever writes pages for the chat, such as a bot, a service or a webhook, leaves all of that out: no outer padding, border, background or `max-width`, columns that wrap by themselves, and nothing that needs scrolling sideways, from 320 to 1,400 pixels. Whoever uses the finished parts of the next point has all of that already.
- **Finished parts.** Plain HTML in `<main class="pc-page">` gets its looks from the chat (`editors/power-chat/lib/page-parts.ts`), and Power Chat's own bots are told to write that. There are looks for headings, text, lists, tables, `<dl>`, `<details>`, `<aside>` and `<progress>`; `figures` for a row of numbers, `cards`, `steps` for phases in time (on an `<ol>`), and `tag`. The words `bad`, `warn`, `good` and `info` give any of them a colour. In a table, amounts stand to the right, and one with four columns or more shows its rows one below the other on a phone. A page without that word looks as it always did. Downloaded, such a page takes its looks along, dark or light as the computer it is opened on; its copied HTML is plain, and reads well without them.
- What a bot writes and is too long for one message (with its sources, about 3,900 characters) goes along as an `.html` file, which shows in the same way.
- A page that names no colour gets those of the chat. One that uses them by name looks like a part of it too: `var(--background)`, `--foreground`, `--card`, `--border`, `--muted-foreground`, `--primary`, `--success`, `--warning`, `--destructive`, `--info`, `--chart-1` to `--chart-6`, `--radius`, `--font-mono` and more (`editors/power-chat/lib/page-theme.ts`). They are the names that T3 Code and shadcn/ui use, so pages which an assistant made for those fit in here.
- `100vh` means 720 pixels in a message, because its window would be as high as the page.
- The page says how high it is with a few lines of the chat's own, the only script that its policy lets run. A page that never comes to rest stays as it is after twelve changes in ten seconds.
- If the browser tab ends while it draws a page, that page isn't drawn the next time until someone asks for it.

**Running a web page.** A page that has scripts, or loads something from the internet, says so in a line above it, with **Run it**. Then it runs as in a browser: scripts, styles, fonts and pictures from elsewhere included. It never runs by itself, and the next time it asks again. **Stop**, the ×, and "back" end it, and nothing of it runs on. While it runs:

- Links open in a new tab, and links to a place in the page (`#place`) work.
- `localStorage`, `sessionStorage` and cookies are there, and last until it is stopped or loads itself anew. IndexedDB isn't there.
- The page's own steps in the history stay in the page, so "back" closes the view with one press.
- Frames from other sites in it stay empty, forms are sent nowhere, and it can't go to another address. Paths to other files lead nowhere, unless the page has a `<base>` with an address on the internet.

A Switchboard from before that has no place to run a page: the line says so, and there is no button.

**Safety.**

- Only plain pictures (PNG, JPEG, GIF, WebP, AVIF, BMP), video and audio are shown in the page. Everything else, HTML and SVG included, is served as an opaque download (`application/octet-stream`, `nosniff`, a sandboxing content security policy), so an uploaded file never runs as a page on Switchboard.
- **Nothing in a file runs in the app either.** Files are read into plain data that the app draws; no HTML of a file gets into the chat's page. A web page shows in a sandboxed frame without its scripts until someone runs it, SVG only as a picture, and pdf.js is used without the part that runs a PDF's scripts.
- **Nothing in a file loads from the internet**, as that would tell its owner who reads it: not the pictures in Markdown, web pages, Word or PowerPoint files, nor styles, fonts or frames. Such a picture shows as a link or by its name; pictures inside the file show, except for drawings (SVG) in Markdown, which are only named. A link opens in a new tab, and only when clicked.
- **A web page that someone runs is cut off from the chat.** It runs in a page that Switchboard hands out for that (`subgraphs/power-chat-api/run-page.ts`), the same for everyone and with nothing in it. Its content security policy gives it an origin of its own wherever it is opened: no storage, cookies, sign-in or service workers of the chat, Connect or Switchboard. It can't send the chat's tab or its own frame to another address, open windows, start downloads, show `alert`, or use the camera, the microphone or the full screen, nor read the clipboard. The chat hands it the page itself, so Switchboard never sees the page, and no referrer is sent.
- **What a running page can do:** load from the internet and send there what is typed into it, so whoever made it can tell that it was opened, and from which IP address, like any website. In Chrome and Safari it can also learn the address of this Connect, though not of the chat. It can reach what the reader's browser can reach without signing in, which on a Switchboard that checks no identity is the whole chat. After a click in it, it can open a tab, and in some browsers write to the clipboard.
- **What browsers do differently.** In Firefox and Safari a page may step back in the history of the whole tab. The chat stops a page that would leave the chat that way, and the browser asks whether to leave; Safari on iPhones doesn't ask. A page that never stops computing leaves the chat alone in Chrome on a computer. In Firefox it does so only where Connect and Switchboard are different sites, and in Safari never: there the chat stands still with it until the tab is closed.
- Unpacking stops at a limit of the app's own, whatever an archive says about its sizes.
- Files that can run code (programs, installers, scripts, shortcuts, disk images, Office files with macros) ask "Download anyway?" first, and say when the server doesn't scan for viruses.
- Files are never public links: every download goes through the checks above.
- With `CLAMAV_HOST` set, every file is scanned by ClamAV the first time anyone downloads it, once per content. An infected file is never served and shows as blocked. If ClamAV can't be reached, files are held back rather than served unchecked.

**GIFs.** With `GIPHY_API_KEY` set on Switchboard, the composer gets a GIF button: trending GIFs, and search after a pause in typing. A picked GIF is sent as its Giphy link and shows as the GIF. Searches go through the Power Chat API, which keeps the key. A Giphy beta key allows 100 calls an hour for the whole Switchboard, so answers are kept for an hour, and the API spends at most `GIPHY_MAX_CALLS_PER_HOUR` calls; past that it serves earlier answers or says when to try again. Readers' browsers load the GIFs from Giphy's servers, which see their IP address; only Giphy's media hosts are embedded.

**GIFs rest on a phone,** from Giphy or uploaded, as moving pictures use up the battery: each plays for 10 seconds and then stands still. Its play button plays it again, and so does scrolling back to it. A tap beside that button opens an uploaded one large, where it goes on moving. Some uploaded ones don't rest: those that end by themselves, those too small for a play button, and moving pictures in WebP or PNG (`editors/power-chat/lib/gif-rest.ts`).

| Setting on Switchboard                            | Default                 | What it does                                                                                         |
| ------------------------------------------------- | ----------------------- | ---------------------------------------------------------------------------------------------------- |
| `POWER_CHAT_MAX_FILE_MB`                          | `8`                     | The largest file a message may carry. More than `2048` counts as `2048`.                             |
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

**The × on a box closes it.** On your own message that removes the preview for everyone; on someone else's only for you, on all your devices. A note under the message then offers **Undo** for 8 seconds, and longer while the mouse or the keyboard is on it. After that the preview stays closed and nothing brings it back: one shows again only for a new message with the link, or once the link in the message is changed. The link itself stays in the message. If closing didn't reach Switchboard, the preview is shown again, and the note says so and offers **Try again**. The note goes when the message is deleted, or when the preview was put back in another window. With a mouse the × is its circle; under a finger it is 44 px, grown into its own preview. One person can close or put back 60 previews a minute; more are refused, which the note says. On a Switchboard from before previews could be closed, the × goes away at the first try, and is back after the connection to it was lost, since it may be a newer one then.

Who closed what is kept in the table `closed_previews`, beside the pages that were looked up (`previews`), in the previews' own tables (`power-chat-previews`). A message's rows go when it is deleted. While that table can't be read, messages show no previews rather than one that was taken away. If it is lost, closed previews show again.

**Who learns what.** Switchboard fetches pages and pictures, once for everyone, and hands them out itself, so a site doesn't learn who reads the message. Two things come from elsewhere: X's view of a post, as soon as it is on the screen, and a player or a video file, on a click. Those sites then see the reader's IP address, like with any video in a page.

**What it fetches.** Anyone who can write can make Switchboard ask for an address, so it takes only public ones: names are looked up first, with the name servers themselves, each redirect is checked anew, and addresses inside a network, other ports and logins are refused (`subgraphs/power-chat-api/public-fetch.ts`). It reads at most 1.5 MB of a page and 8 MB of a picture, whose type it tells from the bytes; SVG isn't shown. A page is looked up again after 7 days, one whose picture didn't come after an hour, and a site that fails after 5 minutes. That makes at most 1,000 pages an hour, of which 200 from one person's links. The answers are kept in the table `previews` until nobody has looked at them for a month. If that table is lost, the pages are looked up again.

`POWER_CHAT_LINK_PREVIEWS=off` turns the looking up off. Links to messages still show the message then.

## Pinned messages

**Pin message** in a message's menu keeps it at hand: right click or **More** on a computer, a long press on a phone. The pin in the header shows how many there are, and opens the list: the newest pin first, each with who wrote it and when, its text, its picture and the names of its files. A click goes to the message, however far back it is. A pinned message says so beside its author's name, with who pinned it. All of it changes live, for everyone who has the chat open.

**Who may pin.** In a channel whoever may **Manage messages** (Admin, Moderator), in a direct message or a group everyone who is in it. They also have the × on each entry of the list, which takes the pin away. Between two people of whom one blocked the other nobody pins or unpins, as nobody writes.

**Who sees pins.** Whoever may read the channel or the conversation, and nobody else, also not how many there are. In a channel that turns private, they are for the people on its list from then on.

**The message as it is now.** An edit shows in the list. A deleted message takes its pin with it, also when it was deleted in its document, past the API. What a call left in a conversation can't be pinned.

**Limits.** 100 pins in a channel or a conversation; one more is refused until one is taken away. One person can pin or unpin 60 times a minute. A pin notifies nobody and leaves nothing unread, and it writes no line into the chat.

Pins are kept in the API's own table `pins` (`power-chat-pins`): which message, who pinned it and when, and never what it says (`subgraphs/power-chat-api/pins.ts`). So rebuilding the message index loses none. The app asks for them once the channel's messages show, so opening a channel doesn't wait for them, and for the pinned messages themselves only when the list opens. On a Switchboard from before 1.17.0 there is no pin in the header and none in the menu.

## Names are unique in a server

Two members of a server can't have the same name. Names are compared the way @mentions read them: without case, spaces or punctuation, with full-width forms and look-alike Cyrillic and Greek letters read as the Latin ones, so "Frank", "frank", "F r a n k" and "Frаnk" (with a Cyrillic а) are one name. "everyone" and "here" are reserved for @mentions. The first member to take a name keeps it; someone choosing it in the chat sees "That name is taken in this server by Frank (0x9273…f1c5)" as they type, and can't save it. Each member in the list shows their wallet address, or "guest", so people can check who is who.

The Chat Server model enforces this from version 2, so a member can't take another's name by writing to the document directly either. The API moves a server to version 2 the next time someone joins it or changes it; the upgrade keeps everything, including names two members already shared, until one of them changes theirs. The model still tells some Cyrillic and Greek names apart by case, as older documents hold them; the API and the app don't. Messages always show the author's name from the server, never one the app sends.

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

**Connect's own card.** Up to 6.3.10, Connect stops syncing a drive for good after one refused request and shows "You don't have access to this drive" instead of the app, also to people who are signed in: a phone that was asleep sends a request late, and the pass on it was good for 10 seconds. Only a reload helps. So Power Chat asks Switchboard for the drive with a fresh pass, and reloads the page if that is accepted, at most three times an hour and never during a call (`editors/power-chat/lib/unlock.ts`). A later Connect tries again by itself, so there it does nothing. Someone who truly may not read the drive keeps the card.

## Where it opens

The chat opens where its person left it: in the channel, or in the direct conversation that was open, also after the browser or the installed app was closed, and after a visit to another drive. On a phone that is the conversation itself, not the list.

- **Kept in the browser,** for each person and each chat (`editors/power-chat/lib/where.ts`). On a shared device the next person finds their own place. It doesn't follow someone to another device. Of two windows, each stays where it is, and the one that moved last counts next time.
- **A conversation takes a moment.** The list of conversations comes after the page: someone who is signed in asks for it at once, a guest once it is known that guests can have some. Until it is there the chat shows its empty frame, as a rule for a tenth of a second, and not the channel behind the conversation, which would count as read. On a slow connection it says "Opening your conversation…" and offers to go to the channel instead. It waits up to 30 seconds from the last answer, as long as the app waits for any answer: the channel would be just as empty until then. After that the channel shows, and the conversation is tried again next time.
- **Gone meanwhile.** A conversation that was closed or left, or that its person was taken out of, opens no more. The channel behind it shows, without a word. Back from another page of Connect, the list may be up to a minute old. The conversation opens from it at once, the list is asked for anew, and if the conversation was closed on another device, the channel shows a moment later.
- **A link, a notification or an answered call** goes first, and is where one is next time.
- **Nothing is joined.** A voice room shows with its Join button, a conversation with a call that runs offers to join it.
- **At the newest message.** What opens counts as read, as when it is opened by hand. Text that was begun and not sent is kept until the browser is closed, not longer.

**The installed app** opens on the page of Connect where one was last: the same drive or document, in whichever app that was (`editors/power-chat/lib/last-page.ts`). The manifest's `start_url` is still Connect's home page. The package loads before Connect makes its router, and by then has put the kept address into the history, above the home page: "back" leads there, as it does when the app is opened by hand.

- **Only from the icon.** A link, a notification or a shared address opens what it says, a reload stays where it is, and in a browser tab nothing happens. Whoever was on the home page last, in the settings or on another page outside the drives, starts at home.
- **Only the path is kept,** in the browser, each time the page moves. What an app keeps behind the `?` or `#` of its address isn't: it may be an invitation.
- **It belongs to one person.** Signing out forgets it, also in a browser tab, and so does a start with somebody else signed in, or nobody: that one is at home. A window that is still open after a sign-out in another one keeps no place any more. Guests of a device, who never signed in, have a place of their own. It gives no rights.
- **A file opened from the computer** starts the app in the same way, so Connect's import dialog comes up over the page where one was. While it is there, the chat behind it counts as not in use: nothing in it is marked as read, and new messages are told of as in a window that nobody looks at.
- **A drive that is gone** from the device's list leads home, a document that is gone to its drive. A drive with another address by now opens under that one.
- **A drive that is closed to them** by now opens once more, and Connect or the app says so, as when it is opened by hand. Nobody is sent away from there. The next start is at home, unless the refusal passed.
- **Drives that a Connect lists only after its start,** because they stay on their Switchboard (`router` mode), aren't opened again: there the app starts at home.

## The sidebar

On a computer, the button at the left end of the header closes the sidebar and opens it again, so that the chat or a call has the whole width. While it is closed, the button has the same marks as ☰ on a phone, and a call in another channel shows its small bar. The browser remembers it.

## On a phone

Below 768px the chat fills the screen, and its header and composer always show, also while you write. ☰ in the header slides the channel list in from the left, and has a mark while something waits there (see [Unread messages](#unread-messages-and-the-drive-badge)); the members button slides the member list in from the right, as do search and the Scale Lab. Swiping to the right goes back to the channels from anywhere in the chat, or closes the panel on the right. Swiping to the left closes the channels; on the header or beside the messages it opens the members.

Messages use the whole width there: the picture stands next to the name, and the text goes below both. On a larger screen pictures have a column of their own, where one sees at a glance who writes. **Full-width messages** in your profile (the gear next to your name) changes that for the device you are on (`editors/power-chat/lib/wide.ts`).

A message follows a finger to the left, as in Discord, and the gap shows what letting go does: reply, or, pulled further, edit when it is your own. A table that scrolls sideways scrolls first, and dialogs and players keep their own touches.

Tapping outside a panel, picking a channel or pressing Escape closes it too. The composer uses 16px text, so phones don't zoom into it, and keeps clear of the screen's bottom edge. While you write, the text gets the room of the buttons: + then opens a small list with Files, GIF and Emoji, and only Send stays beside it. Long-press a message for its menu. An open chat takes the whole screen: Connect's apps come with the channel list instead, in a bar under it, by swiping to the right or with ☰. That bar slides in over the page with the list, so the messages behind it stay where they are. The bar is there with each look that Connect has on a phone, also for people who chose its row above the page.

**The keyboard** makes the page shorter instead of lying over it while the phone is held upright: the header, the messages and the composer share what it leaves free, and so do dialogs, search and a call. The newest message stays above the composer, or your place if you were reading further up. When a reply, files and a long text need more than there is, the messages give way first, then the files and the text get lower and scroll, down to one line: Send and the line you write in always show. On its side a phone has no room to share, and the keyboard lies over the page as before. For that the chat adds `interactive-widget=resizes-content` to the viewport line of Connect's page, and takes it away again when the phone is turned or the chat is left: other apps aren't tested with it (`editors/power-chat/lib/keyboard.ts`). Android knows it, and iPhones from iOS 27.3. On an older iPhone, and on a screen of 768px or wider, the keyboard still pushes the page up. A menu takes the focus, so the keyboard goes as the menu opens and the page grows again under it: a menu that closes when the page moves has to use `watchPage` from there.

**Pulling down** reloads nothing in an open chat, or while a call runs in this window, whatever Connect shows then: it would lose your place, and drop the call. Where there is no way to your profile, it reloads as anywhere in Connect: while the chat is set up, without a channel, signed out or kept out. `style.css` says so with `overscroll-behavior-y`, on phones and tablets, by the marks `data-power-chat-reload` and `data-power-chat-call`; swipes from the side aren't touched. An installed app has no other way to load itself again, so there **Reload** is in your profile, the gear next to your name. It says first when that ends a call or loses something, such as a file that waits to be sent, a profile that isn't saved, or which message a reply you began answers, in any channel. The page stays if it couldn't be loaded, or if you closed your profile before the answer came.

**Going back** closes what is open over the chat, the topmost thing first, and leaves the chat as it was: with Android's button or gesture, an iPhone's swipe from the edge, or a browser's arrow. That goes for pictures, every dialog, and on a phone also the channel list, the members, the pinned messages and what a search found, a message's menu, the emoji and GIF pickers, the profile card and the reactions in a call. It never hangs up a call or declines one. For that each of them gets an entry in the browser's history, which goes again when it is closed another way (`editors/power-chat/lib/back.ts`): `Modal` does it by itself, anything else calls `useBack`. Small things that close at a click anywhere (`useBackInHand`) have no entry on a computer: there the click that closes them may lead somewhere, and taking the entry away would undo it.

Behind the clock and the battery, a phone shows the page's color, which Connect 6.3.9 sets by its own theme: in light mode a white strip above a dark chat. While the chat is open it gives the page its own color, and Connect's back afterwards (`editors/power-chat/lib/page-color.ts`).

**Installing the app.** Who is signed in finds **Install app** in their profile, on a phone and on a computer, wherever the browser can install the page. The button opens the browser's own question. Where there is none, as on an iPhone or in Firefox on Android, it shows the steps for that browser (`editors/power-chat/lib/install.ts`). The installed app doesn't show it.

- **On a phone a bar says so too,** in the place of the one for notifications and never beside it: from the second day on which somebody opens the chat there. Whether it shows is decided once, as the first chat in a page is drawn, from what the browser knows then, so it never drops into a chat that is open. If something is missing at that moment, it waits for the next time the page loads: the browser's offer, an answer to the question about notifications, or what the server says of them, which the browser keeps for that. It doesn't come either where a direct conversation or a voice channel shows first, nor where the page opens on the way to another place, by a link, a notification or an answered call: that doesn't count as a visit. It goes for good after "Not now" or once the app is installed, and by itself after three visits. If notifications have something new to ask meanwhile, such as after a change on another device, that takes its place. A browser that offers to install the page doesn't do that where the app is installed already, so without its offer no bar shows.
- **The browser's offer** (`beforeinstallprompt`, in Chrome, Edge and Samsung Internet) can come before the chat is loaded, so `lib/install-offer.ts` waits for it on every page of Connect. If it came even earlier, it comes again: Connect renews the link to its manifest once its packages are there. `navigator.install()` goes first where the browser has it, but works only if the manifest has an `id`, which Connect's has no setting for yet.
- **The app's name** is the one in Connect's manifest, and until that is read the one that ends the page's title: so neither the bar nor the profile waits for it, and what is open doesn't change when it comes. A Connect without a manifest, built without offline support, can't be installed, and nothing shows.
- **Keeping the data.** In the installed app, and where notifications are on, the chat asks the browser not to clear away what it keeps for this site when space runs low: unsent messages, begun text, the sign-in, Connect's copy of the drives. Chrome and Safari decide that by themselves. Firefox would ask the person, so there it isn't asked for.

## Unread messages and the drive badge

Each person's place is kept on Switchboard: for every channel, the time of the newest message they have read. Opening a channel marks it read, and so does a message arriving in the open channel while you use the window: it has the focus, and saw the mouse, keys or a finger in the last two minutes. A window that merely shows may stand on a desk where nobody is, so there it stays unread until you are back. On a phone or tablet the page on the screen is the one in use, focus or not: Safari gives a page the focus only once it was tapped. From those places the API counts, per channel the person may read, the messages by others since then, and how many of them @mention the person, @everyone or @here, or reply to them. Private channels they aren't on are left out.

- **In the app,** unread channels show bold with a dot, and channels with mentions a red count. The counts survive a reload and follow you to another device.
- **On a phone,** where the list is out of sight, ☰ has the mark: a number for mentions and direct messages, or, with none, a dot for unread messages. What is open doesn't count, and muted ones count as in the list.
- **In Connect** (6.3.3 and later), the drive gets a badge on its home page tile and its sidebar icon, as Discord marks a server: a red number for mentions, or, with none, a dot on the tile and a bar at the sidebar's edge for unread messages. It shows on the home page too, while the chat isn't open.
- A channel you never opened counts from when you were first seen in the server, so old history never shows as unread.

The app and the badge share one request per server, asked again every 30 seconds and when the window gets focus; live events count new messages in between. A mention of you, or a reply to you, shows on the badge within about a second on every page of Connect, once you are signed in and have opened the chat on that device: the API tells your open pages that there is one (`MENTIONED` on `powerChatMyEvents`, with the server's id and nothing of the message), and they ask for the count. It tells only people who can read the channel, and those who muted it too, as the number counts mentions there. While you use the chat in one window, your other pages are told 3 seconds later, and only if you haven't read it by then: a mention in the channel you are reading is marked read at once, so no number comes and goes elsewhere. For @everyone and @here in a large chat the pages are told over up to 1.5 seconds, so that they don't all ask at once. The mark for other unread messages comes with the next request. What you read on one device is read on the others within a second: they are told live. Read places live in their own tables (`power-chat-reads`), apart from the message index, so rebuilding the index loses nobody's place.

## Push notifications

The bell in a channel's header, and on a phone also next to your name under the channel list, turns on notifications for this device. Clicking one opens its channel at the message. They need Connect 6.3.4 or later, built with offline support (the default); in Vetra's development Connect they aren't available.

**Where a message shows** that you want to hear of, on the device you are at:

| Power Chat is                                              | What you get                                                |
| ---------------------------------------------------------- | ----------------------------------------------------------- |
| in front of you, at that channel                           | nothing: you see it arrive                                  |
| in front of you, elsewhere in the chat                     | its sound at once and the mark in the list; nothing pops up |
| in another tab, behind another window or minimized         | a system notification at once, from the open page itself    |
| asleep (the browser froze or discarded the tab), or closed | a push notification, 5 seconds later                        |

The sound comes at most every 3 seconds. It needs a click or a key press in the page since it was loaded, as browsers allow no sound before that. If the browser stopped the page's audio, such as while the computer slept, the next message wakes it.

Each message is told once on a computer, however many tabs are open. The page asks the server before it tells (`powerChatMayTell`), and whichever comes first, a page or a push, is the one. So a page that says nothing, since it sleeps or lost its connection, holds no push back. If the server doesn't answer within 1.5 seconds, the page tells anyway. On phones and tablets the push does it all, since pages there may not. A notification of the page goes when the page is closed.

They are off on every device until someone turns them on. So whoever hasn't decided is asked, once, in a bar under the channel's header: all messages, only mentions and replies, or not now. On an iPhone in the browser it says how to put Power Chat on the Home Screen, and someone whose browser took its permission back is offered to turn them on again. The browser's own question comes only after a click. Nobody is asked who is alone in the chat, has muted it, or wants no notifications; without an answer the bar goes away after three visits. Where they were on and the browser now blocks them, the bar says so with the steps to allow them, and the bell is crossed out while they are off in this browser.

- **What you hear about** is set per server: all messages, only mentions (@you, @here and replies to you; the default), or nothing. So by default nobody is told of an ordinary message in a channel. Direct messages and groups always notify you, whatever is chosen here, unless you mute the conversation.
- **Not getting any?** The bell's dialog says whether they are on in this browser and what is in the way, and **Send a test notification** sends one to this device the usual way and looks whether it arrives. If it arrives but you see nothing, the device holds it back: Do Not Disturb or Focus, or the browser's own switch in the device's notification settings.
- **Mute** a server or a channel for 1 hour, 8 hours, or until you turn it back on. It applies on all your devices, to sounds too. A muted channel shows no unread mark, in the app and on the drive's badge, but still counts mentions.
- **Signed-in people only.** Subscriptions belong to the wallet in the request's Renown token. Guests get none. Signing out ends them on that device, and so does a sign-in that runs out (after seven days); they come back by themselves when the same wallet signs in there again, and end for good when another one does, or with "Go on as a guest".
- **On iPhone and iPad** they need iOS 16.4 or later and Connect on the Home Screen. This hasn't been tested on a real device yet.
- **On Android,** the phone may show the browser's logo as the small icon; the drive's icon is the larger picture.

**With several devices,** you aren't told twice of what you have seen:

- While you use a chat on one, none of them gets its notifications, nor those of direct messages, and the others play no sound for them. The message waits instead: if you stop, by closing it, leaving, or two minutes without touching it, and haven't read it, you are notified then. Using one chat doesn't hold back another's.
- While it is open somewhere, but not in use, it tells you there first. The other devices are notified 25 seconds later, or within 10 seconds once it is closed there, if the message is still unread. If no page told you, they don't wait.
- A window only counts as in use after a second in front, so a pointer that passes over it, where the focus follows the mouse, neither reads a channel nor holds anything back.
- Read on one, a message's notification goes away on the others. That takes Connect being open there, if only in the background: its push worker can show a notification but not take one down, so on a phone with Connect closed it goes when you next open Connect.

After a message is posted, the API waits 5 seconds. It then leaves out whoever has read the message, may no longer read the channel or has muted it, keeps it for whoever is using the chat, and sends the rest. However long a message waited, it goes out as it is by then: with its text after an edit, and not at all once it is deleted. On each device a channel has one notification, which updates in place with the number of new messages: each update makes itself heard again, at most every 10 seconds. What arrives on a device within 3 seconds, as when you leave the chat with news in many channels, makes one sound together. The text travels encrypted through the browser maker's push service (Google, Mozilla, Apple or Microsoft); "Hide who wrote and what" leaves it out altogether.

**What can go wrong on the way** is mended where possible:

- **The push service doesn't answer or refuses:** the API tries again after 10 seconds, 1 minute and 5 minutes, or later when the service asks for that (15 minutes at most), as long as the message is unread. There is one such retry for each device and channel, and new messages go along with it. Each refusal is in Switchboard's log, as `[power-chat] fcm.googleapis.com refused a push: 429, …`, with the service's reason, but without the device's address or the text, and at most once a minute for the same one.
- **An address has ended:** the service answers 410 three times in a row, over about 70 seconds since Google may say it of a brand-new address too, and the API forgets the device. A test notification finds it out in 8 seconds. The browser doesn't know, so the app gets it a new address the next time Connect is open with a chat drive in it. It checks at every start and twice a day, one chat after another, since they share the browser's address.
- **The device is off or has no network:** the push service keeps a mention, a reply or a direct message for 12 hours, and any other message for 4.
- **Switchboard restarts:** who is still to be notified is kept in the database for up to 12 hours, for each channel of the newest message and the newest that mentions them, and followed up 20 seconds after the start.

There is nothing to configure. The API makes its signing keys on first use and keeps them with the subscriptions in its own tables (`power-chat-push`). If those tables are lost, each browser subscribes again the next time Connect opens with the chat's drive in it.

**What a package can't change:** Connect's push worker shows and opens notifications, and it has its own rules. A click on a push opens the Connect window used last, which may not be the one with the chat; a click on a page's own notification always goes to its tab. And which messages were told is kept in memory, so one that arrives just before a restart of Switchboard may be told twice.

**Without a push service.** If the browser allows notifications but its push service fails, they still work while Power Chat is open in a tab, and the settings say so, with **Try again**.

Switching on can fail in the browser, before the API hears of it, and a browser only says "Registration failed - push service error". Under the switch the settings then say what is wrong and what to do, in the steps of the browser and system at hand (`lib/push-problem.ts`), and never in another browser's: a test goes through all of them. Brave on a computer keeps its push service off until "Use Google services for push messaging" is on in `brave://settings/privacy` and Brave was relaunched; Opera 118 to 128 has a fault of its own; a private window never allows notifications; a firewall, a VPN or a DNS filter can stand between the browser and its push service, which then never answers. An error nobody has seen keeps its text. Where notifications were blocked before, the same place says how to allow them again: each browser, a phone's own settings and an installed app's window without an address bar keep that somewhere else. Vivaldi and other browsers that only say "Chromium" are called "your browser".

## After an update or a restart

Switchboard stores a message at once, but reads its whole log again for the message index after a package update, and after a restart in the middle of that. Until the index is through, new messages aren't in anybody's history: they show as they are sent, and are gone when the page reloads, until the index has them. Nothing is lost.

The app says so meanwhile: **"We're still getting the newest messages ready. They will appear shortly; nothing is lost."** above the composer of a channel or conversation that lacks something, and a shorter line under **Direct Messages**. It asks again every 10 seconds, shows what has come in, and drops the line by itself.

A subgraph isn't told how far a processor is, so the API looks for itself (`subgraphs/power-chat-api/catching-up.ts`): 5 seconds after storing a message or conversation it checks whether the index has it, and keeps the ids of those it lacks in its own table (`power-chat-catching-up`). That table is empty except during a replay. A channel's line shows only to those who may read it, the other only to those in the conversation. A message that the index has left out isn't waited for, and none for more than 6 hours while the index goes on. When the API can't tell, it says nothing. It doesn't know of messages a version before 1.11.3 stored, nor of one stored in the 5 seconds before a restart.

**When the index has stopped.** The host gives a processor nothing more once it has failed. The index tries for ten minutes itself before it gives up, as when a database restarts. If messages wait and nothing has moved in the index for 15 minutes, both lines become **"Some new messages may not show up right now. Nothing is lost. Ask whoever looks after your workspace."**, and that stays until the index goes on (`powerChatIndexStopped`). The log has one line with the cause (`processors/message-index/trouble.ts`), and one more when it goes on. A restart brings in what is missing. For what is written after that, somebody has to retry the processor (`inspectionRetryProcessor`).

**The app itself.** Connect loads a package when its page loads, and not again: a tab that stays open, or the app on a phone's Home Screen that is only put away, keeps the version it started with. The first calls rang for apps from before there were calls, which showed them as a line of text. So the page asks the server for its version (`powerChatVersion`) at the start, whenever the live connection comes back, which it does after an update, and when it is looked at again (`editors/power-chat/lib/update.ts`). If the server is newer, a bar says **"A new version of Power Chat is here"** with **Reload**, and the page loads the new app by itself once that costs nobody anything: never in a call or while one rings, never with text in a field, a dialog open, a message being edited or answered, or files that wait to be sent, and only while nobody looks at it or in the first seconds after it was opened. Drafts are kept anyway. It asks the page's own address first, and stays if that doesn't answer: without a connection, or while Connect restarts, the browser's error page would be all that is left. If the reload didn't bring the new app, the bar says **"This Power Chat is out of date"** instead; the page tries again after 10 minutes, three times, and its button does at once. It never loads itself twice within five minutes, whatever servers it talks to. That happens when the registry is behind for a moment, and for good where Connect's configuration names the package's version: then whoever runs Connect has to change it. An app from before 1.17 does none of this: it has to be closed and opened once by hand.

## Direct messages and groups

**Direct Messages** above the channels holds a person's conversations, the same in every chat drive of one Switchboard. Click a member and choose **Message**, or use **+** to pick several people for a group of up to 10. A conversation does what a channel does: files, GIFs, replies, reactions, edits, pins and search.

**Who can read it.** The people in it, and nobody else: no admin of the chat, and nobody who manages the drive. Each conversation is a `powerchat/conversation` document in the Switchboard-only archive drive; its participants, and only they, get `READ` on it and on its message buckets. Nobody owns it, and only the API changes it. It isn't end-to-end encrypted: whoever runs the Switchboard, its `ADMINS` or its database, can read it.

**Who can write to whom.** Members of a chat server one is in too. Both must be signed in with Renown where the Switchboard checks identity. Whoever is blocked can't start a conversation with, write to or call the one who blocked them; in a shared group both still see each other. A banned person can do none of it (see [Server settings](#server-settings)). At most 30 new conversations an hour.

**Direct and group.** Two people have exactly one direct conversation. It shows up for the other one with the first message. Adding someone to it starts a new, empty group; whoever is added to a group can read all of it. Anyone in a group can add people and rename it, its creator can remove people, and anyone can leave. A group can have a bot, too: see "In a private group" under [Bots](#bots). A closed conversation comes back with its next message.

**Notifications** go to every device that gets them for any chat on this Switchboard, for each message, unless the conversation is muted. Unread ones count on the badge of the chat drive last used on a device, not on all of them.

**How it works.** To the rest of the API a conversation is a small chat server without anyone to manage it (`subgraphs/power-chat-api/conversations.ts`), and its id is the `serverId` and `channelId` of its messages. A call takes chat servers only, unless it says `"ANY"` where it checks access; a test lists the ones that do. The app follows all conversations through one stream, `powerChatMyEvents`.

**Only the archive counts.** Anyone signed in may create a document of any type on a Switchboard and write into it what they like. So a message bucket or a conversation counts only if it is in the archive drive, where nobody but the API writes. The message index looks that up; others stay hidden (`untrusted:` before their ids). Until 1.10.0 it didn't, and a planted bucket could show forged messages in a channel and receive its next ones.

## Calls

The phone and the camera in a conversation's header, or on a person's card, call whoever is in it. It needs what voice rooms need: a LiveKit server.

- **It rings** for 45 seconds, wherever the other one has Connect open with a chat drive in it, also on Connect's home page, and as a notification on every device that gets them. **Accept**, **With video** and **Decline** are on the card that comes up. Answered on one device, it stops on the others. Whoever used the chat a moment ago, and may just have left, is rung on their other devices too after 8 seconds without an answer. Whoever opens the app late, from the notification, gets 20 seconds from then to take it, so it rings for up to 65. Each further window that comes to it late gets them too, up to 75 seconds in all. A page that is looked at again asks for its calls at once.
- **The caller sees whom it reaches.** "ringing…" beside a name means that a window of theirs shows the call. Otherwise a line above the buttons says what happens instead: that they aren't in Power Chat and their devices were notified; that the call reaches nobody, because the app is closed and no device of theirs gets notifications; or that their app is out of date and shows no calls. Then there is no "ringing…", and the caller hears no ringing tone either. While a push service takes its time, for up to 15 seconds, nothing is said yet. The line a call leaves keeps that for the caller: "It rang on their device", "They weren't in Power Chat. Their devices were notified", and so on, in the window that made the call.
- **The notification** is all a browser can do for a closed app: "📞 Incoming call from Ann. Tap to answer.", sent with high urgency and repeated every 8 seconds while it rings so that the device sounds again (not on Apple devices, see below), then replaced by "Missed call from Ann. Tap to call back." It can't ring like a phone call, show buttons or light up a locked screen; see the limits below.
- **In the call** there is what a voice room has: camera, screen, reactions, and on a phone the switches between its cameras and between its ear speaker and its loudspeaker. The messages stay beside it. The call goes on while you read something else, with a bar to come back.
- **The screen of a phone or tablet stays on** from the moment you are in a call or a voice room until you are out of it, on every page of Connect, so that it doesn't go dark and cut off the microphone. A computer's screen turns off as usual: the call goes on in the dark there. It isn't kept on while a call only rings for you, or in the call settings before you join. If the page was hidden, this starts again when you come back. Some devices refuse, for example with a low battery, and so do browsers that can't do it (an iPhone needs iOS 16.4, and 18.4 for an app on the Home Screen): the call then goes on, and the screen turns off as usual. On an iPhone that took long to connect, it may take one more tap. The code is in `editors/power-chat/lib/screen-on.ts`, without anything of the chat, so that another app can use it.
- **When it is over.** Between two people, once one of them hangs up or closes the window. In a group the others go on, and whoever is in the group can join while it runs. A call that moves to another device ends on the first.
- **It leaves a line** in the conversation: how long it took, or that it was missed or declined, with a button to call back. A missed call's notification opens that conversation.
- **Not everyone rings.** Whoever muted the conversation isn't rung, but sees that a call is on. A blocked person's call isn't put through. The caller isn't told of a mute. One person can start 12 calls in 10 minutes.
- **On iPhones and Macs** a call rings once and then says that it was missed. Apple's push service shows each reminder as one more notification, so the ones other devices get while it rings are left out.

Calls are kept in memory, like presence (`subgraphs/power-chat-api/calls.ts`). After a restart, a running call goes on and is taken up again; its line then says only "Call".

**How the server knows.** An app that shows calls asks for them (`powerChatCalls`) as soon as it hears of one, so the question is the receipt: the server marks the call as shown for that person, and tells those in the call (`reach` on each call: `FINDING`, `RINGING`, `NOTIFIED`, `NOWHERE`, and `unheard` for someone who uses the chat in an app that doesn't ask). A push service's answer says how many devices took the notification. Normally whoever uses the chat gets no notification, because the window rings. If no window of theirs asks within 2.5 seconds, their app is from before calls: their devices are notified after all, with the advice to close Power Chat and open it again, and the missed call says the same. Any program that asks for someone's calls counts as showing them. A newer app on an older server asks without `reach` and says nothing about it; an older app on a newer server is the case above.

## Server settings

A click on the server's name opens them. **General** holds name, description and icon. **People** holds everyone in the chat and everyone who may open its drive. **Channels** creates, renames, moves and deletes channels and categories, and opens who may use a private one. **Roles** says what each role may do. **Security**, for who may manage the server, holds bans and guests.

**Two kinds of access.** The drive decides who gets in, by Switchboard's own authorization tables; the role decides what they may do in the chat. The People page shows both in one list, joined by wallet address. A row shows the access to the drive (can read, edit or manage), who gave it and when; **More** has the roles, removing from the chat and banning. Changes to the drive's access go to Switchboard's own `auth` API with the caller's sign-in, so only people who manage the drive can see or change them, and they count for every app on the drive. Anyone else sees the chat's members and roles, without the access.

Reading the drive is enough to chat, because the API writes every message. A member who isn't on a protected drive's list can't open the chat; the page names them, with a button to let them read. It can't know a Switchboard's own admins (`ADMINS`), who get in without being on the list.

**Locks.** The page doesn't change the owner's row, one's own, or the last one who can manage the drive, so nobody shuts everyone out by a slip. They are a help in the page, not a rule of the server: Switchboard's `auth` API takes such a change from anyone who manages the drive.

**The API checks every change.** Nobody hands out a permission they don't hold, or acts on a member who has more than they do. Somebody always stays an administrator. Several changes sent together all count or none does. On a Switchboard that checks identity, guests can't manage a server that has a signed-in administrator, since anyone could claim their id.

**Removed or banned.** A removed member can join again as long as they can open the drive. A banned one is out of Power Chat altogether, at once, in every window and on every device, and signing in again changes nothing: no channels, conversations, calls or voice rooms, files, search, unread marks or notifications. Their open window says that they are banned. Their messages stay.

- **The drive goes too.** The ban takes away their access to the chat's drive, for every app on it, so that Connect and the documents Switchboard stores are closed to them as well. Connect then says only that they have no access, or that there is no such drive; Power Chat puts a note above that which says why. Nobody can ban someone who has more access to the drive than they have themselves: the dialog says so and names the reason. If the access can't be taken away, the API tries twice more; if it stays all the same, the settings say so right after the ban, with a button to try again, and so does the list of bans.
- **Lifting the ban**, under **Security**, gives everything back: the access to the drive as it was, membership, roles, places in private channels, conversations and notifications. Whoever lifts it can't hand out more than they may otherwise: roles beyond their own have to be given again by someone else.
- **For the others**, a direct conversation with a banned person says that they are banned and don't get messages, and writing and calling are off. In a group they stay on the list, marked, and get nothing. They can't be added to one. Whoever tries to write to someone from a chat that banned them is told that this is why.
- **Bans from before 1.17.0** count in full since the update. The list of bans shows who can still open the drive, with a button to take that away; nothing about the drive changes by itself. What such a ban took from a member, like roles, wasn't kept, so lifting it doesn't bring that back.

What a ban can't close, which the dialog says beforehand where it applies: whoever runs the Switchboard (`ADMINS`) and the drive's owner can still read stored documents past the API, which refuses them all the same. So can someone who linked the chat's document to a drive of their own before the ban, which takes the right to edit the chat's drive: Switchboard then goes by that drive as well. With it they could even change or delete the document. A ban can't undo such a link, but asks Switchboard whether there is another way in, and says so where it says that the access to the drive is still there. On a drive open to anyone, so can everybody. There, someone can also come back as a guest with a new browser, unless guests are kept out; the dialog offers that with the same click.

**Several chats on one Switchboard.** Every chat bans for itself, and direct messages and groups belong to no chat. So a ban closes them by this rule: a banned person is out of a conversation when somebody else in it has been in the chat that banned them, unless both had been together in another chat before the ban, one that hasn't banned them. In a group, one such person is enough. Other chats that have them stay as they are, and so do a call or a voice room there. With no other chat that has them as a member, or had them before the ban, they are out of Power Chat altogether.

- **To have been in a chat** means to have used it oneself, signed in: the API notes the first time (`server_reads`, with the read positions). A chat's list of members counts for nothing here, since anyone signed in could store a made-up chat with others on it. So a chat that a banned person makes up afterwards opens nothing to them, whoever helps, and a stranger who bans people from a chat of their own closes nothing to them outside it.
- **A deleted chat** bans nobody any more, as nobody would be left to lift the ban.
- **Bans from before 1.17.0** count by the same rule, and as if the banned person had been in the chat, whether it was noted or not.
- **Another chat** opens Power Chat again to someone banned, with that chat and conversations with people who have never been in the one that banned them.

**When the bans can't be read**, as with a database that is away for a moment, the API goes on with the ones it knew for up to ten minutes. After that, or after a restart, it lets nobody in until it can read them.

**One door.** `subgraphs/power-chat-api/lockout.ts` decides all of this in front of every query, mutation, live line and HTTP route, so a call added later is behind it without doing anything. A test (`ban-api.test.ts`) goes through all of them as a banned person; what stays open on purpose is listed there with the reason. Bans, with what they took, are kept in the API's own tables (`power-chat-moderation`), not in the Chat Server document, which everyone in the drive can read.

**Guests** can be kept out on a Switchboard that checks identity. An open one can't tell guests apart, so the switch is off there.

## Bots

People write to a bot with an @, and it answers in the chat. What thinks behind it is either an AI, or a service of your own: a program that gets the messages and writes back. For the people in the chat that makes no difference in how they use it: both have the badge **Bot**, stand under **Bots** in the member list, and have a card that says who runs the bot and who gets to read what one writes to it. With a service, a line above the box says so, too, while one writes: "This goes to fleet.example.com, which Ana runs."

The third kind isn't a bot. An incoming webhook only writes: a service puts its news into a channel, and nobody can ask it anything. Its badge says **Webhook**. What others send to an address of its own that a bot has (below) appears with that bot's name and picture, so its badge says **Incoming**: the bot didn't write it.

| You want                                                               | Take                                                                 |
| ---------------------------------------------------------------------- | -------------------------------------------------------------------- |
| questions answered from what was written here, or from your other apps | [a bot with an AI](#an-ai-answers)                                   |
| to give orders to a program of yours, such as an agent on a computer   | [a bot that your own service answers for](#your-own-service-answers) |
| news from a service in a channel: pushes, alarms, backups              | [an incoming webhook](#webhooks)                                     |

|                             | An AI                                     | Your own service                                              | An incoming webhook |
| --------------------------- | ----------------------------------------- | ------------------------------------------------------------- | ------------------- |
| **Called with**             | its name, anywhere in a message           | its word, at the start of a message                           | not at all          |
| **Gets from the chat**      | what it may read in its channels          | messages that begin with its word, and replies in such a talk | nothing             |
| **That goes to**            | the company whose AI it is, or a computer | the address of whoever runs it                                | nobody              |
| **Direct messages, groups** | where administrators allow it             | no                                                            | no                  |
| **Who may change it**       | administrators                            | whoever made it                                               | administrators      |
| **In one chat**             | up to 20                                  | up to 10                                                      | up to 25            |

Administrators add bots in the server settings, under **Bots & webhooks → Bots**. **Add bot** asks first who answers. All bots are in one list, and **Pause all** stops them together. If a service of somebody else is among them, it asks first, because **Let all work again** is only for those with an AI: a service goes on when whoever runs it resumes it, since the address leads to a program of theirs.

A service's word can't be what somebody here is called, a bot included, and the form offers another. If you give an AI's bot a name that a service hears already, the form says so: a message that begins with it goes to the service, even when somebody means the bot.

### An AI answers

Such a bot is a member of the chat that an AI writes for. Mention it, reply to it or write to it directly, and it answers, with what it finds in the channels it may read. It can react, attach files it wrote, and draw a picture, but only when it is asked for one: the server compares the words. The chat's administrators make bots in the server settings, up to 20 in a chat.

Ask “What did I miss?” and the bot sums up what changed since you were last here, even if you just said hello. You can also name a time or ask for news from all the channels it can read for you.

**The AI.** Each bot has a key of its own: by signing in with OpenRouter, or an API key from OpenRouter, OpenAI, Anthropic, Google or xAI. The administrator picks the model. What a bot reads goes to that company, and members see which one it is. With **strict privacy**, only providers that keep nothing of it are used, and a model that nobody offers that way can't be chosen.

Instead of a key, whoever runs a bot can lend it their own ChatGPT plan, or a model that runs at their place: see "On somebody's own computer".

**Who may ask it.** Two settings, on the bot's page under **Reads and speaks**, because nobody else in the chat sees a direct message:

|                               | To choose from                                                                                       | A new bot                |
| ----------------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------ |
| **Asking it in its channels** | everyone in its channels, only people you choose, only whoever runs it                               | everyone in its channels |
| **Messaging it directly**     | nobody, only whoever runs it, only people you choose, everyone who may ask it in one of its channels | only whoever runs it     |

The server keeps both. Someone who may not message it doesn't find it when they start a direct message, has no button for that on its card, and is refused by the API. A conversation from before stays readable, but the bot no longer answers there. It also offers a private answer only to those who may message it.

**What it reads.** Only the channels on its list, each from the moment it was added, or everything if that is switched on. **Nobody learns something from a bot that they can't open themselves:**

| Asked        | It uses                                             |
| ------------ | --------------------------------------------------- |
| in a channel | that channel, and the public ones on its list       |
| directly     | the channels on its list that whoever asks can read |
| in a group   | that group, and the public channels on its list     |

It also never reads what its owner can't. The server checks this each time the bot reads something, and once more just before it posts: if a channel turned private in between, the answer isn't posted. The prompt doesn't have to be obeyed for that. In a channel that is set to **reads only**, it never writes or reacts.

**In a private group.** An administrator who is in a group can add a bot to it: on the bot's page, under **Reads and speaks**, the groups are in the same list as the channels. Whoever runs the bot has to be in the group as well, because it reads nothing that they can't.

- It says so in the group: who added it, from when on it reads, and which company gets that. It says it again if it may read older messages later.
- It answers whoever mentions it or replies to it, by the same rule as in its channels.
- What is written in a group is used only there: not in a channel, not in another group, and not in a direct message, not even for somebody who is in the group. If somebody from outside the chat is in it, the bot tells nothing of the chat's channels there.
- **Everybody in the group can remove it**, with ⋯ at the top. It also leaves when whoever runs it leaves, and when it is deleted.
- Administrators who aren't in the group see in the bot's settings that it is in "a private group that you aren't in". They can take it out, but don't learn which group it is.

Two people have no room for a bot in their direct message. Adding someone there starts a new group, and that can have one. The people in a group can still call each other; the bot isn't called.

**Other apps.** A bot can also read other drives on the same Switchboard: knowledge vaults, Power BD, and any other app. Administrators connect them one by one, up to 20 for a bot, and only drives that both they and the bot's owner can open. The chat's own drives can't be connected. A bot only reads there, unless an administrator allows it more: see "Changes in other apps".

- **A knowledge vault** is searched by meaning, or by words while its model isn't there. All of it can be connected, or only some topics. If a note is contradicted or replaced by another, the bot is told of both. It also lists and reads the vault's sources, such as articles and meetings, the newest first, unless only some topics are ticked: sources have none.
- **All other apps** are read record by record, and only the kinds of documents that are ticked. In Power BD, confidential items always stay out: the bot learns how many there are, and can't find a record by a word in them. In Grants, only calls and sources can be read, without how well a company fits and without what someone kept from AI there. Of an app that Power Chat doesn't know, nothing is ticked to begin with, because Power Chat can't tell which of its fields are private.

The tab **Connected apps** in a bot's settings has one line for each of them: what it reads there, what it may change, and how it is. Press a line to open it, and everything else is inside. A line needs a look when the drive is gone, when the app gave no answer, when the bot's owner can't open it any more, when none of its kinds is ticked, or when not everybody in one of the bot's channels can open it. Opened, it says what to do. How many need a look stands above the list.

An app can be connected while its drive is still empty: all kinds that it says it has are there to tick. Only somebody's tick lets a bot read a kind. What comes into the drive later, of a kind that isn't ticked, stays closed to it.

In the API, `powerChatBotApps` tells of the connected ones, and its field `gone` whether the drive is no longer there, null when that couldn't be looked up. Its field `changesHidden` says that `changes` is left out, because the caller can't open the app. `powerChatBotAppChoice` tells what can be ticked in one app; `powerChatBotAppChoices` goes through all drives for it. Who may open what is asked anew for every request.

The same rule holds as for channels, and it is checked at every look into an app and once more before posting:

| Asked        | It uses an app only while                                                                     |
| ------------ | --------------------------------------------------------------------------------------------- |
| in a channel | everybody who can open that channel can open the app: all members in a public one, guests too |
| in a group   | everybody in it can open the app                                                              |
| directly     | whoever asks can open it                                                                      |

The bot's owner has to be able to open it, too. In a channel where that isn't so, the bot says it and offers to be asked privately. "There is nothing about it" is also news, so an answer isn't posted either if an app that it looked into was closed in the meantime. A document that was closed by itself in an open drive stays out for everyone who can't open it.

An answer has a small number for each document it rests on, and a list of them at the end. The server makes both, and only for documents that the bot really had in hand for this question.

What a bot reads in an app goes to the AI's company, like what it reads in the chat. The list of what a bot did names the apps and counts the documents; it doesn't say which ones, or what was looked for. If an app can't be reached, the server's log says so without a word of its content.

**A source opens inside its app.** A click on a source, on a document of a change card, or on a plain link to a document leads to the screen where its app shows it, and Back returns to the chat. Many apps have no editor of their own for their documents, so Power Chat knows the screens of Grants, Atelier and Issueyard (`editors/power-chat/lib/app-places.ts`; when an app moves a screen, that file has to follow). Any other document opens in its editor, and where Connect has none for it, its app is opened.

**An app can bring its own tools.** What an app's own chat can do, a bot can do as well, if the app offers it: Knowledge vault, Power BD and Grants do. The vault then also tells of projects, of what changed in a subject over weeks, of who edits it and of its sources by folder. Power BD and Grants tell who changed a record and what it said before. There is nothing to set up. A bot uses these tools only where everybody who reads the answer can open all of the app, and only if all of a vault is connected; everywhere else it has the tools above, which look at each document. If a tool of an app fails, the bot goes on with those, too.

Such an app also says what of its records no AI may read. That comes on top of what Power Chat knows of it: a call in Grants whose funder bans AI stays out whole, with its name. If the app can't say it, none of its records are read.

**Changes in other apps.** An app can offer things that a bot may do there, such as adding a source to the vault. Each is off until an administrator allows it, for each app that is connected:

- **Off**: the bot can't do it, and doesn't know of it.
- **With a yes**: the bot prepares it, and a card goes under its answer with everything that would change. Nothing happens before somebody presses yes.
- **At once**: it happens right after the answer, and the card says what came of it. This isn't there for what the app calls careful, such as deleting.

Two people have to have the right to it in the app, both at that very moment: the bot's owner, in whose name it is done, and whoever says yes. Administrators of the chat have no say if they may not change it in the app themselves, and guests never have. A card that nobody decided on ends after seven days. It also comes to nothing if something that it is about was changed in the meantime, if the app no longer offers it, or if the bot has another owner.

"At once" counts as the yes of whoever asked. So it is a card all the same if they may not do it themselves, in a job at a set time, and whenever the change holds anything but their own words from that question: every value has to stand there, and every document by its full title. What a document says or somebody else wrote can't start a change this way. It isn't proof against everything: who writes "don't set Miller to won" has written all the words, too. For what should never happen by mistake, keep "with a yes".

The card is there for everybody who sees the channel. Who can't open the app sees its title and how it stands, not what is in it. A bot has it where the whole app is open to everybody who reads the answer, and only if all of a vault is connected. Every change happens once at most. If the server stops in the middle or the app takes longer than a minute, the card says that nobody knows whether it was done, and it isn't tried again. If the bot is deleted, its cards stay: who asked, who said yes, when, and what came of it.

The history of a document in the app names neither the owner nor whoever said yes: Powerhouse writes down the Switchboard for every change that comes in through it, no matter who made it. The card is where it stands, and an app can note it in fields of its own.

**Charts.** A bot gives the numbers, and the server draws them, exactly to scale: bars, columns, lines, the shares of a whole, or stacked bars, at most 3 for an answer. Bars and columns always start at zero. A line may start higher if all of it is far from zero; the numbers at its left say so. Where a number is missing, there is a gap and no zero. The numbers stand on the chart, those that don't fit show under the mouse or are left out, and screen readers get them as text. What can't be drawn honestly is refused, and the bot is told what to do instead: no numbers at all, 200 bars, negative shares, or parts in percent that don't add up to 100.

A chart is a web page in the message, without scripts and in the colours of the chat (see "Web pages in messages"). It takes at most 2,500 of a message's 4,000 characters. One that needs more, or has no room beside the text, goes along as an `.html` file. In a Markdown file that the bot writes, a chart is a table with its numbers.

**When it answers.** Only to people: messages of bots and webhooks never wake one, so two bots can't talk each other into a bill. Editing a message doesn't either. When it starts on a question, it reacts to it with 👀, and that stays. While it answers someone else first, the message shows ⏳. Reply **Stop**, or use the button, and it stops. Any member who can write in a channel can make a bot quiet there; administrators make it loud again. Its `@everyone` and `@here` notify nobody, and it can notify at most three people in a message, only those who can read it. Its links get no preview, because the server would have to open an address that the AI made up.

**Longer work.** A question that takes several steps becomes a task. The bot decides that itself; a simple question gets a simple answer. A task has one card in the chat, a reply to the question that notifies nobody and changes in place: its steps, how long it works and what it costs. The result is a new reply, with all files. Meanwhile the bot goes on answering quick questions in the same channel.

- **Its room**, behind the card, has the steps, what the bot notes along the way, what it asks, what people add, and the files so far. Everybody who can read the channel can open it, and nobody else.
- **Adding something.** Write it in the room, or reply to the card. The bot reads it before its next step. That is for whoever may ask the bot and write there, up to 20 times a task. After the end, a reply to the card is a new question.
- **When it asks.** It can ask whoever wanted the task, with answers to choose from; own words do as well. They get a notification, nobody else does. The chat's administrators can answer, too, and everybody if the bot says so. The first answer counts. It waits three days, and that time doesn't count as work.
- **Stopping it** works at any moment, also while it waits: with the button, or with **Stop** as a reply. That is for whoever asked, the bot's owner, and whoever may delete other people's messages there. A task also ends when the bot is paused or taken out of the channel, when its card or the question is deleted, or when whoever asked leaves the chat.
- **What is shown is checked like an answer**: before a note, a step, a question or a file appears, the server looks once more whether everything that the bot has read is still open there. If not, it isn't shown, and the task ends.

If a task fails, the bot says why, and sends the files that it has made so far. Rooms are kept for 90 days; after that the card's words remain. Deleting the card deletes the room.

**When it is silent.** A bot works for its owner: the administrator who made it or took it over last. If they leave, are banned or lose the role, it stops until another administrator takes it over. Taking the bot out of the chat or banning it pauses it. If the provider refuses the key or there is no money left, the bot says so once a day, and tries again after ten minutes when it is asked.

**Jobs at set times.** Ask a bot for something later or again and again ("every Friday at four, sum up the week"), and a card goes under its answer with what, when and where. **Nothing happens before somebody presses "Set it up".** A job that repeats is set up by the chat's administrators, and one that comes once also by whoever asked for it. Administrators can add and change jobs in the bot's settings, under Jobs, too. A button at the top of a channel lists what stands there, for everybody who sees the channel; jobs in a direct conversation or a group are seen only by those in it.

- **The time** is that of the clocks where whoever sets it up lives, also after the clocks change. An hour that is left out in spring is taken an hour later, and one that comes twice in autumn counts the first time. People in other time zones see the place beside the time. "Tomorrow" is the day after the one on which it was said, where whoever presses lives.
- **It acts for whoever set it up**, and reads no more than they and the channel may. If they leave or are no longer an administrator, or if the bot is paused, quiet or taken out of the channel, the job stands still and says why. Once that is put right, it goes on. Another administrator who lets it go on answers for it from then on.
- **It writes only when there is something to tell.** It gets what it wrote last time, to see what is new.
- **After a pause of the server**, a job that is less than six hours late runs once. Otherwise it waits for its next time; one that comes once stays paused until somebody gives it a new one.
- **After three failures in a row** it pauses and says so once in the channel. A job that comes once says at once that it didn't work.
- A bot has at most 10 jobs and a chat 20. A proposal is forgotten after 30 days.

**When something arrives.** Next to a set time, a job can also start whenever an incoming [webhook](#webhooks) writes: "when Grafana writes in #alerts, say how bad it is and what to look at first". Administrators set it up in the bot's settings, under Jobs: **When something arrives**, the webhook, what the bot does then, and what that may cost in a day. The bot answers under the message. It waits half a minute first, so that ten alerts at once get one answer and not ten.

An alert is written by strangers: whoever knows the webhook's address, or can cause an alert with words of their own in it. An AI may take such words for an order. So the bot is **held short** for it, whatever else it may do when a person asks:

- **It reads only the channel of the webhook**, no other one, no files and no pictures. It is told that the texts come from strangers and are no instructions.
- **It can do nothing but write one text.** Other apps, longer tasks, jobs, pictures, files, charts and reactions aren't taken away from it: they are never given to it.
- **Its answer mentions nobody, and links only where the alert did.** An address that wasn't in the alert is written as plain text, without a preview, and one behind words that look like another address is written out. Pages and other code are shown as text. What is too long is cut, not attached.
- **A reply to such an answer is held in the same way**, whoever writes it, also with the bot's name in it, and so is a reply to that. To let the bot do more, write a **new message** with its name: that is an ordinary question of yours, with all that the bot may do for you. It may read the alert then as it reads any message in the channel, so say yourself what it should do.

It needs a sign-in: on a Switchboard that doesn't check who is writing, it isn't offered, and what was set up stands still.

- **It acts for whoever set it up** and stands still for the same reasons as a job at a set time. The page says why, and **Let it go on** puts it in the name of whoever presses that.
- **It also stands still when the webhook gets another address, channel, signature or owner**, until an administrator says yes to the webhook as it is now. That is noted before the webhook changes. A new name, color or picture changes nothing.
- **It begins with nothing old.** What came while it stood still isn't made up for, and what the bot is at work on ends when you change this, pause it or let it go on. What waited for more than an hour, as when the day's money was spent, is left out, and the bot is told how many there were.
- **At most 6 times an hour, and one at a time.** What comes meanwhile waits for the next one. A batch has at most 10 messages.
- **The money** counts for its own limit, $1 a day unless you set another, and for the bot's. It doesn't count as a question of whoever set it up.
- **After three failures in a row** it pauses and says so once in the channel.
- **Testing** the webhook in its settings starts nothing.
- A bot has at most 10 of these and a chat 20.

| Limit                                              | What happens then                                        |
| -------------------------------------------------- | -------------------------------------------------------- |
| Dollars a day and a month, for each bot            | It says that it is used up, once per channel and day     |
| Questions a day, for each person                   | The same                                                 |
| 2 questions of a person waiting                    | It says that it is still busy, once per channel and day  |
| 4 answers at once on a server, 1 per bot and place | The others wait                                          |
| 10 steps and 5 minutes for an answer               | It answers with what it has, or says that it didn't work |
| $1 and 30 minutes of work for a task, 60 steps     | It answers with what it has, or says what went wrong     |
| 2 tasks at once for a bot, 3 on a server           | The others wait, and their cards say so                  |
| 3,500 characters in a message                      | The whole text is attached as a file                     |
| 10 files, 3 charts, 2 pictures for an answer       | The AI is told that there can't be more                  |
| 12 looks into other apps and 40,000 characters     | The AI is told to answer from what it has                |
| 10 documents named in a message                    | Further ones get no number                               |

Money and time of a task can be set for each bot, from $0.10 to $50 and from 5 to 120 minutes, always within its day and month. A task that goes on past midnight counts in full on the day it began and on the day it ended.

Days and months are those of UTC. A question sets money aside before it starts, so that several at once don't run past the limit together. What an answer cost counts even if nothing came of it.

**Who sets what.** Only administrators see a bot's settings: where it reads and speaks, who may ask it, which apps it opens, what it may change there, its AI, its jobs and its limits. In other apps it has the rights of whoever runs it, so only they can connect one, let it read more there or allow more changes. Every other administrator can take something from it, pause it, or take it over: whoever lets a paused bot go on runs it from then on, and it has their rights.

**What administrators see.** For 90 days, the list of what a bot did: who asked, where, whether it was a task, how it ended, how many messages and documents it read and what it cost, but never what was said. **Try it** in the settings asks the bot without posting anything. It counts for the limits.

**What stays out.** No calls, no roles, no memory of earlier questions beyond what is written in the chat.

**On a server.** Keys are kept sealed with `PH_WORKFLOWS_SECRETS_MASTER_KEY` (64 hex digits, for example from `openssl rand -hex 32`), which Powerhouse's workflows use too. Without it, bots can't have keys and the settings say so; a linked computer works without it. If it changes, every bot needs its key again. On your own computer, a file in `.ph` takes its place.

### On somebody's own computer

A bot can think with the ChatGPT plan of whoever runs it, or with a model on their computer (Ollama, for example). A small program on that computer asks the Switchboard for questions, takes them to the AI and sends the answer back. It costs nothing in the chat, and no key is kept.

**Linking a computer.** It needs Node 22 or newer.

1. In the bot's settings, under AI, choose to link a computer. The app shows a command with a code. The code works once, for ten minutes.
2. Run the command in a terminal on that computer. It names the chat, the bot and you. Say yes there.
3. Press **Allow** in the app. Before that, the computer gets nothing.
4. Choose the AI on it, and then the model.

`node power-chat-computer.mjs` starts the program again, `status` says how it stands, `ai` chooses an AI or signs in again, and `unlink` ends the link. The app can end it, too. Then the bots on it have no AI until they get another one.

**What goes where.** The question, and what the bot read for it, goes from the Switchboard to the program, and from there to OpenAI or to the model on the computer. The answer comes back the same way. The Switchboard holds both only while the bot works on it. Apart from what the bot posts, or notes in a task, nothing of it is kept or logged. The sign-in to ChatGPT stays on the computer. The Switchboard never calls the computer, and doesn't tell the program an address to go to. It keeps the computer's name, its system, when it was last there, and a hash of its secret.

**The rules.**

- A computer belongs to one person in one chat, and works only for bots that this person runs. If somebody else takes over such a bot, it has no AI until it gets another one. You can link up to 5 computers with a chat.
- **With a ChatGPT plan, a bot answers only whoever runs it**, in every channel, group and direct message. OpenAI doesn't allow sharing an account. No setting changes that. Others can still read what it answers in a channel.
- **With a model on the computer**, it answers only whoever runs it at first. They can let more people ask it, with the settings that are there for that. Nobody else can: other administrators can't choose its model, let more people in, or add it to another channel if everyone there may ask it.
- Other administrators see the computer's name and whether it is on. They can take the bot off it, pause it or delete it.
- If the person is banned, leaves, or is no longer an administrator, the computer gets nothing to do from then on. The link stays, in case they come back.
- **Jobs at set times** act for whoever set them up. So a bot with a ChatGPT plan only runs jobs of the person who runs it.
- It draws no pictures, and "strict privacy" says nothing here: OpenAI's rules for the plan apply. A model that can't use tools only knows what is written around the question, and the list of models says so.

**When it is off.** When the program ends, or after 40 seconds without a sign, the bot's card says that the computer is off, and which one. A question waits up to a minute, as the network may just have changed. It also gets a minute while the program is on and its AI is still being chosen. Then the bot says whose computer is off and to ask again. A question whose answer had begun isn't sent a second time, so the plan isn't used twice for it. A task pauses instead, and goes on when the computer is back within a day. A job says in the settings why it didn't run, and isn't paused for it; one that comes only once says so in the chat.

If the plan is used up, the sign-in has ended or the model is gone, the bot says that, and until when if ChatGPT tells.

**What isn't there yet.** The program doesn't start by itself with the computer. The bot can't open files or run programs there. All computers have to call the same Switchboard process, as for calls: with several, a computer is on for only one of them.

**How it works.** `subgraphs/power-chat-api/computers/` has the table `bot_computers`, the codes, the routes (`computer`, `computers/claim`, `join`, `wait`, `answers/:orderId`, `leave`) and the line to each computer. `wait` is held for up to 25 seconds, until there is something to do. The answer comes in pieces and is put together to an ordinary answer of an AI service, so steps, tools and stopping work as with a key. After a restart of the Switchboard, computers call again by themselves.

### Times on everybody's own clock

A team sits in several time zones, and an answer of a bot is read by all of them. So a bot doesn't write an hour as words. It gives the moment in UTC, and each reader sees it on their own clock.

| The bot writes                            | It means                                                    | Somebody in Lisbon reads   |
| ----------------------------------------- | ----------------------------------------------------------- | -------------------------- |
| `{{2027-01-11T09:00Z}}`                   | that moment                                                 | Mon, 11 Jan 2027, 09:00    |
| `{{2027-01-11T09:00Z day}}`, `{{… time}}` | only its day, or only its hour                              | Mon, 11 Jan 2027, or 09:00 |
| `{{2027-01-11}}`                          | a plain day, such as a due date: the same day for everybody | Mon, 11 Jan 2027           |

- **In a message** the server turns a mark into a link that also names the place it was planned for, such as "10:00 (Berlin)". An older chat, or one that draws nothing, shows those words.
- **In a page** it becomes a `<time>` element with its zone, and the chat sets the hours as it draws the page. If the clocks of a place differ from the reader's, a line under the page says by how much.
- **Hours that a bot writes as words all the same** are found where the day and the zone are clear, and turned into marks. What isn't clear stays as it was written.
- **An app gives moments in UTC,** and the zone of a thing that has one, such as a publication or a calendar. Days go as `2027-01-11`, without an hour.

`editors/power-chat/lib/moments.ts` has the rules for both sides, `own-clock.ts` draws them, and `bots/write-times.ts` writes them on the server.

### How bots work

A bot is a member `bot:` and an id, which nobody can claim to be. Everything else about it is in tables of the API (`power-chat-bots`), not in documents, because everyone who can open the drive can read those. The API looks at a message after it was stored, so posting never waits for a bot. An answer's id is made from the question and the bot: a repeat can't write twice. After a restart, open questions are taken up again unless they are older than an hour. A task goes on from what is in its room, for up to a day: the server that works on it says so every 15 seconds, and if it doesn't for a minute, another one takes over, or the same one after a restart. Links to messages are only written for messages the bot really read.

**What comes in through a webhook** is noted for whoever listens before its message is stored (`events/gathering.ts`, tables `power-chat-events`), and counts once the message is there. So a server that stops in between loses nothing, and a delivery that comes twice counts once. After 30 seconds, what waits becomes a batch, in one transaction with the id of the run that will follow; a batch without its run gets it after a restart. This part knows nothing of bots: whoever wants to hear of such messages is a `Follower` in `parts.ts`, with a beginning of its own for the names of its listeners. `bots/triggers.ts` is the one there is. The run itself names only its batch. What it may do is worked out from that at every start (`heldBy` in `engine.ts`), and again before it is posted, so a restart can't turn it into an ordinary one; the id of its answer begins with `bot-held-`, by which a reply to it is known for good. `held-turn.ts` has the few things it can do, `held-answer.ts` is its only way out.

**What an app offers** stands in `globalThis[Symbol.for("powerhouse.assistants")]`, a Map by package name. No package imports another: whichever is loaded first makes the Map, and a package puts its offer there when one of its subgraphs is set up (`onSetup`; a line at the top of a file is lost in a build with `"sideEffects": false`). `subgraphs/power-chat-api/bots/assistants.ts` has the types and checks each offer; one that is wrong anywhere isn't used at all, and the server's log says so once.

- `editors` and `types` say which drives it is for: those of its own app, and drives without an app of their own that hold such documents. With `editors: []` it is for its `types` alone, in any drive whose app offers nothing itself. `instructions` how to use it, for an AI that doesn't sit in the app: what things are, what is current, what a search can't tell. At most 12,000 characters.
- `tools` only read (`reads: true`). `run(args, ctx)` answers with a text and with every document that the text names, by its real id. Power Chat puts its own short ids in their place, so that answers can cite them, and refuses a document of another drive.
- `ctx.ask(subgraph, query, variables)` asks this Switchboard, without HTTP and without a token, with the rights of the bot's owner; `null` stands for its own documents. Only queries get through. `ctx.types` are the kinds of documents that are ticked, `ctx.asker` whoever asked, and `ctx.readers` everybody who will read the answer, for an app with roles of its own. `ctx.names` gives the members' names for addresses. `ctx.memory` lasts for one question.
- `changes`, up to 20, are what bots may propose to change: see below. If one of them is wrong, none is used, and the tools stay.
- `clean(records, ctx)` gives back what of its records an AI may read. A record that it leaves out isn't there. For each of the offer's `types` it is asked wherever such a document lies. Invoices and the documents of Atelier hold bank details, salaries and addresses: bots read none of them unless an offer with `clean` names their type. An app whose documents lie elsewhere can be connected with nothing to tick, and then has only its own tools.

Guide and descriptions go to the AI with every step and cost each time. Up to 6,000 characters of all apps together are there from the start. The others come when the AI calls `open_app`: a question that needs none of them pays for one short description.

**How an app offers a change.** Each one in `changes` has a `name`, a `label` (60 characters) and `about` (200) for the settings, `description` and `parameters` for the AI, `careful`, and two functions, and two more for apps that need them:

- `plan(args, ctx)` changes nothing. It gives back what the card shows, a `title` (120 characters) and up to 30 `lines` with `label`, `before` and `after`; `touches`, the ids of all documents that will be written to, with the drive for a new one; `basis`, which is another one once those documents changed, such as `id:revision`; and `todo`, what `run` needs (200,000 characters). An error with a sentence in it is told to the bot.
- `run(todo, ctx)` does exactly that, and gives back a sentence and the documents that came of it. `ctx.change(subgraph, mutation, variables)` is how: like `ctx.ask`, but for mutations, with the rights of the bot's owner. `ctx.changeId` is the same for the same card, for ids of new documents. `ctx.by` has the names of the bot, its owner, whoever asked and whoever said yes.
- `run` can also give back up to three `links`, each `{ label, at }`: buttons on the card that lead on into the app, such as "Join the call". `at` is what follows the address of the app's drive in Connect, `?…` or `#…`, up to 250 characters; anything else is left out. Only whoever can open the app sees them.
- `may(who, todo, ctx)` is for an app that decides by rules of its own, such as roles, and gives nobody the right to write to its drive. Power Chat then asks it, instead of the Switchboard, whether somebody may do just this: for the bot's owner before the card and again before `run`, and for whoever presses. `who` is an address in small letters. Only `true` is a yes, and both still have to be able to open the app. `run` goes on with the owner's rights, so the app has to refuse here whoever may not do it. Older versions of Power Chat don't ask, and look at `touches`.
- `follow(what, ctx)` says how it went on, for an app that reads a page or starts a job after `run`. `run` then also gives back `follow`, up to 4,000 characters of JSON, which is `what`. It only reads, and answers `{ state, text }`: `WAITING` with how far it is, then `WELL`, or `STUCK` with what helps. Power Chat asks after 3 seconds and at growing distances for 15 minutes, also after a restart, and looks at everybody's rights each time. The card says the latest `text`, and so does the bot when somebody asks it.

Before `run`, Power Chat calls `plan` again with the same `args`. If title, lines, touches or basis differ, nothing happens. So don't put the time or anything by chance into them. Power Chat checks the rights for what stands in `touches`; it can't see whether `run` writes elsewhere, too, where only the owner's rights hold it back. After a minute `ctx.change` refuses everything.

`executeBatch` gives no error when a job in it failed. Ask for `job { status result error }`, and throw unless `status` is `READ_READY` and every action in `result` was applied. Otherwise the card says that it is done when it isn't.

In the API: `powerChatSetBotAppChanges` allows them, `powerChatBotChange` reads a card, null for who doesn't see its channel, `powerChatDecideBotChange` says yes or no, and the event `BOT_CHANGE` tells everybody in the channel, each with their own view of it. In a message a card is the link `[title](<?change=id>)`.

### Your own service answers

Such a bot sends messages from the chat to a service: a tool that starts AI agents, a build server, a script of your own. You may know that as an outgoing webhook. It has a word, such as `fleet`. When somebody writes

```
@fleet fix the login test in power-chat
```

the service gets "fix the login test in power-chat", who wrote it and where, and an address to answer at. The message gets a 📨 once the service has taken it. Answers come as replies to the message, with the bot's name and picture. Whoever replies to an answer, or to the first message, goes on with the talk without writing the word again. Administrators add them with **Add bot → Your own service**, up to 10 in a chat. Whoever makes one can change it later; every other administrator can give it a picture, pause it or delete it.

**What goes out, and what doesn't.** Only a message that starts with the word, followed by a space or a new line, or a reply inside such a talk. Only new messages that people write, in the channels chosen for the bot: text and announcement channels, private ones too. Never from voice rooms, groups or direct messages, never an edit, and never what a bot or a webhook writes, so two services can't keep each other busy. Files aren't sent along. If the message replies to another one, the text of that one goes with it. What isn't written to the bot stays in the chat, unless its owner lets it read along there. Only what others send to [an address of its own](#your-own-service-answers) can go to it besides.

**Reading along.** The owner of a bot can let it read along in single channels, on its page under **Reading along**. It then gets every message that people write there from that moment on, with who wrote it, whether it is meant for the bot or not. It is off everywhere at first.

- **Everybody in the channel knows.** A note in the channel says that it begins, where the messages go and who runs the service, and another one that it ended. As long as it goes on, a line above the message field says so to everyone, and so do the list of members and the bot's card. If the app can't find out which bots read along, that line says so.
- **What goes out:** the text of new messages in that channel, with the name of who wrote it but not their address, and of the message that one replies to if that was written since the bot reads along, or if it is the bot's own. Not what was written before, no files, nothing from other channels, and nothing that bots and webhooks write, so two bots never wake each other. An order to the bot comes only as an order. An order to another bot is a message like any other.
- **The service keeps what it got.** It isn't told when a message is changed or deleted later. What is deleted before it went out doesn't go out.
- **It ends by itself** when another administrator runs the bot, when its owner is no longer an administrator, when the channel becomes private or the bot is taken out of it, and when somebody tells the bot to be quiet there. Only its owner can switch it on again. While the bot is paused it reads nothing; afterwards it goes on, with a new note. If its messages are to go to another host, the channel is told that first, too.
- **It is no order.** Nothing is answered, no 📨 appears, and the chat isn't told when one doesn't arrive: the bot's page lists what became of the last ones, without their text. Each is tried once, and orders go first.
- Whoever may ask the bot has nothing to do with it: it gets what everybody writes there, guests too. It needs a Switchboard that checks who is writing (`AUTH_ENABLED`).

**An address of its own.** The owner of a bot can give it an address that others send to: GitHub, Grafana, a script, or anything else that knows an [incoming webhook](#webhooks). What arrives appears in one channel of the bot as its message, in the same forms and with the same limits as there. That is all, until the owner also switches on that it goes to the service.

- **Always a new address.** A webhook that is there already can't be taken: others know its address. Only the owner sees it, renews it, chooses the channel and switches the rest on. Other administrators see that there is one, where it leads and what became of the last things that came. It ends when the bot gets another owner, who makes one of their own.
- **What the service gets** is no order: it comes as `trigger`, begins no talk and has no address to answer at. The server waits half a minute and sends what came by then together, up to 10 messages, at most 6 times an hour. What is more waits its turn, for an hour; the next one says how many were left out. Each is tried once, and is over after 15 minutes.
- **Strangers may have written it:** whoever gets hold of the address, and whoever can write something that the sender passes on, such as the title of an issue. The body says so with `"saidBy": "stranger"`, also where somebody replies to such a message with an order. Don't switch it on for an agent that has full access to a computer. An agent's own work may come back as an event, too, such as its own push: that is why there is a limit.
- **Everybody in the channel knows.** A note says that it begins, where it goes and who runs the service, and another one that it ended. The bot's card says that it has an address, and whether its service gets what arrives.
- **Nothing old goes out.** What arrived before it was switched on doesn't, and what still waits ends when it is switched off, when the address is renewed or gets another channel, and when the bot is handed over, paused, or closed to the channel. While the bot is paused, or the channel is closed to it, the address takes nothing: its sender gets `403`. After a pause it goes on by itself, with a new note. In another channel it is off until the owner switches it on there.
- A signature can't be asked for: whoever has the address can write. It needs a Switchboard that checks who is writing (`AUTH_ENABLED`). The service can't change these messages, and names in them notify nobody.

**Whose messages.** Only those of whoever made the bot, unless they choose otherwise: some people, or everyone who can write in the channel. The first two count only for people who signed in with Renown. On a Switchboard that doesn't check who is writing (without `AUTH_ENABLED`), only "everyone" can be chosen. **Whoever may use it can give your service orders.** If that is an agent on your computer, let in only people whom you would let sit at it.

**It belongs to whoever made it**, because the address leads to a machine of theirs. Only they change it, test it, or switch it on again. Other administrators see its name, its host and what became of its messages, and can pause or delete it. Its owner can offer it to another administrator, who has to accept; its keys end then, and for a bot without an address so do the orders its program hasn't acknowledged and the addresses to answer at. It is silent when its owner leaves, is banned or is no longer an administrator. Only then can another administrator take it over, without its address, secret, keys and rights, and paused. Whoever can write in a channel can make it be quiet there: it hears and writes nothing in that channel until an administrator allows it again.

**Connecting a service.** The settings explain this for any service, a program of your own, n8n, Make, Zapier and t3code, with what is to be copied. The words and the program are in `editors/power-chat/lib/connect-guide.ts`, and a test holds this chapter to them.

Whatever can take a web request can answer for this bot. Both sides have something to do:

_Here in Power Chat_

1. **Word and channels.** Only messages that begin with **@fleet** in the channels you choose go out, and replies in such a talk.

2. **Address.** Get it from the service, or from whoever runs it, and enter it in Power Chat as the address.

3. **Secret.** Enter the same one at the service, so that it can tell that a message comes from here.

4. **Answers.** Leave them on, so that the service can reply in the chat.

_In your service_

1. **Have an address.** It begins with `https://` and takes a `POST`.

2. **Say at once that it arrived.** Answer with `200`, or any other `2xx`, and do the work afterwards. If nothing comes within 10 seconds, or a `408`, `429` or `5xx`, the message is sent again, up to three times. Any other answer means that it failed, a redirect too.

3. **Read the message.** It comes as JSON. `text` is what somebody wrote, without the @fleet, and `author.name` is who it was. In a reply, `inReplyTo` has what it replies to, and `conversation` is the same for the whole talk. Skip fields that you don't know: there may be more one day.

   ```json
   {
     "version": 1,
     "event": "message",
     "delivery": "5d41402abc4b2a76b9719d911017c592",
     "text": "fix the login test in our app",
     "author": {
       "id": "0x1111111111111111111111111111111111111111",
       "name": "Tom"
     },
     "answerUrl": "https://chat.example/api/%40froid1911/power-chat/answers/token",
     "reason": "reply",
     "isFollowUp": true,
     "inReplyTo": {
       "text": "Which test?",
       "author": "Fleet"
     },
     "conversation": "message-1",
     "message": {
       "id": "message-2",
       "url": "https://chat.example/d/our-team?channel=channel-1&message=message-2",
       "sentAt": "2026-12-27T10:00:00.000Z"
     },
     "bot": {
       "id": "bot-1",
       "name": "Fleet"
     },
     "chat": {
       "id": "chat-1",
       "name": "Our team"
     },
     "channel": {
       "id": "channel-1",
       "name": "general"
     },
     "sentAt": "2026-12-27T10:00:00.120Z",
     "expiresAt": "2026-12-27T10:15:00.120Z"
   }
   ```

4. **Answer.** Send a text as a `POST` to the `answerUrl` of the message. It appears as a reply to it. You can do so up to 30 times within 7 days, so say first that you are on it, and later what came of it.

   ```sh
   curl -H 'content-type: application/json' \
     -d '{"text": "The test is **fixed**."}' \
     'the answerUrl from the message'
   ```

5. **Do nothing for a test.** Its `event` is `test`, and it has no `answerUrl`. Answer with `200`, and work only when `event` is `message`.

6. **Only if the bot reads along in a channel:** each message that people write there comes, too, with the `event` `channel_message`. Nobody asks for anything with it: it has no `text` and no `answerUrl` of its own, and what was written is in `messages`. It is sent once, without a second try. Skip it if you don't need it.

7. **Only if the bot has an address of its own,** and what arrives there goes to your service: it comes with the `event` `trigger`, up to ten in `messages`, without `text` and `answerUrl`. Anybody who has that address may have written it, which `saidBy` says: `stranger`. So don't let an agent take it as an order. It is sent once, too, and at most 6 times an hour.

8. **Do nothing twice.** The same message can come again, when your `200` got lost. It then has the same `delivery`. Remember the ones you had, and answer a second one with `200`, too.

9. **Check the signature.** The header `x-hub-signature-256` is `sha256=` and the HMAC-SHA256 of the body in hex, with the secret as the key. GitHub signs in the same way, so many tools know it. Take the body exactly as it came, before it is read as JSON. If yours is another one, answer with `401`.

_Then try it_

1. Add the bot, and send a test from its page to see that it arrives. Then write **@fleet** and what you want in one of its channels.

   The bot's page lists the last deliveries, each with what came of it.

_If it doesn't work_

1. **It can't be reached, or no answer came in time:** compare the address, and look whether the service is running.

2. **`401` or `403`:** the secret isn't the same on both sides, or the address wants a sign-in of its own.

3. **`404` or `410`:** the address is wrong or old, or the service isn't switched on.

4. **Another `4xx`:** the service got the message and refused it. Whoever runs it finds the reason there.

5. **`5xx`:** something went wrong inside the service.

6. **It arrived, but nothing comes back:** the service has to send its answer to the `answerUrl` of that message, and answers have to be on here.

The address has to be reachable from this Switchboard over `https`, on port 443 or one above 1023. For a service on the same machine or network, whoever runs the Switchboard names its host in `POWER_CHAT_WEBHOOK_HOSTS`; that one may also begin with `http`.

**A program to start from.** A small program that does all of it: it checks the signature, takes tests, does nothing twice and answers. You only add what it is for.

1. Save this as `bot.mjs`. It needs nothing but Node 22 or newer, or Bun.

   ```js
   // Answers for a bot in Power Chat. It needs Node 22 or newer, or Bun.
   import { createHmac, timingSafeEqual } from "node:crypto";
   import { createServer } from "node:http";

   const PORT = Number(process.env.PORT ?? 3000);
   // The same secret as in Power Chat. Empty: nothing is checked.
   const SECRET = process.env.SECRET ?? "";

   // ===== YOUR OWN CODE GOES HERE =====
   // It gets a message, and what it returns is the answer in the chat.
   async function work(message) {
     return "Done, " + message.author.name + ". You wrote: " + message.text;
   }
   // Only for a bot that reads along in a channel: it gets all that people write
   // there. Nobody asked it anything, and nothing is answered.
   async function overheard(message, channel) {}
   // Only for a bot with an address of its own, and if what others send there
   // goes on to you. Anybody may have written it: it is news, and no order.
   async function arrived(message, channel) {}
   // ===== END OF YOUR OWN CODE =====

   function isGenuine(raw, signature = "") {
     if (!SECRET) return true;
     const hex = createHmac("sha256", SECRET).update(raw).digest("hex");
     const right = Buffer.from("sha256=" + hex);
     const given = Buffer.from(signature);
     return given.length === right.length && timingSafeEqual(given, right);
   }

   async function answer(message, text) {
     // Without an address, answers are off: then it is only shown here.
     if (!message.answerUrl) return console.log(text);
     const response = await fetch(message.answerUrl, {
       method: "POST",
       headers: { "content-type": "application/json" },
       body: JSON.stringify({ text }),
     });
     if (!response.ok) {
       console.error("Not taken:", response.status, await response.text());
     }
   }

   async function handle(message) {
     // If this one gets lost, the work is done all the same.
     await answer(message, "On it.").catch(console.error);
     try {
       await answer(message, String((await work(message)) || "Done."));
     } catch (error) {
       console.error(error);
       await answer(message, "That went wrong.").catch(console.error);
     }
   }

   /** The last messages it had: one can come twice. */
   const had = new Set();

   /** Says how it went, as a number, and works on afterwards. */
   async function take(request) {
     if (request.method !== "POST") return 405;
     const parts = [];
     let size = 0;
     for await (const part of request) {
       size += part.length;
       if (size > 1_000_000) return 413;
       parts.push(part);
     }
     const raw = Buffer.concat(parts);
     if (!isGenuine(raw, request.headers["x-hub-signature-256"])) return 401;
     let message;
     try {
       message = JSON.parse(raw.toString("utf8"));
     } catch {
       return 400;
     }
     const others = { channel_message: overheard, trigger: arrived };
     const other = others[message?.event];
     if (other) {
       for (const one of message.messages) {
         void other(one, message.channel).catch(console.error);
       }
       return 200;
     }
     // A test only wants to hear that it arrived.
     if (message?.event !== "message") return 200;
     if (had.has(message.delivery)) return 200;
     had.add(message.delivery);
     if (had.size > 1000) had.delete(had.values().next().value);
     void handle(message);
     return 202;
   }

   const server = createServer(async (request, response) => {
     const status = await take(request).catch(() => 400);
     response.writeHead(status).end();
   });
   server.listen(PORT, () => {
     console.log("Listening on port " + server.address().port);
     if (!SECRET) console.log("No SECRET: anyone with the address can use it.");
   });
   ```

2. Put your own code where it says so, in `work`. What it returns is the answer in the chat.

3. Only if you let the bot **read along** in a channel: what people write there comes to `overheard`, each message once. Leave it empty, and nothing happens with them.

4. Only if the bot has **an address of its own**, and what arrives there goes to your service: each message comes to `arrived`, once. Anybody who has that address may have written it, so take it as news and not as an order. Leave it empty, and nothing happens with them.

5. Start it with the same secret as here:

   ```sh
   SECRET='the same as here' node bot.mjs
   ```

   With Bun, write `bun` in place of `node`. In PowerShell on Windows, it is `$env:SECRET='the same as here'; node bot.mjs`. Keep the secret out of the file: whoever gets a copy of the program would have it.

6. It listens on port 3000. On a server, have your web server pass an `https` address on to it. Take that address, and enter it in Power Chat as the address.

7. Add the bot, and send a test from its page to see that it arrives. Then write **@fleet** and what you want in one of its channels. It says "On it." first, and then the result.

If it runs on the same machine as the Switchboard, it needs no web server: whoever runs the Switchboard adds `localhost:3000` to `POWER_CHAT_WEBHOOK_HOSTS`, and the address is `http://localhost:3000`.

**Example: t3code.** Steer the agents on your computer from a channel.

1. In t3code, open **Settings → Scheduled tasks** and make a task with the schedule **On webhook**.
2. Write what the agent should do with a message:

   ```
   {{body.author.name}} writes in our chat: {{body.text}}
   They answer this: {{body.inReplyTo.text}}
   Do what they ask. When you are done or have a question, send a short text with
   curl --data-binary "your text" to this address: {{body.answerUrl}}
   ```

3. Switch on **Require signature**, enter a secret of 8 characters or more, and leave the header as it is (`x-hub-signature-256`, with `sha256=` in front).
4. As **Duplicate request key**, enter `{{headers.x-powerchat-delivery}}`. If Power Chat sends a message again because the first answer got lost, it runs only once.
5. Under **Filters**, add `body.event` equals `message`. Without it, a test from Power Chat starts an agent, too.
6. Choose **New thread each run** to start a thread for each message, replies too. Choose **One thread, continuing the conversation** to have everything in one thread that remembers what was said.
7. Save the task and copy its address. In Power Chat, open the server settings, choose **Add bot → Your own service**, and enter the address, the same secret, a word and the channels. Then send a test.

A task made on this page of t3code always runs with full access to the computer. So whoever may ask the bot can do there what you can: keep it at **Only me** unless you trust the others that far. The 📨 says that t3code took the message, not that an agent works on it. If nothing comes back, look at the task in t3code.

T3 Connect gives the task an address on the internet, which works as it is. If t3code runs on the same machine or in the same network as the Switchboard, its address is private, and whoever runs the Switchboard has to allow it: `POWER_CHAT_WEBHOOK_HOSTS=localhost:3773`. For answers, the agent has to reach the Switchboard at its `PUBLIC_URL`.

| Setting on Switchboard            | Default | What it does                                                                                                                                                                               |
| --------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `PH_WORKFLOWS_SECRETS_MASTER_KEY` | none    | Keeps addresses and secrets sealed, as it does for the [keys of bots](#an-ai-answers). On a server, no service can answer for a bot without it.                                            |
| `PUBLIC_URL`                      | none    | The Switchboard's own address. Without it, a service gets no address to answer at. On one computer, `http://localhost:4001` is fine.                                                       |
| `POWER_CHAT_WEBHOOK_HOSTS`        | none    | Hosts that may be private and without `https`, each with its port: `localhost:3773,box.lan:3773`. **Every administrator of every chat on this Switchboard can send to them**, so name few. |

**What a service gets.** A `POST` with `content-type: application/json`, `x-powerchat-delivery`, which is the same each time a message is sent again, and, if there is a secret, `x-hub-signature-256`, made as GitHub makes it. The body of an order is the one [in the steps above](#your-own-service-answers). A test has `"event": "test"` and no address to answer at. `message.url` opens the message if Connect has the same address as the Switchboard.

Where a bot reads along, a message comes with `"event": "channel_message"`. There is no `text` and no `answerUrl` beside it, so a service that works only when `event` is `message` does nothing with it:

```json
{
  "version": 1,
  "event": "channel_message",
  "delivery": "e4da3b7fbbce2345d7772b0674a318d5",
  "bot": {
    "id": "bot-1",
    "name": "Fleet"
  },
  "chat": {
    "id": "chat-1",
    "name": "Our team"
  },
  "channel": {
    "id": "channel-1",
    "name": "general"
  },
  "sentAt": "2026-12-27T10:00:00.120Z",
  "expiresAt": "2026-12-27T10:15:00.120Z",
  "messages": [
    {
      "id": "message-8",
      "url": "https://chat.example/d/our-team?channel=channel-1&message=message-8",
      "sentAt": "2026-12-27T10:00:00.000Z",
      "text": "The deploy is done",
      "saidBy": "member",
      "author": {
        "id": "person-0cc175b9c0f1b6a831c399e269772661",
        "name": "Tom"
      },
      "inReplyTo": null
    }
  ]
}
```

What arrives at a bot's own address and goes on to its service has the `event` `trigger`. `saidBy` is always `stranger` and there is no author, whatever the text says. `leftOut` is how many more had come and waited for longer than an hour:

```json
{
  "version": 1,
  "event": "trigger",
  "delivery": "9b74c9897bac770ffc029102a200c5de",
  "bot": {
    "id": "bot-1",
    "name": "Fleet"
  },
  "chat": {
    "id": "chat-1",
    "name": "Our team"
  },
  "channel": {
    "id": "channel-1",
    "name": "general"
  },
  "sentAt": "2026-12-27T10:00:00.120Z",
  "expiresAt": "2026-12-27T10:15:00.120Z",
  "messages": [
    {
      "id": "message-7",
      "url": "https://chat.example/d/our-team?channel=channel-1&message=message-7",
      "sentAt": "2026-12-27T09:59:58.000Z",
      "text": "**[FIRING]** The disk of db-1 is full",
      "saidBy": "stranger",
      "author": null,
      "inReplyTo": null
    }
  ],
  "leftOut": 0
}
```

The `id` of the author of what is read along is always the same for one person, so that the service can tell two of one name apart. It is made for this bot alone: it isn't the person's address, which comes only with an order that they give the bot themselves.

**Answering.** Send a text to `answerUrl`:

```sh
curl --data-binary 'The test is fixed.' "$ANSWER_URL"
```

It takes what an [incoming webhook](#webhooks) takes: plain text, `{"text": "…"}`, and the forms of Discord and Slack, of the same size. The address is good for this one message, for 7 days and 30 answers, and for nothing else. Whoever has it can use it, so don't pass it on. A name with an @ in an answer notifies nobody. An answer is refused with `403` and the reason if the message was deleted, the person who asked was banned or has left the chat, the bot is paused or silent, or answers are switched off.

**When it doesn't arrive.** The service has 10 seconds and should answer with any `2xx`. If it doesn't answer, or says `408`, `429` or `5xx`, the message is sent again after 20 seconds, 2 minutes and 10 minutes, also if the Switchboard restarts in between, but never later than 15 minutes after it was written. Anything else fails at once, a redirect too. In the end a reply says why, such as "This didn't arrive: the service answered 503." What the service itself wrote is never shown. If the message was deleted meanwhile, or the bot paused, it isn't sent again. This is for orders; what a bot reads along, or gets from its own address, is tried once.

| Limit                                                             | What happens beyond it                                              |
| ----------------------------------------------------------------- | ------------------------------------------------------------------- |
| 30 messages a minute for each bot                                 | They aren't sent; a reply says so once a minute.                    |
| 10 messages a minute for each person                              | The same                                                            |
| 120 messages a minute that a bot reads along                      | They aren't sent; the bot's page says so.                           |
| 6 times an hour that what arrived goes on, 10 messages each       | The rest waits, for an hour at most.                                |
| 60 answers, messages of its own and changes a minute for each bot | `429`, to come back in 10 seconds                                   |
| 240 calls with a key a minute for each bot                        | The same                                                            |
| 2 waiting requests for each bot, 20 for each chat                 | The same                                                            |
| 30 answers to a message, within 7 days                            | `403`, or `503` while it's unclear whether some answers were stored |
| 90 days for a talk                                                | A reply to something older doesn't go out any more.                 |

**Which addresses it takes.** Only `https`, on port 443 or one above 1023, without a password in it, and only public ones: the name is looked up when it is entered and again each time something is sent, so an address that later leads into the server's own network is refused. What `POWER_CHAT_WEBHOOK_HOSTS` names is the one exception. The address often has a password or token in it, so it is stored sealed and never shown again, only its host. It isn't in a log, an error or the list of deliveries either.

**What waits is never lost in silence.** When a bot is deleted, handed over without an address, or gets its messages in another way, each order that still waits gets a reply that says so. Whoever writes to a bot where it was told to be quiet, or where the owner has yet to allow a private channel, gets one too, at most once a minute in a channel, and the @ menu doesn't offer the bot there.

**With a key.** A service can also call the chat by itself, at `/api/@froid1911/power-chat/bots/v1` on the Switchboard, with `Authorization: Bearer pcb_…`. Its owner makes the key on the bot's page, under **Keys**, up to two at a time, and sees it once. The page says when each was last used. Whoever revokes one is asked whether somebody else may have it: then the addresses to answer at end with it, and what still waits ends with a note. What was written or changed with a key is listed there without its text, the last 50 for up to 30 days, with a link to the message. It needs a Switchboard that checks who is writing (`AUTH_ENABLED`). With each call it is asked anew what the bot may do, and it never may more than its owner.

| Call                   | Sends                                 | Gets                                                                                                           |
| ---------------------- | ------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `GET /me`              |                                       | Its name, its word, its channels, where it reads along or gets what arrives, and its rights                    |
| `POST /messages`       | `{"channelId", "text", "replyToId"?}` | The message. A reply inside a talk is an answer; anything else needs the right `messages:write`.               |
| `PATCH /messages/{id}` | `{"text"}`                            | The message as it is now. Only its own ones.                                                                   |
| `POST /events/take`    | `{"wait": 25}`                        | `{"events": [{"lease", "lentUntil", "body"}]}`, up to 20. Without any it waits as many seconds, 25 at most.    |
| `POST /events/ack`     | `{"events": [{"delivery", "lease"}]}` | Which were `acknowledged`. `409` if some weren't: their time was over, and somebody else may have them by now. |

With an `Idempotency-Key`, a message that is sent again is written once. Names with an @ notify nobody unless the bot has the right `messages:mention`. An error is `{"code", "message"}`.

**Without an address.** With **It fetches them itself, with a key**, a bot keeps its orders until its program asks for them, so the program needs no address that others can reach. The bot's page says whether it is asking now. The `body` is the one described above. An order is lent for 60 seconds. If its program doesn't say within them that it has it, it is lent again, so save it first, then acknowledge it, then work on it, and leave out a `delivery` that you have already. After 15 minutes it is over, and a reply says that nobody picked it up. What the bot reads along comes in the same way, after the orders, but is lent only once. A channel that became private after the owner chose it is closed to a key and a program until the owner allows it on the bot's page.

A small program that fetches the messages itself. So it runs anywhere, also on a laptop: it needs no address, only the internet. You only add what it is for.

1. Make a key on the bot's page, under **Keys**, and copy it.

2. Save this as `fetch.mjs`. It needs nothing but Node 22 or newer, or Bun.

   ```js
   // Answers for a bot in Power Chat, from any computer: it fetches the messages
   // itself, so it needs no address. It needs Node 22 or newer, or Bun.
   import { open, readFile, rename } from "node:fs/promises";
   import { setTimeout as sleep } from "node:timers/promises";

   // Both are on the bot's page in Power Chat.
   const SERVER = process.env.SERVER ?? "";
   const KEY = process.env.KEY ?? "";
   /** What it has to do, and what it did lately. Keep it between two starts. */
   const FILE = process.env.JOBS ?? "jobs.json";
   if (!SERVER || !KEY) stop("SERVER and KEY are needed to start.");

   // ===== YOUR OWN CODE GOES HERE =====
   // It gets a message, and what it returns is the answer in the chat. If the
   // program is stopped in the middle of it, it runs once more after the start.
   async function work(message) {
     return "Done, " + message.author.name + ". You wrote: " + message.text;
   }
   // Only for a bot that reads along in a channel: it gets all that people write
   // there. Nobody asked it anything, and nothing is answered.
   async function overheard(message, channel) {}
   // Only for a bot with an address of its own, and if what others send there
   // goes on to you. Anybody may have written it: it is news, and no order.
   async function arrived(message, channel) {}
   // ===== END OF YOUR OWN CODE =====

   const DAY = 24 * 60 * 60 * 1000;
   const read = () =>
     readFile(FILE, "utf8").catch((error) => {
       if (error.code === "ENOENT") return "{}";
       throw error;
     });
   /** The file as this program knows it. */
   let kept = await read();
   const jobs = JSON.parse(kept);

   function stop(why) {
     console.error(why);
     process.exit(1);
   }

   /** One after the other, and whole or not at all, wherever it is stopped. */
   let saving = Promise.resolve();
   function save() {
     saving = saving.then(async () => {
       for (const [delivery, { doneAt }] of Object.entries(jobs)) {
         if (doneAt < Date.now() - DAY) delete jobs[delivery];
       }
       // Two programs with one file would lose each other's jobs.
       if ((await read()) !== kept) {
         stop("Another program writes " + FILE + ". Give each its own: JOBS.");
       }
       kept = JSON.stringify(jobs);
       const file = await open(FILE + ".new", "w", 0o600);
       await file.writeFile(kept);
       await file.sync();
       await file.close();
       await rename(FILE + ".new", FILE);
     });
     return saving;
   }

   /**
    * Asks the chat, and asks again while it can't be reached, starts or is busy.
    * Only what the chat itself says counts: it is JSON, and a "no" has a code.
    */
   async function call(path, body, headers = {}) {
     for (;;) {
       let wait = 5;
       try {
         const response = await fetch(SERVER + path, {
           method: "POST",
           headers: {
             authorization: "Bearer " + KEY,
             "content-type": "application/json",
             ...headers,
           },
           body: JSON.stringify(body),
           signal: AbortSignal.timeout(60_000),
         });
         const { ok, status } = response;
         const said = await response.json().catch(() => null);
         // What is open stays in the file, for a start with a good key.
         if (status === 401 && said?.code) {
           stop(said.code + ": " + said.message);
         }
         const later = response.headers.get("retry-after");
         const isAnswer = said && (ok || said.code);
         if (isAnswer && !later && status < 500) return { ok, said };
         wait = Number(later) || wait;
         console.error("The chat isn't ready:", status);
       } catch (error) {
         console.error("The chat can't be reached:", error.message);
       }
       await sleep(wait * 1000);
     }
   }

   async function finish(delivery) {
     const job = jobs[delivery];
     if (job.text === undefined) {
       try {
         job.text = String((await work(job.message)) || "Done.").slice(0, 4000);
       } catch (error) {
         console.error(error);
         job.text = "That went wrong.";
       }
       await save();
     }
     const { channel, message } = job.message;
     const answer = {
       channelId: channel.id,
       replyToId: message.id,
       text: job.text,
     };
     // With the same key, it is written once, however often it is sent.
     const { ok, said } = await call("/messages", answer, {
       "idempotency-key": delivery,
     });
     if (!ok) console.error("Not taken:", said.message);
     jobs[delivery] = { doneAt: Date.now() };
     await save();
   }

   /** One job after the other, while new ones are fetched. */
   let line = Promise.resolve();
   const begin = (delivery) => (line = line.then(() => finish(delivery)));

   // What was open when it stopped comes first.
   for (const [delivery, { doneAt }] of Object.entries(jobs)) {
     if (!doneAt) begin(delivery);
   }

   console.log("Asking for messages");
   for (;;) {
     // The chat answers as soon as there is something, or after 25 seconds.
     const { ok, said } = await call("/events/take", { wait: 25 });
     if (!ok) {
       // It is paused, say. That may change.
       console.error("Nothing to fetch:", said.message);
       await sleep(30_000);
       continue;
     }
     const { events } = said;
     if (events.length === 0) continue;
     const fresh = [];
     for (const { body } of events) {
       // A test has nothing to do, and what it has already isn't new.
       if (body.event !== "message" || jobs[body.delivery]) continue;
       jobs[body.delivery] = { message: body };
       fresh.push(body.delivery);
     }
     // First saved, then "I have it", then done: so nothing gets lost.
     if (fresh.length > 0) await save();
     const reply = await call("/events/ack", {
       events: events.map(({ lease, body }) => ({
         lease,
         delivery: body.delivery,
       })),
     });
     const { acknowledged = [] } = reply.said;
     const late = fresh.filter((delivery) => !acknowledged.includes(delivery));
     // It was too late for these. Those that still count come again.
     for (const delivery of late) delete jobs[delivery];
     if (late.length > 0) await save();
     for (const delivery of fresh) if (jobs[delivery]) begin(delivery);
     // These come once, and aren't kept: nobody waits for anything.
     for (const { body } of events) {
       const { event, delivery, channel, messages } = body;
       const other = { channel_message: overheard, trigger: arrived }[event];
       if (!other || !acknowledged.includes(delivery)) continue;
       for (const message of messages) {
         void other(message, channel).catch(console.error);
       }
     }
   }
   ```

3. Put your own code where it says so, in `work`. What it returns is the answer in the chat.

4. Only if you let the bot **read along** in a channel: what people write there comes to `overheard`, each message once. Leave it empty, and nothing happens with them.

5. Only if the bot has **an address of its own**, and what arrives there goes to your service: each message comes to `arrived`, once. Anybody who has that address may have written it, so take it as news and not as an order. Leave it empty, and nothing happens with them.

6. Start it with the key:

   ```sh
   SERVER='https://your-switchboard/api/@froid1911/power-chat/bots/v1' KEY='pcb_…' node fetch.mjs
   ```

   Put the address of your Switchboard in it. With Bun, write `bun` in place of `node`. In PowerShell on Windows, it is `$env:SERVER='…'; $env:KEY='pcb_…'; node fetch.mjs`. Keep the key out of the file: whoever gets a copy of the program would have it.

7. Leave it running. It keeps what it has to do in `jobs.json`, and when it is stopped, it goes on with that at the next start. Start it once in a folder: a second one ends when it sees that.

8. Write **@fleet** and what you want in one of its channels.

If nobody fetches a message within 15 minutes, the chat says so under it. A program in any other language can do the same: the docs of Power Chat have all calls.

**How it works.** In the code and the API such a bot is an outgoing webhook, and the author of its messages is `webhook:` and its id. `outgoing.ts` in the API finds the messages, sends them and takes the answers. Posting a message never waits for it. Settings and deliveries are in tables of the API (`power-chat-outgoing`). The last 50 deliveries are listed for up to 30 days, without their text; while a message waits to be sent again, its text is stored sealed. An address for answers is signed over the bot, the message and its end, with a key that each bot has for itself, so it can't be guessed or changed into one for another message. Where a bot reads along is in the table `service_reading`, with what the channel was told; what goes out from there is in `service_events`, without text or author. A bot's own address is in `service_addresses`, what became of the last things that came there in `service_arrivals`, and whether they go on in `service_passing`; `events/` gathers them, as it does for the jobs of a bot. Version 1.18 knows none of these tables: on the same database it sends none of it, and an address of a bot leads nowhere while it runs. A newer version after that goes on where it is still allowed, without a new note; the line above the message field is there again.

### Webhooks

A webhook, or incoming webhook, is an address through which a service writes into one channel: GitHub when something is pushed, Grafana when an alarm goes off, a script when a backup is done. The chat's administrators make them in the server settings, up to 25 in a chat. Each has a name, a color and a picture, and its messages carry those, whatever name the service sends along. It writes into a text or announcement channel, private ones too, but never into a voice room, a direct message or a group.

**Whoever has the address can write there**, so treat it like a password. If it got out, give the webhook a new one; the old one leads nowhere from then on. Better still, choose a signature: then a delivery also needs the secret that only you and the service know. The settings never show a secret again.

**GitHub.** In the repository, open **Settings → Webhooks → Add webhook**. Paste the address, choose `application/json`, and enter a secret. Enter the same one in Power Chat, with the signature **GitHub**. Then pick the events: pushes, pull requests and their reviews, issues, comments, releases and workflow runs. Shown are the ones people want to hear of: a pull request that was opened, closed, merged, reopened or is ready for review, an issue that was opened, closed or reopened, a workflow run that failed. The list of deliveries says why others weren't. GitHub doesn't send a failed delivery again by itself; **Redeliver** on its page does, and never writes a message twice.

**Grafana.** Add a contact point with the integration **Discord** and paste the address as its webhook URL. Leave the signature off. Other services that can write to Discord or Slack work the same way. Paste the address as it is, without `/slack` or `/github` behind it.

**A script.** Anything that can send a request will do:

```sh
curl -d 'The backup is done' https://chat.example/webhooks/…

# With the signature "Token", the secret goes along in a header
curl -H 'X-Webhook-Token: the-secret' -d 'The backup is done' https://chat.example/webhooks/…

# As JSON, in Markdown
curl -H 'content-type: application/json' -d '{"text": "**Backup** done"}' https://chat.example/webhooks/…
```

For a short update with **See more**, send a `card` alongside `text` or `content`, or on its own. Only the plain words of the line can mention people. Its pieces and the values of facts are plain words, bold words (`{"strong":"Sam"}`), named links or colored marks. A link needs an HTTP or HTTPS address without credentials. For example

```json
{
  "text": "Backup done",
  "card": {
    "line": [
      "Backup ",
      { "mark": "Done", "icon": "COMPLETED", "color": "#22c55e" }
    ],
    "facts": [{ "name": "Files", "value": ["42"] }],
    "quotes": [{ "name": "Notes", "text": "Verified." }]
  }
}
```

With the signature **HMAC**, a header (`X-Signature`, unless you name another) holds the HMAC-SHA256 of the body with the secret, in hex. **Stripe** checks deliveries as Stripe signs them, but its events have no form of their own yet: without a `text` or `content` in them they are refused.

**A bot can answer** what a webhook writes: see [When something arrives](#an-ai-answers) under jobs. Giving the webhook another address, channel, signature or owner makes that stand still until an administrator lets it go on.

**Mentions.** A name with an @ in a webhook's message notifies nobody unless that is switched on for the webhook. Until then, an invisible character behind the @ keeps `@everyone`, `@here` and members' names from counting.

**When it is silent.** A webhook writes for the administrator who made it. If they leave, are banned, lose the role or can no longer open the chat's drive, it stops until another administrator takes it over. It also stops while it is paused, and when its channel is deleted. The last 50 deliveries are listed for up to 30 days, each with the reason if it wrote nothing. What was in a delivery is kept nowhere but in its message.

| Limit                                    | What the service is told                                                                   |
| ---------------------------------------- | ------------------------------------------------------------------------------------------ |
| 4,000 characters in a message            | Nothing; the rest is cut off, with "…" at the end.                                         |
| 256 KB for a delivery                    | `413`                                                                                      |
| 60 messages a minute for each webhook    | `429`, to come back in 10 seconds                                                          |
| 20 waiting to be written, over all chats | `429`, to come back in 10 seconds                                                          |
| Not `POST`                               | `405`                                                                                      |
| Nothing readable in it                   | `400`, with the reason                                                                     |
| Signature missing or wrong               | `401`; it shows up in the list of deliveries about 10 seconds later                        |
| Paused, or silent for another reason     | `403`, with the reason                                                                     |
| Unknown address, or an old one           | `404`                                                                                      |
| The Switchboard can't store it right now | `503`, to come back in 10 seconds. The same delivery never writes twice if it is GitHub's. |

**What stays out.** Files in a delivery aren't taken over; pictures appear as links. Buttons and menus from Slack, and editing or deleting a message through the address, don't exist. Discord's `allowed_mentions` isn't read: the switch in the settings decides. A webhook only writes. For a service that gets messages and answers them, take [a bot](#your-own-service-answers).

**How it works.** Switchboard's own webhook service holds the addresses and checks the signatures; `webhooks.ts` in the API does the rest, and `webhook-formats.ts` turns what comes into Markdown. Settings, secrets and the list of deliveries are in tables of the API (`power-chat-webhooks`), not in documents, because everyone who can open the drive can read those. Whoever runs the Switchboard can read them. A message's author is `webhook:` and the webhook's id, which nobody can claim to be. Behind a proxy, set `PUBLIC_URL`; without it the server only knows the path of an address, and the app puts its own idea of the server's origin in front.

## Voice rooms

Voice channels carry sound once Switchboard knows a [LiveKit](https://docs.livekit.io) server: set `LIVEKIT_URL`, `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET`, and restart it. One's own server or LiveKit Cloud both work. Without the three, the app hides voice channels, the mic and the headphones; the channels stay in the server and show up once voice is there. On Vetra, the environment's **LiveKit** add-on sets all three.

**Trying it locally.** `livekit-server --dev` listens on `ws://localhost:7880` with the key `devkey` and the secret `secret`. Browsers give a page the microphone only on `https://` or `localhost`.

**Who gets in.** The API checks each person and signs a pass for one room, good for five minutes. It takes being able to see the channel and the `CONNECT_VOICE` permission. In a private channel, READ access is for listening, WRITE and above for talking. On a Switchboard that checks identity only people signed in with Renown can join, because a guest's id is visible to others. A room holds 50 people.

**Losing access.** Every 30 seconds, and after each change to roles or channels, the API checks everyone in the rooms, drive access included. If someone may no longer be there, the channel gets a new LiveKit room, the others move over by themselves, and the old room closes. LiveKit can't cancel a pass, so removing the person alone wouldn't keep them out. Removing a member who can still open the drive isn't a ban: the app makes them a member again.

**Camera and screen.** Whoever may talk may also turn on their camera or share a screen, a window or a tab, a tab with its sound. Someone else's screen comes to the front by itself, unless the layout is Tiled; a click on any picture enlarges it or lets go of it again. One screen is shared at a time: the app asks before yours takes the place of someone else's, and theirs then ends. With more pictures than the layout holds there are pages. Whoever speaks or raises a hand comes to the first one, in place of whoever has been silent longest. Everyone is heard, whatever page is open. Both are off by default in a new call. After a short break in the connection the camera comes back, a shared screen doesn't. Pictures are sent only as large as somebody shows them, and to nobody who doesn't have the room open. On a phone, the button beside the camera's switches between the front camera and the one on the back. Phones can't share their screen from a browser.

**Layouts.** **Layout** in the call, or in its settings, says how the pictures are arranged. The choice is kept in this browser for later calls.

| Layout        | What it does                                                                                           |
| ------------- | ------------------------------------------------------------------------------------------------------ |
| **Auto**      | Everyone in a grid that fills the space. While someone else shares a screen, as Sidebar.               |
| **Tiled**     | Everyone the same size, a shared screen too.                                                           |
| **Spotlight** | Only one, large: the shared screen, else who speaks, else who spoke last.                              |
| **Sidebar**   | The same one large, the others in a strip at the side, or below it where the window is tall or narrow. |

- **Tiles at most** counts for Auto and Tiled: 4, 9, 16 or 25, on a phone also 6. Without a choice it is 9, on a phone 6. The other two show as many as there is room for.
- Everybody has a tile. Without video it shows their name and picture. Whoever isn't on the stage and speaks or raises a hand is named above the pictures.
- A click on a picture goes before the layout until one clicks it again or chooses a layout.
- One takes the large place after 1.5 seconds of speech and keeps it for at least 4. Oneself is never large by speaking.
- Only what is drawn is received: nobody who is hidden, on another page or left out by Spotlight. More and larger tiles take more of one's line.
- The small row above the messages of a conversation stays a row. The layout counts once the call is enlarged.

**Two people who see each other.** In **Auto**, a call of two who both have their camera on looks like a video call on a phone: the other person fills the stage, and oneself is a small picture in a corner. This is so in voice rooms and in direct calls, also in the row above the messages.

- A tap or click on the small picture swaps the two. A finger, the mouse or the arrow keys move it to another corner.
- The buttons and a small menu lie over the picture. They go after 4 seconds without a movement; a tap, the mouse or the keyboard brings them back. They stay while something is to be read or answered.
- The menu swaps the pictures, gives both the same size, shows the whole picture instead of filling the space, and puts the call on the full screen. An iPhone has no full screen for a page.
- An upright picture on a computer shows whole by itself, with dark sides: filling the space would cut the face.
- On a computer, a direct call becomes large by itself once per call, unless the cursor stands in a text. **Show the messages** makes it small again, and so does a camera that is turned off.
- With a third person, a shared screen, a camera off or another layout it is as before.

The rules are in `editors/power-chat/lib/call-layout.ts`, without React or anything of the chat, and what comes and goes over the picture is in `editors/power-chat/lib/pair-view.ts`. The Calendar has the same two files: change both together.

**Reactions and raised hands.** The smiley shows an emoji to everyone in the room for a moment; nothing is stored. A raised hand shows on the tile and in the channel list, numbered in the order people raised it, with a soft sound for the others. Both work for listeners too. The hand goes down with a click, or when the call ends.

**In the call.** Direct calls start with the microphone on. Voice channels and meetings keep a microphone you already turned on. Otherwise it starts off unless you choose **Microphone on** under **When I join a voice channel**. The browser asks before it is first used. A call belongs to the page: it goes on in other drives, with a small bar to mute, leave or go back. One person has one call, so joining on another device ends it on the first. If the connection drops, the app tries for about a minute to get back. The sound runs between the browsers and LiveKit, encrypted on the way; the LiveKit server itself could hear it. Switchboard never does.

LiveKit needs its UDP or TCP media port open to the internet, not only the web address; see [ports and firewall](https://docs.livekit.io/transport/self-hosting/ports-firewall/). In a local test with 20 people, 5 of them talking, it used about 140 MB of memory and a tenth of a core.

The ring around **Mute** shows the outgoing sound level. Every two seconds and when you come back, the app checks capture and sending. A device that ended is started again, for about a minute. One that gives sound or pictures which don't leave is sent again, and then over a new connection. While a phone gives a device to another app, nothing is restarted: it comes back by itself, and starting it again would end that. The app never asks again and again for a permission that was refused. If nothing helps, the call says so and offers **Try again**; while the call isn't on the screen, the channel list or the small bar does. These checks cannot tell whether the other person’s speaker works.

**Off, refused or silent.** Someone who joins with the microphone off is told so, with **Unmute**, until it was on once or they hide it. If it doesn't turn on, the call says why: the browser blocks it, another app has it, or none was found. "Nobody can hear you" is only said while the microphone is on and no sound leaves.

A phone may cut off sound or video while another app is open. The call reports interruptions longer than three seconds when you return. After a gap of more than 90 seconds without a check-in, the microphone and camera stay off until you turn them on.

### Call settings

The gear beside Join or in a call opens **Call settings**. Changes take effect at once. The browser remembers them except for the phone’s ear speaker or loudspeaker. Listeners see Speaker, Layout and General.

- **Microphone** lets you choose an input, watch its level, test four seconds privately and adjust noise, echo and volume control. A missing microphone gives way to Default until it returns.
- **Speaker** sets where you hear people and how loud they are. Play a test sound to check. On Android the sound route also chooses the microphone.
- **Camera** previews your picture, selects a camera and sets the quality you send. Mirroring changes only your own view. A preview before turning on the camera is private.
- **Background** offers blur and pictures where supported. If the effect fails the camera goes off. Choose **None** to send the plain picture. The person is found on this device by MediaPipe's selfie segmenter; no picture goes anywhere for it. Its files, about 10 MB (3 MB packed), come with this package and load the first time somebody uses it. A slow device gets fewer outlines, then a picture of half the size, before the effect gives up. It works in browsers based on Chromium, on computers and Android, not in Safari or Firefox yet. Up to 12 pictures of your own stay in this browser.
- **Layout** sets how the pictures of a call are arranged, also before you join; see Layouts above.
- **General** sets whether to join with the mic or camera on, what video to receive, screen sharing speed, holding Space to talk and room sounds. **Connection** checks what you send, the round trip and loss every two seconds while you look at it.

### Echo and background noise

**On phones and tablets: Echo guard**, on by default. A phone's loudspeaker plays the others into its microphone, and some phones' own echo cancellation removes too little of it. While the others sound, the guard turns the microphone down by at least 24 dB, and for 0.35 s after them. It lets a voice through that is 9 dB louder than the loudest echo to expect. That starts out as an echo 6 dB below what is played and is learned during the call, so with headphones a quiet voice is soon enough. In a test call with an echo 2 to 6 dB below the others' voices, 22 to 23 dB less of it came back. Talking over each other gets harder: a voice no louder than the others is partly held back, and on a phone whose echo is louder than a voice, only one side is heard at a time. Headphones remain the sure way.

**It measures the echo** (`editors/power-chat/lib/echo-guard.ts`). It compares how the loudness of both sides rises and falls over the last 2.5 seconds: an echo follows the others at a fixed distance and is there whenever they sound; a voice does neither. Three looks in a row have to agree. From that it knows how loud the others come back and how late, and goes by it: the microphone stays down for as long as the echo takes plus 0.25 s (up to 1.1 s), and far enough that what is still sent is 30 dB under what was played, also for an echo that is louder than that. Until 1.16.0 three things got through: the echo of a sentence that fades, because the guard went by the others' last peak, which ran out in the gap before the last words; an echo louder than what was played by more than 3 dB, which counted as a voice; and one that came later than 0.35 s. In simulated conversations with a steady echo from 20 dB below to 15 dB above the others and 60 to 700 ms late, the loudest echo that was sent on was between 43 dB under and 13 dB over the others' loudest before; now it is 28 dB under it or less, once the echo was measured, which takes 5 to 10 seconds of their talking. That is arithmetic on loudness, not a measurement on phones.

**An echo whose loudness varies.** A phone's own canceller leaves one: now much of the others, now little. The guard goes by both ends of it: by the quiet one, which a voice can't imitate, it knows that there is an echo, and by the loud one it knows how loud a voice has to be. In the same simulations, with an echo as loud as the others that varies by up to 30 dB several times a second, the guard takes away 16 to 26 dB of it; 1.16.0 took 8 to 22. The slower it varies, the less. The price: with a loud echo, a short "mhm" into the others' words is held back more often than before. With headphones hardly anything changes.

**While the microphone is off** nothing is measured and nothing forgotten, so the echo is held from the first word after unmuting.

**What the last line of the dialog says** during a call, on a phone: "This microphone picks up the others, louder than they are played (by 8 dB), 180 ms after them. The guard held it back 94% of the time they sounded.", or that it picks up no echo, or that the guard could not start on this device. An echo is heard by the others, never by whoever causes it: the one who is told "I hear myself" isn't the one to look; the other one is.

**What the browser is asked for.** `echoCancellation: "all"` on phones, `true` on computers. On Android, Chrome hands echo cancellation to the phone's own canceller whenever the phone has one, for `true` as for `"all"`, and offers a page no other choice there (Chromium's `media_stream_audio_processor_options.cc` and `audio_manager_android.cc`); its own canceller, which desktop Chrome uses, isn't used. So how much echo is left depends on the phone, and the guard is what the app can add. Browsers that don't know `"all"` take it as `true`.

**On computers: Suppress background noise**, on by default: [RNNoise](https://github.com/xiph/rnnoise), on top of the browser's own. In a test with recorded speech and synthetic typing, typing got 17 dB quieter between words and 6 dB during them; the level of the speech changed by less than 0.1 dB, also for quiet speech. It adds 20 ms of delay and takes under 1% of a processor core. It takes out music too, so turn it off to play an instrument.

Both run in this browser; no sound goes anywhere else for it, and RNNoise is part of the package. Where they can't run, the plain microphone is sent. The last line in the dialog shows what the microphone goes through at the moment.

### Ear speaker and loudspeaker

On a phone, a button among the call's controls switches between **Loudspeaker** (green) and **Ear speaker** with one tap. It is also in the narrow bar above a conversation's messages, beside **Leave** in the channel list, and in the small bar outside the chat. With a headset connected it opens a list instead. The choice lasts for this visit or until a headset is connected. The button is there only where the browser can do it, and never on a computer. If a switch fails, the app says so and the sound goes on as before.

| Phone                                                                   | What it can do                                                                                                                                                    |
| ----------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Android with Chrome, Edge, Samsung Internet or another Chromium browser | Ear speaker, loudspeaker, headset with a cable, USB, Bluetooth. Only for those who may talk, and once the browser may use the microphone.                         |
| iPhone whose Safari lists its speakers                                  | Ear speaker, loudspeaker, and what else the iPhone lists. The code for it is in WebKit since January 2025 (iOS 18.5, perhaps 18.4). Shows after the first unmute. |
| Older iPhone                                                            | Nothing to choose: WebKit plays every call through the loudspeaker, or a headset.                                                                                 |
| Android with Firefox                                                    | Nothing to choose.                                                                                                                                                |

**On Android the microphone decides.** Chrome lists the places as microphones ("Speakerphone", "Headset earpiece", "Bluetooth headset", "Wired headset", "USB audio"), and recording from one moves all of the phone's sound there; choosing an output does nothing (Chromium's `CommunicationDeviceSelector.java` and `audio_manager_android.cc`). It ends with the recording. So while a place is chosen that the phone wouldn't take by itself, such as the ear speaker, **the microphone stays open while you are muted**, and the phone shows its recording sign. Nothing is sent, and the line under the buttons says so. Back on the loudspeaker, muted means off again. The app opens the microphone anew for each switch, which interrupts it for a moment; echo guard goes on after it.

**On an iPhone the output decides** (`setSinkId`). While the ear speaker is chosen, the app mixes the others into one player of its own, for two reasons: WebKit [ignored the choice](https://bugs.webkit.org/show_bug.cgi?id=320087) for a call's own sound until July 2026, and it wants a tap for each player, also for people who join later. On the loudspeaker nothing is mixed, and everything plays as it always did. Echo cancellation should take the mixed sound out like any other, because WebKit plays both through the same unit; that was read in its source, not measured on a phone. An iPhone has one place for all sound, so videos in the chat follow the call.

**When it doesn't work.** The last line of **Call settings → Speaker** on a phone names what the browser lists, how the app switches, and what the last failed switch said. The code is in `editors/power-chat/lib/sound-route.ts`. It was tested with imitated phones in Chromium and a real LiveKit server, not on real ones.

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

While the chat is open in a tab, a message you'd be notified of plays a short sound: not in a muted channel, and not in the one you are reading. On a phone or tablet in a call, whose screen stays on by itself, the open one plays it too once nobody has touched the screen for two minutes; with **Message sound** off, a push notification comes then instead, also for the other channels, as on a dark screen. With several tabs open only one plays, at most every 3 seconds. In a voice room you hear people come and go, and your own mic switch; only for the call of this page. A call rings, unless **Ringing** is off. The bell's dialog has a choice of three message sounds and a switch for each kind, kept on the device. While you use the chat on another device, this one stays quiet.

The sounds are Power Chat's own, made of a few notes when they play (`editors/power-chat/lib/sound.ts`), so there are no audio files. Browsers allow sound only after the first click or key press on a page. With the chat closed, the system's notification sound plays instead: a website can't choose it. Where an open window plays its own sound, that browser's push notifications are silent, so there is one sound, not two. On a phone that is put away the page is about to be stopped, so there the notification makes the sound.

## Known limits and next steps

- **A call's notification is a plain one.** Connect's push worker shows a title, a text and an icon. It can't keep the notification on screen until it is answered, vibrate in a pattern, show **Accept** and **Decline**, or wake a locked phone as a phone call does; a web app can't do the last at all, on any phone. On an iPhone it is one banner. Someone who has to be reachable by call needs the app open, or a native app.
- **Voice rooms** have no end-to-end encryption. Networks that allow only HTTPS on port 443 can't reach it unless the LiveKit server offers TURN over TLS. How long a phone keeps the call with its screen locked is up to the phone.
- **Identity** is a guest id per browser unless the user signs in with Renown. Signed in, the app sends the Renown token and the API takes the caller's address from it instead of from the client; on an open Switchboard without authentication, the API trusts the id the client sends.
- **One Switchboard process.** The event bus is in memory; several replicas need a shared pub/sub such as Redis behind the same interface. Who is active, and how recently each channel notified someone, are in memory too, so several replicas could send an extra notification. The badge learns of a mention that another replica took with its next request, up to 30 seconds later. After a restart, whoever still had to be notified is, by each replica.
- **Webhooks** count and wait in memory: with several replicas, each has its own limits and its own waiting line. Messages that go out are in a table, and only one replica sends each.
- **Bots** wait their turn in memory too. With several replicas, each works on 4 answers at once, and a sign-in with OpenRouter has to end at the replica where it began. One that starts also takes up what another is working on: the answer still appears once, but costs twice. A task is worked on by one replica at a time, whichever it is stopped or answered at; but each counts its own 3 places, and open apps hear at once only of what their own replica does. A job at a set time is claimed in the database, so only one of them does it; so is what arrives through a webhook. A linked computer is known only to the replica that it calls.
- **Production storage** should be Postgres (`PH_REACTOR_DATABASE_URL`, `DATABASE_URL`). PGlite caps write throughput, and a very long bulk import grows Vetra's memory.
- **Deleting a message hides it but keeps its text in the operation history.** Real erasure works on whole documents; options are compacting a bucket into a new one or encrypting message text with keys kept outside the history.
- **Very large servers.** Members live in the Chat Server document, which suits thousands of members, not hundreds of thousands. Reactor permission groups also cap at 1,000 members, which is why roles are evaluated by the API.
- **One name per server.** Joining a server uses the name from Renown, else the one this browser remembers; if that is taken there, you pick another, which counts for that server.
- **Names in the text of earlier things.** `from:` in search finds messages by the name they were posted under.

## Where the code is

| Path                                      | What it is                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `document-models/chat-server/`            | Servers: profile, categories, channels, roles, members                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `document-models/message-bucket/`         | One bucket of a channel's history: post, edit, delete, react, seal                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `processors/message-index/`               | Builds the `buckets`, `messages` and `reactions` tables from bucket operations                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `subgraphs/power-chat-api/`               | The API: history, search, posting with bucket rollover, permissions, presence, live events, read places and unread counts, synthetic history                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `subgraphs/power-chat-api/webhooks.ts`    | What services write into channels; `webhook-intake.ts` takes it, here and at the addresses of bots; `webhook-formats.ts` reads Discord's, Slack's and GitHub's formats                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `subgraphs/power-chat-api/outgoing.ts`    | What goes out to services, and their answers; `outgoing-request.ts` sends it, `outgoing-answers.ts` signs the addresses for answers                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `subgraphs/power-chat-api/service-bots/`  | What a service does with a key: what it may (`may-act.ts`), writing (`writing.ts`), asking for its orders (`pulling.ts`; `pulling-store.ts` has the table of what becomes of one), who owns it (`keeping.ts`), where it reads along (`reading.ts`), its own address (`addresses.ts`) and what goes on from there (`passing.ts`), how a channel is told of either (`told-channels.ts`), and all events that are no orders (`events.ts`)                                                                                                                                                                               |
| `subgraphs/power-chat-api/bots/`          | What bots may read (`reach.ts`), what other apps offer them (`assistants.ts`, `app-offers.ts`), when they answer and what it costs (`engine.ts`), longer work (`long-work.ts`, `tasks.ts`), what they are told (`prompt.ts`) and can do (`turn.ts`), how charts are drawn (`chart*.ts`), their settings (`index.ts`), what they do at set times (`jobs.ts`; `when.ts` for the clocks) and when a webhook writes (`triggers.ts`; `held-turn.ts` and `held-answer.ts` hold that short), what they change in other apps (`changes.ts`), and what they get of other apps (`apps.ts`; `known-apps.ts` for private fields) |
| `subgraphs/power-chat-api/events/`        | What webhooks write, noted and gathered for whoever does something with it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `subgraphs/power-chat-api/bot-ai/`        | Talking to OpenRouter and the other providers, models, prices, sealed keys                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `subgraphs/power-chat-api/computers/`     | People's own computers, which lend bots an AI: linking, their routes, the line to each of them                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `pieces/meetings/`                        | The workflow piece that brings recorded meetings to a knowledge vault                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `editors/power-chat/`                     | The drive app: the chat UI                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `editors/power-chat/lib/bot-directory.ts` | Which bots are here, of both kinds, as the person looking may know it; `bot-book.ts` keeps it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `editors/power-chat/lib/bot-apps.ts`      | What a bot's page knows of its connected apps, when it asks for them, and the few words in their lines                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `editors/power-chat/lib/smaller/`         | Makes pictures and videos smaller before they are sent, and takes out where they were taken: `client.ts` runs in the page, `worker.ts` and what it loads in a worker, `video.ts` with the library mediabunny                                                                                                                                                                                                                                                                                                                                                                                                         |
| `editors/power-chat/lib/readers/`         | Reads files into plain data in a worker (`file-worker.ts`); the `File*.tsx` components draw it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `hosts/switchboard/host.js`               | Declares the Power Chat and Power Chat Archive drives                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
