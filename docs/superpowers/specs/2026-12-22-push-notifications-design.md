# Notifications in the browser and on phones: design

Status: approved 2026-12-22. Ships as Connect 6.3.4 and Power Chat 1.4.0.

## Why

People miss messages unless Power Chat is in front of them. As in Discord, a mention or reply should reach them in another tab, with Connect closed, and on a phone with Connect installed.

## Goals

- Notifications on desktop and Android browsers, and in installed Connect on iOS 16.4 and later.
- Tapping one opens the right server and channel.
- Nobody receives the text of a message they may not read.
- No notification on the phone while its owner is using Power Chat elsewhere.
- No new setting for whoever runs the Switchboard.
- A count on Connect's app icon and in its tab title.

## Not included

- Direct messages: Power Chat has none. A private channel set to "All messages" is the closest thing.
- Notifications for guests, quiet hours, email, voice calls.
- A push service for every Powerhouse app. The Connect part is general, so that can come later.

## Approaches considered

| Approach                                        | Trade-off                                                                                  |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------ |
| **A. Power Chat sends its own pushes (chosen)** | Small Connect change. Each app that wants push has to send its own.                        |
| B. A Switchboard-wide push service              | Any app could notify, but needs new reactor API, storage and sign-in work first.           |
| C. Only notify while a tab is open              | No Connect release, but nothing reaches a phone, because a phone suspends background apps. |

## Connect 6.3.4

**Push worker.** The build emits a second, small worker, `push-worker.js`, when `connect.app.offline` is on. It caches nothing and handles two events:

- `push`: shows `{ title, body, tag, path, icon, silent }`, and puts a dot on the app icon.
- `notificationclick`: focuses an open Connect window and tells it to go to `path`, or opens a new one. `path` must resolve to Connect's own origin and base path; anything else opens the home page.

**One registration per sender key.** A service worker registration holds only one push key, and one Connect can use Power Chat on two Switchboards. So Connect registers the worker once per key, under the scope `<base>/push/<hash of key>/`. The main worker stays as it is. `unregisterAll()` still removes everything when offline support is off.

**The drive's icon.** A notification shows its drive's icon, not Connect's. Drive icons are often SVG, which Android notifications don't show, and are too big for a push. So Connect draws the icon as a 192px PNG on the device, keeps it in the browser's cache under the drive's id, and redraws it when the drive opens with a changed icon. The push carries only the id (`icon`). If no icon is kept, or it can't be drawn (another site's image without CORS), Connect's own is shown. On Android the small icon is the notification's `badge`, a one-colour shape; without one the browser's logo shows, as Brave's did on the Pixel 8a. Connect ships its own mark for this. Whether the Pixel uses it is still to be confirmed. The app name beside it stays the browser's, unless the browser installs Connect as a real app. iOS shows only the installed app's icon.

**API for apps**, in `@powerhousedao/reactor-browser`:

- `pushSupport()`: `"ready"`, `"install-first"` (iOS in a browser tab), `"denied"` or `"unsupported"`
- `keepPushIcon(driveId, icon)`: draws and keeps the drive's icon
- `subscribeToPush(publicKey)`: asks permission and returns the subscription. Must be called from a click.
- `currentPushSubscription(publicKey)` and `unsubscribeFromPush(publicKey)`

**Badge total.** Connect adds up the drive badges it already shows, sets `navigator.setAppBadge(total)` and puts "(3)" before the tab title. A drive that is only unread adds nothing to the number.

## Power Chat 1.4.0

### Stored on the Switchboard

A new relational namespace, `power-chat-push`:

- `keys`: one VAPID key pair, created on first use. Insert-if-absent then read, so replicas agree. The private key is never returned or logged.
- `subscriptions`: `endpoint` (primary key), `user_id`, `p256dh`, `auth`, `drive_path`, `server_id`, `hide_text`, `created_at`
- `preferences`: `user_id`, `server_id`, `channel_id` (empty for the server's own setting), `level`, `muted_until` (a time, or `forever`)

### Who may subscribe

- Only a request with a verified Renown token. The app's claimed id is never used here, so guests are refused, as is every request on a Switchboard that doesn't check identity.
- The endpoint must be HTTPS on a known push service: `fcm.googleapis.com`, `jmt17.google.com` (what Chromium handed out in the local test), `updates.push.services.mozilla.com`, `*.push.apple.com` or `*.notify.windows.com`. Otherwise the Switchboard could be made to call any address.
- At most 10 subscriptions per person and server; the oldest goes first.
- Signing out, or choosing "Turn off on this device", unsubscribes the browser and deletes the row. If another wallet subscribes the same endpoint, the row moves to that wallet.

### Who gets a notification

Levels per server: **All messages**, **Only mentions** (default), **Nothing**. A server (its drive) or a single channel can be muted for 1 hour, 8 hours or until turned back on. A mute wins over everything, follows the wallet to every device, and lives on the Switchboard because it decides what is sent. In the app and on the drive's badge, a muted server or channel shows no unread mark but still counts mentions, as in Discord. "Mentions" are @you, @everyone and replies to you, as in the unread counts.

After a message is posted, without delaying the reply to its author, the API:

1. Lists subscribers whose level matches, leaving out the author.
2. Waits 5 seconds, and stops if the message was deleted.
3. Leaves out anyone who is active in Power Chat or has read the message.
4. Checks again, with current state, that each person can read the drive and see the channel.
5. Sends. A 403 (made for another key), 404 or 410 answer deletes the subscription, but only when a second try 10 seconds later gets the same answer: in local tests Google sometimes answered 410 for a brand-new subscription, cause unknown. A 5xx is tried once more too. The app saves its current subscription again each time it opens, so one deleted wrongly comes back; it subscribes anew if the Switchboard's key changed, as after a replaced database. Other failures are logged without the endpoint, and never affect posting.

Only messages posted through the API notify, so replaying history or seeding never does.

### "Active"

The heartbeat already runs in background tabs, so being online doesn't count. It gains a random id per open window and an `active` flag: the window is focused and there was input in the last 2 minutes. The app also sends a heartbeat at once when focus changes. Someone is active while any of their windows is. A window stops counting as soon as it reports inactive, or 20 seconds after its last heartbeat. A closing window says so with a beacon to a public route: a closing page can't send anything that needs a token, and the window's random id can only end its own activity.

### Avoiding floods

- One notification per channel, replaced in place: "#general: 5 new messages".
- A mention always makes a sound. Other messages make one at most every 30 seconds per person and channel. Updates in between are silent, and sent at most every 10 seconds.
- Pushes expire after 4 hours.

### In the app

- A bell in the channel header opens the notification settings: turn on for this device, the server's level, mute this server or this channel.
- iOS in a browser tab shows "Add Connect to your Home Screen first". A blocked permission explains where to unblock it.
- Permission is asked only after that click, never on load.
- A notification shows the author, the channel and the first 140 characters. A "Hide message text" switch, per device, sends only "New message in #channel".
- With Connect open in a background tab, the same push arrives, so there is no second in-page notification path.

## Limits

- "Active" and the rate limits live in one Switchboard process, like presence today. Several replicas could send an extra notification.
- Closed apps show a dot on the icon, not a number. The number returns when Connect opens.
- A message in its 5-second wait when the Switchboard restarts sends no notification.

## Order of work

1. **Phone test, before anything else.** A bare HTTPS page with two scoped push workers and a small sender. Pass: on a real iPhone (installed) and an Android phone, both keys deliver with the app closed, and a tap opens the right path. If iOS fails with scoped workers, Connect keeps a single key on iOS, and this design comes back for review.
2. Connect 6.3.4: worker, API, badge total, tests.
3. Power Chat 1.4.0: sending and access rules first, then settings.
4. End to end on a staging build, then both releases, each with its own approval.

## Tests that matter most

- A guest, a claimed wallet without a token, and an unknown push host are all refused.
- Someone removed from a private channel during the 5-second wait gets nothing.
- A focused window stops the push; a background tab doesn't.
- Muting beats a mention.
- Two keys in one browser both deliver.
- A `path` to another site opens Connect's home page.
