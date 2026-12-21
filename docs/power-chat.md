# Power Chat

A chat app in the style of Discord, built on Powerhouse: servers, channels (text, voice and announcement), roles and permissions, replies, reactions, edits, search, typing indicators and presence. Its history is built to grow to millions of messages without getting slower.

## Run it

1. `npm run vetra`, or let a coding agent call any `reactor-mcp` tool.
2. Open Connect at the `connectUrl` in `.ph/vetra-runtime.json` (for this project `http://localhost:2463/`).
3. Open the **Power Chat** drive and pick a display name.

Each drive is one chat server, and Connect's drive list is the server list. To start another server, create a drive in Connect and choose **Power Chat** as its app. The first person to open it gets a server named after the drive, with channels, voice rooms and roles, and becomes its admin.

## Show it in five minutes

1. **Chat.** Post in `#general`. Use `**bold**`, `` `code` ``, `:fire:` and `@name`. Reply, react, edit and delete from the toolbar that appears when you hover over a message.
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

## Known limits and next steps

- **Voice audio** isn't connected. Voice rooms show who's there live; audio needs a media server such as LiveKit, with the API issuing join tokens after a permission check.
- **Identity** is a guest id per browser unless the user signs in with Renown. With `AUTH_ENABLED` the API takes the caller's address from the token instead of the client.
- **One Switchboard process.** The event bus is in memory; several replicas need a shared pub/sub such as Redis behind the same interface.
- **Production storage** should be Postgres (`PH_REACTOR_DATABASE_URL`, `DATABASE_URL`). PGlite caps write throughput, and a very long bulk import grows Vetra's memory.
- **Deleting a message hides it but keeps its text in the operation history.** Real erasure works on whole documents; options are compacting a bucket into a new one or encrypting message text with keys kept outside the history.
- **Very large servers.** Members live in the Chat Server document, which suits thousands of members, not hundreds of thousands. Reactor permission groups also cap at 1,000 members, which is why roles are evaluated by the API.
- **Layout** targets desktop widths.

## Where the code is

| Path                              | What it is                                                                                                    |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `document-models/chat-server/`    | Servers: profile, categories, channels, roles, members                                                        |
| `document-models/message-bucket/` | One bucket of a channel's history: post, edit, delete, react, seal                                            |
| `processors/message-index/`       | Builds the `buckets`, `messages` and `reactions` tables from bucket operations                                |
| `subgraphs/power-chat-api/`       | The API: history, search, posting with bucket rollover, permissions, presence, live events, synthetic history |
| `editors/power-chat/`             | The drive app: the chat UI                                                                                    |
| `hosts/switchboard/host.js`       | Declares the Power Chat and Power Chat Archive drives                                                         |
