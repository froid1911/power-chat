# Direct messages and groups: design

Status: approved 2026-12-22. Planned as Power Chat 1.10.0. Direct and group calls follow as 1.11.0 and are only prepared here.

## Why

People in a chat want to talk to one person or a few, without a channel that an admin has to set up and can read.

## Goals

- Write to anyone one shares a chat server with, alone or in a group of up to 10.
- Only the people in a conversation can read it: no server admin, no drive manager.
- The same conversations in every chat drive of one Switchboard.
- Everything channels do: files, GIFs, replies, reactions, edits, search, typing, unread counts, notifications.

## Not included

- End-to-end encryption. Whoever runs the Switchboard (its `ADMINS`, or its database) can read conversations. The app says so once, when someone starts their first one.
- Guests. Their ids can be claimed by anyone, so both sides must be signed in with Renown.
- Conversations across Switchboards, read receipts, message requests.

## Approaches considered

| Approach                                                                                | Trade-off                                                                                                                             |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| **A. One document per conversation, which the API treats like a small server (chosen)** | Reuses nearly all code. Needs a new document model and a clear line where servers and conversations differ.                           |
| B. A hidden private channel in a chat server                                            | Quickest. But admins see every channel, and the server document, which everyone in the drive can read, would show who writes to whom. |
| C. Only database tables                                                                 | No new model. But messages would no longer be signed operations, unlike all others.                                                   |

## How it works

**The document.** A new model `powerchat/conversation`: `kind` (`DIRECT` or `GROUP`), `name` (groups only), `createdBy`, and `participants` (wallet address, name, color, joined at). It lives in the Switchboard-only archive drive, protected, next to the message buckets.

**Messages** stay in Message Buckets. For a conversation, a bucket's `serverId` and `channelId` are both the conversation's id. So the message index, history, search, unread counts and files work without a change to stored data.

**One place decides.** `loadServer` gets a sibling: for a conversation it returns the same shape as for a server, with the participants as members, one private text channel, and one voice channel for later calls. The only role grants sending, reacting and voice. Nobody holds a managing permission, so no admin rule can ever apply.

**What isn't allowed on it.** Every API call states whether it takes a server only, or also a conversation. Joining, managing, banning, moderation and seeding take servers only and refuse a conversation. New calls take servers only unless they say otherwise.

**Who gets in.** For a conversation, `assertCanUseServer` asks one thing: is the caller, by their token, a participant? Access to a drive plays no part. This also covers files, live events, voice and notifications.

**In raw form.** As for private channels, each participant gets `READ` on the conversation and its buckets. Someone who leaves or is removed loses it.

## Rules

- **Whom one can write to:** a signed-in member of any server one is also in and not banned from. Checked when a conversation starts or grows, not later: it goes on when someone leaves the server.
- **Direct:** two people have exactly one, however often they start it and whoever does.
- **Group:** 3 to 10 people. Anyone in it can rename it and add people. Its creator can remove people. Anyone can leave.
- **Adding someone to a direct conversation** starts a new, empty group. Nobody gets to read the earlier messages.
- **Adding someone to a group** lets them read all of it. The dialog says so before.
- **Block:** someone blocked can't start a conversation with, write to or call the one who blocked them, and isn't told why. In a shared group both still see each other. Without this, anyone sharing a server could pester others.
- **Close:** takes a conversation off one's list until a new message arrives. Nothing is deleted.

## Names

Names are unique within one server only, so two people called Frank can meet here. A conversation shows the name a person had when it started, or took later in any chat, and always their short wallet address in its header and when starting it.

## In the app

- **Direct Messages** sits above the channels: conversations by latest message, with unread counts, online dots and a "+".
- Starting one: click a member, then **Message**; or "+", to pick one or several people.
- An open conversation looks like a channel. Its header has the names, search, and a menu: add people, rename, leave, close, block.
- It stays in the list when one opens another chat drive of the same Switchboard.
- Every conversation notifies of each message by default, not only of mentions, and can be muted.

## Live updates, notifications and badges

- **Live:** one new subscription, `powerChatMyEvents`, carries the events of all of one's conversations. Per-server streams stay as they are. Later it also carries ringing.
- **Notifications:** a device that gets them for any chat on this Switchboard gets them for conversations too. A tap opens the conversation in that device's chat drive. "Hide who wrote and what" applies.
- **Badge in Connect:** unread conversations count on one drive only, the chat drive last used on that device. Otherwise the app icon would count each of them once per drive.

## Finding conversations

The Message Index processor also indexes conversation documents, into two new tables: `conversations` and `participants`. If they are lost, they are rebuilt from the documents. Blocks, closed conversations and mutes are personal, so they stay in the API's own tables and out of any document.

## How we check it

- Unit tests: who may start, write, add, remove, rename; one direct conversation when both start it at the same moment; blocks; group size; every server-only call refuses a conversation.
- A test that goes through all API calls and fails if one doesn't state what it takes.
- Browser tests with four people: start, reply, file, reaction, search, unread, group, add, leave, block; the same list in two drives; a server admin and a drive manager see nothing, neither in the app nor through Switchboard's own API.
- Notifications with the app closed.
- A security review by a second reader before release, as for the server settings.

## Risks

- **A server-only call that forgets the difference** would open conversations to the wrong rules. Hence the explicit statement on each call and the test for it.
- **Load:** every chat window holds a second live stream.
- **An open Switchboard** (local development) believes any id, so nothing is private there. The app says so.
