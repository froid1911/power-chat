# Voice channels with real audio: design

Status: approved 2026-12-22. Planned as Power Chat 1.6.0 and a Vetra add-on.

## Why

Voice channels show who is there, but nobody can hear anyone. People should be able to join a room and talk, as in Discord, on any Vetra environment that switches voice on.

## Goals

- Join a voice channel and talk, on desktop and phone browsers. Designed for up to 50 people in a room.
- The Switchboard decides who gets in, by the roles and private channels that already exist.
- An environment owner turns voice on in vetra.io with one switch.
- Without a voice server, everything else in Power Chat works as today.

## Not included

- Camera, screen sharing, recording, phone dial-in, calls outside a channel.
- End-to-end encryption. Audio is encrypted on the way to the voice server and from it. In the add-on the same operator runs Switchboard, which would hand out the keys, and the voice server, so it would protect little. LiveKit can add it later.
- Networks that allow nothing but HTTPS on port 443. These need a further relay (TURN over TLS).
- Talking on an iPhone with the screen locked: not promised, to be tested.

## Approaches considered

| Approach                                                    | Trade-off                                                                              |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| **A. LiveKit, one server per environment (chosen)**         | Rooms, reconnecting and entry passes are ready-made. One more service to run.          |
| B. Direct calls between browsers, introduced by Switchboard | No voice server, but ends at about 8 people, and people see each other's IP addresses. |
| C. mediasoup                                                | More control, but we would write and maintain the server around it.                    |
| D. libp2p                                                   | Its browser connections carry data only, no audio tracks.                              |
| E. LiveKit inside the subgraph                              | Switchboard restarts would end every call, and a subgraph has no public UDP port.      |

One LiveKit server shared by all environments was ruled out: its API keys reach every room on it, so tenants would not be separated.

## How it works

1. Someone presses Join. Power Chat asks Switchboard for an entry pass.
2. Switchboard checks the person and signs a pass for that one room.
3. The browser connects to LiveKit with the pass. Audio flows between browser and LiveKit only, never through Switchboard.

## Power Chat

### Settings on Switchboard

| Name                 | Type   |                           |
| -------------------- | ------ | ------------------------- |
| `LIVEKIT_URL`        | var    | Public address, `wss://…` |
| `LIVEKIT_API_KEY`    | var    |                           |
| `LIVEKIT_API_SECRET` | secret | Never returned or logged  |

All three are optional and are added to the manifest. With all three set, `features.voice` is true. Any LiveKit works: the add-on, one's own, or LiveKit Cloud. Without them a voice channel says "Voice isn't set up on this Switchboard." and has no Join button.

### Entry pass

A new mutation `powerChatJoinVoice(serverId, channelId, userId, userName)` returns `{ url, token }`.

- On a Switchboard that checks identity, voice needs a Renown sign-in; a guest sees "Sign in to join voice." A guest is known only by an id that other members can see, so someone could take over a guest's place in a call. On an open Switchboard, guests may join.
- The channel must be a voice channel the person can see, and they need `CONNECT_VOICE`. That permission exists but was never enforced.
- In a private channel, READ lets someone listen only; WRITE and above may talk.
- The pass is a signed JWT (HS256, with Node's own crypto, no extra server library). It is good for one room and five minutes to connect, and allows microphone audio only.
- The room's name is random, kept by Switchboard per channel in its own table, so that it can be replaced (see below). The person's identity in it is their user id.
- One call per person. LiveKit knows this only within a room, so Switchboard remembers which room someone is in and removes them there when it issues a pass for another. The first device says "You joined from another device."
- A room holds at most 50 people. The 51st sees "This room is full."

### Losing access

Every 30 seconds Switchboard checks the people in open rooms: do they still have access to the drive (looked up by address, as the file route does), see the channel, and hold `CONNECT_VOICE`?

LiveKit keeps renewing the pass of everyone connected, and on a self-hosted server removing someone does not cancel it. So when someone has lost access, Switchboard gives the channel a new room name, moves everyone else over, and closes the old room. The others hear a short gap. The person removed is left with a pass for an empty room.

Removing a member who can still open the drive does not keep them out: the app makes them a member again, as it does for text today. A real ban is a separate feature.

The heartbeat applies the same check, so nobody can appear in a room they may not enter.

### In the app

- `lib/voice.ts` is the only file that knows LiveKit. It offers `join`, `leave`, `setMuted`, `setDeafened`, and a state to subscribe to: `idle`, `connecting`, `connected`, `reconnecting` or `failed` with a reason, plus who is speaking. Replacing LiveKit means replacing this file and the pass.
- `livekit-client` (about 170 KB compressed) loads only on the first Join.
- The mic stays off on joining. The browser asks for the microphone on the first unmute. If it is refused, one can still listen, and the app says how to allow it.
- Deafen silences everyone and turns the mic off, as today.
- The speaking ring works for everyone, not just oneself. It replaces today's separate microphone meter.
- Who is in a room keeps coming from presence, so people see it without joining. One counts as in the room only once connected. The join and leave sounds stay as they are.
- A dropped connection shows "Reconnecting…" and recovers by itself. If it can't, the app offers Join again.

### Staying in the call

Opening another drive closes the chat, but should not end the call. The call lives at page level, as the mic setting already does, and keeps its own heartbeat. While the chat is closed, a small bar in the corner shows the room, a mute button and Leave, so a live mic is never without a visible control. Power Chat draws the bar itself, so no Connect release is needed. Closing or reloading the tab ends the call.

## Vetra add-on "Voice Rooms"

It follows the Speckle add-on: an enum value `LIVEKIT`, the existing enable and disable actions, an `enabled` flag from gitops, and a chart component that is off by default.

- **Workload:** one `livekit/livekit-server` container, pinned version, one replica, no database or disk, on the Robot node.
- **Signalling:** `wss://<subdomain>-voice.vetra.io` through Traefik and the existing wildcard certificate.
- **Audio:** the load balancer can't be used for UDP, so audio goes straight to the Robot node's public address, on one UDP port and one TCP fallback port per environment.
- **Reaching those ports:** the container uses the node's own network, and the node's firewall gets one rule opening a fixed port range for voice. NodePorts are no option: since 30 October 2026 the cluster answers them on private addresses only, on purpose. That firewall file is installed on the node by hand, so someone with access to the node has to apply the rule. **Must be tested first.**
- **Its other ports:** on the node's network, LiveKit's signalling port also needs its own number per environment. It stays closed to the internet and is reached through Traefik only.
- **Port numbers:** given out centrally, so that no two environments share one. A clash must fail visibly.
- **Isolation:** network policies for an environment don't cover a container on the node's own network. That is acceptable only because the image is pinned and no tenant code runs in it.
- **Secrets:** API key and secret are generated in the cluster, as for Speckle, and passed to Switchboard with the URL.
- **vetra.io:** a "Voice Rooms" switch with a short note on what it costs.

Restarting the Robot node or the LiveKit container ends running calls. Browsers reconnect once it is back.

## Order of work

Each step needs its own go-ahead where it touches the cluster or publishes something.

1. **Trial on this computer** (throwaway): two browser tabs hear each other; memory and CPU with 20 simulated people, 5 of them talking.
2. **Network test on staging:** one LiveKit on the Robot node, reached from outside over UDP and over the TCP fallback, from a home network and from a phone on mobile data. It comes early because it is the biggest unknown.
3. **Power Chat 1.6.0.**
4. **The add-on**, on staging, then for knowledge-vault.

If step 2 fails, Power Chat still works with a LiveKit elsewhere, and we decide on hosting again.

## How we check it

- Unit tests: who gets a pass (role missing, private channel, listen only, not a voice channel, guest, no settings), what the pass contains, the heartbeat check, the new room after someone loses access, one call per person.
- Browser tests with Chromium's fake microphone against a real local LiveKit: sound arrives; mute and deafen stop it; the mic starts off; the second device takes over; reconnecting; changing drives with the bar shown; the room is full.
- By hand: Android and iPhone, Bluetooth headphones, echo on loudspeakers.
- The secret appears in no answer, log or build output.

## Risks

- UDP does not get through to the Robot node (step 2).
- All voice servers sit on one machine. A reboot ends every call.
- iPhones may cut audio in the background.
- Servers whose admins removed `CONNECT_VOICE` start to feel it. That is intended and goes in the release notes.
