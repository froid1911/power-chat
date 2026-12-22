# Push Notifications Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Mentions and replies in Power Chat reach people in another tab, with Connect closed, and on phones.

**Architecture:** Connect ships a small push worker, registered once per sender key, and functions for apps to subscribe. Power Chat's API stores subscriptions and sends the pushes itself after a post. Connect also totals its drive badges for the app icon and tab title.

**Tech stack:** Service workers, Web Push (VAPID), Vite, React 19, Kysely relational namespaces, `web-push` 4.0.0 (named exports only: `import * as webpush`).

**Spec:** `docs/superpowers/specs/2026-12-22-push-notifications-design.md`

## Global constraints

- Tasks 1-4 are in the powerhouse monorepo, on a new branch from `feat/connect-drive-badges`. Tasks 5-10 are in power-chat.
- **Tasks 1-10 start only after the phone test in Task 0 passes.**
- Subscribing needs `request.user.address`. `actor()` and `viewerId` are never used for it.
- The VAPID private key and full endpoints are never returned or logged.
- Never edit `gen/` or `.ph/` by hand. Use `ph` or `pnpm exec ph-cli`, never `npx ph`.
- Commits, pushes, publishing and each release need Frank's explicit approval. `ph migrate` drops the `@powerhousedao/shared` peer: add it back.

## Review focus

- The same browser signs in with a second wallet: the first wallet's messages must stop arriving there (Task 6).
- Access removed during the 5-second wait: no push (Task 7).
- A long-open background tab: must not count as active (Task 8).
- Connect hosted under a base path such as `/connect/`: worker scope, icon and links must include it (Tasks 1, 2).
- Push fails or the push service hangs: posting is unaffected (Task 7).

---

### Task 0: Phone test

**Files:** `/home/f/projects/push-phone-test` (throwaway, outside both repos)

- [x] Build the page, two scoped workers and the sender; check locally in Chromium
- [ ] Give it an HTTPS address the phones can open (needs Frank's approval)
- [ ] iPhone, installed to the Home Screen: Key A and Key B both arrive with the app closed and the phone locked; each tap shows its own channel
- [x] Pixel 8a with Brave: both keys arrived, taps opened the right channel (2026-12-22)
- [ ] Pixel 8a: the drive icon shows; the `badge` replaces Brave's logo; whether an installed app shows its own name instead of the browser's, in Brave and Chrome
- [ ] Take the address down and record the results in the spec. If iOS fails, stop and revise the spec.

## Part 1: Connect 6.3.4

### Task 1: The push worker

**Files:**

- Create: `packages/builder-tools/connect-utils/service-worker/push-worker.js` (plain JS, no imports; the folder is already copied to dist)
- Modify: `packages/builder-tools/connect-utils/vite-plugins/pwa.ts`
- Test: `packages/builder-tools/connect-utils/service-worker/push-worker.test.ts`, `vite-plugins/pwa.e2e.test.ts`

**Produces:** `<base>push-worker.js`; payload `{ title: string; body?: string; tag?: string; path?: string; icon?: string; silent?: boolean }`, `icon` being a drive id; window message `{ type: "PH_OPEN_PATH", url: string }`

- [ ] **Step 1: Failing tests.** Run the worker source in a `node:vm` context with a fake `self`:
  - a push shows its title, body, tag and silent flag, and calls `setAppBadge()` with no number
  - `icon` with a kept PNG shows that PNG; without one, or if the cache fails, shows `<base>pwa-192x192.png`
  - every notification sets `badge` to `<base>push-badge.png`, a 96px white shape on transparent (add the asset to Connect)
  - a push that isn't JSON still shows "New message"
  - a click with a window open posts `PH_OPEN_PATH` and focuses it; with none, calls `openWindow`
  - `path` values `https://evil.example/x`, `//evil.example`, `javascript:alert(1)` and `/other` under base `/connect/` all open the base URL
  - e2e build: `push-worker.js` is in dist and not in the precache list; with `offlineEnabled: false` it isn't emitted
- [ ] **Step 2:** `pnpm vitest run push-worker pwa.e2e` in `packages/builder-tools`. Expected: FAIL, file missing.
- [ ] **Step 3:** Write the worker, taking its base from `new URL("./", self.location.href)`, and a `connectPushWorkerPlugin()` that emits it as an asset. Add it to `globIgnores`.
- [ ] **Step 4:** Same command. Expected: PASS. Commit.

### Task 2: Functions for apps

**Files:**

- Create: `packages/reactor-browser/src/push/index.ts`, `push/push.test.ts`
- Modify: `packages/reactor-browser/index.ts`

**Produces:**

```ts
type PushSupport = "ready" | "install-first" | "denied" | "unsupported";
function pushSupport(): PushSupport;
function subscribeToPush(publicKey: string): Promise<PushSubscriptionJSON>;
function currentPushSubscription(
  publicKey: string,
): Promise<PushSubscriptionJSON | null>;
function keepPushIcon(driveId: string, icon: string): Promise<boolean>; // cache "ph-push-icons", false if it can't be drawn
function unsubscribeFromPush(publicKey: string): Promise<string | null>; // the endpoint removed
```

- [ ] **Step 1: Failing tests:**
  - two keys register two scopes, `<base>push/<first 16 hex of SHA-256(key)>/`, and the same key reuses its scope
  - iOS outside standalone mode gives `"install-first"`; blocked permission gives `"denied"`; no controlling main worker (development, or offline support off) gives `"unsupported"`
  - `subscribeToPush` rejects when permission isn't granted, and registers nothing
  - `keepPushIcon` stores a PNG data URL in cache `ph-push-icons` at `<base>push/icons/<encoded id>`, skips an unchanged icon, and returns false instead of throwing when the image can't be read
  - `unsubscribeFromPush` leaves the other key's registration alone
- [ ] **Step 2:** `pnpm vitest run push` in `packages/reactor-browser`. Expected: FAIL.
- [ ] **Step 3:** Implement. Ask permission before any other `await`, or Safari loses the click. Wait for the registration to be active before subscribing.
- [ ] **Step 4:** Expected: PASS. Commit.

### Task 3: Opening the right page from a tap

**Files:** Modify `apps/connect/src/components/app.tsx`. Create `apps/connect/src/utils/open-from-push.ts` and its test.

**Consumes:** `PH_OPEN_PATH` from Task 1. **Produces:** `initOpenFromPush(navigate: (href: string) => void): () => void`

- [ ] **Step 1: Failing tests:** a same-origin message navigates without a reload; another origin is ignored; `/d/chat?channel=abc` keeps its query through the drive route.
- [ ] **Step 2:** Run in `apps/connect`. Expected: FAIL.
- [ ] **Step 3:** Listen on `navigator.serviceWorker` and use the router's navigate.
- [ ] **Step 4:** Expected: PASS. Commit.

### Task 4: Badge total

**Files:**

- Create: `apps/connect/src/generic/badge-total.ts`, `badge-total.test.ts`
- Modify: `apps/connect/src/generic/drive-badge.tsx`, `packages/connect-core/src/router/titles.ts`

**Produces:** `reportDriveBadge(driveId: string, count: number): void`, `useBadgeTotal(): number`, `titleWithBadge(title: string, total: number): string`

- [ ] **Step 1: Failing tests:** one drive shown both on the home page and in the sidebar counts once; two drives add up; an unread-only drive adds 0; a removed drive leaves the total; 0 calls `clearAppBadge`; titles read "(3) Chat · Connect" and "(99+) …"; no Badging API doesn't throw.
- [ ] **Step 2:** Expected: FAIL.
- [ ] **Step 3:** Implement with a module store and `useSyncExternalStore`. Refresh the title the way a drive rename does today.
- [ ] **Step 4:** Expected: PASS. Run the full builder-tools, reactor-browser and connect suites and compare failures with the branch base. Add an academy page beside `10-show-a-drive-badge.md`. Commit.

Then a 6.3.4 staging release, with approval, for Part 2 to build on.

## Part 2: Power Chat 1.4.0

### Task 5: Keys, subscriptions and preferences

**Files:** Create `subgraphs/power-chat-api/push-store.ts`, `push-store.test.ts` (set up like `reads.test.ts`)

**Produces:**

```ts
const PUSH_NAMESPACE = "power-chat-push";
type Level = "ALL" | "MENTIONS" | "NOTHING";
type Subscription = { endpoint: string; userId: string; serverId: string; p256dh: string; auth: string; drivePath: string; hideText: boolean };
setUpPush(db): Promise<void>;
vapidKeys(db): Promise<{ publicKey: string; privateKey: string }>;
saveSubscription(db, s: Subscription, now: string): Promise<void>;
removeSubscription(db, endpoint: string, userId?: string): Promise<void>;
subscriptionsFor(db, serverId: string): Promise<Subscription[]>;
setPreference(db, userId, serverId, channelId: string | "", change: { level?: Level; mutedUntil?: string | null }): Promise<void>; // "forever" or a time
levelFor(db, serverId, channelId, userIds: string[], now: string): Promise<Map<string, Level>>; // NOTHING while muted
mutesOf(db, userId, serverId, now: string): Promise<{ server: string | null; channels: Record<string, string> }>;
```

One browser can watch several servers, so the subscriptions key is (`endpoint`, `server_id`).

- [ ] **Step 1: Failing tests:** two simultaneous first calls give the same key pair; an 11th device removes the oldest; the default level is `MENTIONS`; a muted channel or server beats `ALL`; a mute ends at its time and the old level returns; one person can't remove another's subscription.
- [ ] **Step 2:** `pnpm vitest run push-store`. Expected: FAIL.
- [ ] **Step 3:** Add `web-push` 4.0.0 and implement. Update the spec's subscription key.
- [ ] **Step 4:** Expected: PASS. Commit.

### Task 6: API

**Files:** Modify `subgraphs/power-chat-api/index.ts`, `schema.ts`. Create `push-endpoint.ts`, `push-api.test.ts`.

**Produces:**

- `knownPushHost(endpoint: string): boolean`
- query `powerChatPushSettings(serverId)`: `{ publicKey, level, mutedUntil, mutedChannels: [{ channelId, until }] }`
- mutations `powerChatPushSubscribe(serverId, endpoint, p256dh, auth, drivePath, hideText)`, `powerChatPushUnsubscribe(endpoint)`, `powerChatPushLevel(serverId, level)`, `powerChatMute(serverId, channelId, until)`. Muting needs a verified wallet but no subscription

- [ ] **Step 1: Failing tests:**
  - refused: no token, and no token with a claimed wallet; someone who isn't a member of the server
  - refused endpoints: `http:`, a port, a user name in the URL, `localhost`, `fcm.googleapis.com.evil.com`, `evilpush.apple.com`
  - accepted: every host in the spec, including `web.push.apple.com`
  - `drivePath` must start with one `/`
  - a second wallet subscribing the same endpoint removes the first wallet's rows for it on every server
- [ ] **Step 2:** Expected: FAIL.
- [ ] **Step 3:** Implement, using `assertCanUseServer` and `request.user.address`.
- [ ] **Step 4:** Expected: PASS. Commit.

### Task 7: Choosing who, and sending

**Files:** Create `subgraphs/power-chat-api/push-send.ts`, `push-send.test.ts`. Modify `index.ts` after `publish({ kind: "MESSAGE_CREATED" … })` in `powerChatPost`.

**Consumes:** Tasks 5 and 6, `mentions()`, `hiddenChannelIds()`, `authorizationService.canRead(driveId, address)`

**Produces:** `notifyPosted(message, deps): Promise<void>`, with `deps = { now, wait, send, subscriptions, levels, isActive, hasRead, isDeleted, canSee }`, so tests use a fake clock and sender

- [ ] **Step 1: Failing tests:**
  - @name, @everyone and a reply reach `MENTIONS`; a plain message reaches only `ALL`; the author never gets one
  - active, already read, or deleted during the wait: nothing is sent
  - removed from the private channel, or from the drive, during the wait: nothing is sent
  - five plain messages in a second give one push, then one "#general: 5 new messages" update, silent
  - a mention inside the 30 seconds still makes a sound
  - every push carries the drive id as `icon`
  - `hideText` sends only "New message in #general"
  - 404 or 410 twice, 10 seconds apart, removes the subscription; once, then 201, keeps it; 500 is tried once more; 500 and a timeout keep it; none rejects
  - the post's answer comes back before anything is sent
- [ ] **Step 2:** Expected: FAIL.
- [ ] **Step 3:** Implement. TTL 14400, a 10-second timeout, at most 20 sends at once, topic from a hash of the channel id. Call it with `void … .catch(log)`.
- [ ] **Step 4:** Expected: PASS. Commit.

### Task 8: Who is active

**Files:** Modify `subgraphs/power-chat-api/index.ts` (`powerChatHeartbeat`), `editors/power-chat/lib/api.ts`, `lib/chat.tsx`. Create `subgraphs/power-chat-api/active.ts`, `editors/power-chat/lib/active.ts`, and a test for each.

**Produces:** heartbeat arguments `windowId: String`, `active: Boolean`; `noteActive(userId, windowId, active, at)`; `isActive(userId, at): boolean`; `useActive(): boolean`

- [ ] **Step 1: Failing tests:** one active window of two makes the person active; an inactive report ends that window at once and leaves the other; 20 seconds of silence ends it; `useActive` needs focus and input within 2 minutes; a change of focus sends a heartbeat immediately; an unverified caller can't mark a wallet active.
- [ ] **Step 2:** Expected: FAIL.
- [ ] **Step 3:** Implement. **Step 4:** Expected: PASS. Commit.

### Task 9: Settings in the app

**Files:** Create `editors/power-chat/lib/push.ts`, `lib/push.test.ts`, `components/NotificationSettings.tsx`. Modify `ChatView.tsx`, `App.tsx`, `icons.tsx`, `lib/api.ts`.

**Consumes:** Task 2's functions and Task 6's API. **Produces:** `usePush(serverId)`: `{ support, on, level, muted, hideText, turnOn, turnOff, setLevel, setMuted, setHideText, error }`

- [ ] **Step 1: Failing tests:** turning on, and opening a drive that is on, keep the drive's icon; opening a drive that is on saves the current subscription again; permission is never asked on load; a refused API call unsubscribes the browser again; signing out unsubscribes and removes the row while the token still works; a muted server or channel shows no unread mark, on the drive badge too, but keeps its mention count; `?channel=<id>` opens that channel, and one the person can't see opens the default.
- [ ] **Step 2:** Expected: FAIL.
- [ ] **Step 3:** Implement the bell and dialog with the spec's texts for iOS, a blocked permission, and guests ("Sign in to get notifications").
- [ ] **Step 4:** Expected: PASS. Check it at desktop width and at 390px. Commit.

### Task 10: End to end

- [ ] Update `docs/power-chat.md` and set the version to 1.4.0.
- [ ] `ph migrate` to the 6.3.4 staging build; oxfmt, oxlint, tsc, the full vitest suite, `ph model check`, `ph build --release` (0 `reactor-browser` imports in the server bundle, `web-push` resolvable by a Switchboard that installs the package).
- [ ] On staging with two wallets and a real phone: mention while closed; read on desktop within 5 seconds; background tab; private channel removal; mute; sign out.
- [ ] One review of the whole branch, then ask for approval to release Connect 6.3.4, and separately Power Chat 1.4.0.
