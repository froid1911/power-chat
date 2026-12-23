# Recording and transcribing meetings: design

Status: approved 2026-12-22. Planned as Power Chat 1.11.0 plus a switch in the LiveKit add-on; the knowledge vault follows as a second step.

## Why

What is said in a call is lost once it ends. People should be able to record a meeting, read afterwards who said what, and have it land in the knowledge vault without copying anything by hand.

## Goals

- Record a voice room with one click, openly, and only the people who agreed.
- A transcript with names and times a few minutes after the meeting. English first.
- Listen to a passage again when the text is unclear.
- Whoever can't see the room can't see its recordings either.
- Everything else works as today where recording isn't set up.

## Not included

- Video and shared screens. The same recorder can add them later, at a much higher CPU cost.
- Live text during the call.
- Recording direct calls.
- Correcting the transcript by hand, and word lists for names.

## Approaches considered

| Approach                                                  | Trade-off                                                                                                                                                       |
| --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **A. LiveKit Egress, one audio file per person (chosen)** | Names come for free, audio can be replayed and transcribed again, a crashed browser loses nothing already recorded. Needs a recorder and Redis per environment. |
| B. LiveKit Egress, the whole room in one picture          | Also has video, but runs a Chrome per meeting (LiveKit asks for 4 CPUs), and who spoke has to be guessed.                                                       |
| C. Each browser sends its own microphone                  | No extra servers and live text, but nothing to replay, and it relies on every browser.                                                                          |

For the text: **OpenRouter with `cohere/transcribe-2` (chosen)**, about $0.09 per hour of audio, requested without storage. Our own server on Hetzner worked in a test (Parakeet: 15 minutes in 3.5 minutes on 8 threads) and stays an option; the address and the model are settings.

## Measured

LiveKit Egress 1.15.0, one track recording per person, on a laptop:

- 20 people at once: 0.83 of a core and 470 MB, all 20 files complete. Idle: 15 MB.
- By default the recorder reserves a whole CPU per person and refuses the rest ("not enough CPU"). `cpu_cost.track_cpu_cost` has to be set; 0.03 worked for the test.
- A muted stretch becomes silence, so times stay right. Tested by muting on the server. Muting and unmuting in the app, which switches the microphone off, still has to be tested.

## How it works

1. Someone with the right to manage channels presses **Record** in the room.
2. Everyone sees a red sign and is asked: "This meeting is being recorded. Your voice is stored for 30 days and transcribed by OpenRouter and Cohere." **Agree** or **Don't record me**. People who join later are asked too. Until someone agrees, they aren't recorded.
3. Switchboard starts one recording for each microphone whose owner agreed. The files go straight to object storage.
4. It ends when the person who started it or a channel manager stops it, when the room is empty, or after 4 hours.
5. Switchboard transcribes the files and writes a meeting document.

## Power Chat

### Settings on Switchboard

| Name                                                                                   |                                                                                    |
| -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `RECORDING_S3_ENDPOINT`, `_REGION`, `_BUCKET`, `_PREFIX`, `_ACCESS_KEY`, `_SECRET_KEY` | Where the recorder puts the files                                                  |
| `OPENROUTER_API_KEY`                                                                   | Secret. The environment's own key, see below                                       |
| `TRANSCRIPTION_API_KEY`                                                                | Secret, optional. Used instead of it, to keep meetings out of a Studio's AI budget |
| `TRANSCRIPTION_URL`, `TRANSCRIPTION_MODEL`                                             | Default: OpenRouter and `cohere/transcribe-2`                                      |
| `RECORDING_KEEP_DAYS`                                                                  | Default 30                                                                         |

The Record button shows only with voice, storage and a transcription key all set.

### Recording

- State lives in tables, not in memory: the recording, who agreed, and one row per file with its start time. After a restart Switchboard compares them with the recorder's own list.
- A person can have several files: joining again, or a replaced room, gives a new microphone track. The app reports its track after agreeing; Switchboard checks with LiveKit that it belongs to that person. The 30-second room check catches what was missed.
- Withdrawing consent works at any time, after the meeting and without access to the room too. It stops that person's recording at once and deletes their files and words.
- Only the window that is in the call can agree for a person.
- Recordings of a deleted channel or server are deleted.
- Someone who loses access to the room is moved out as today; the others continue in the new room under the same recording.

### Transcribing

- Each file is cut into short pieces at pauses, long silences are left out, and each piece keeps its start time. Silence costs money and makes models invent text.
- OpenRouter is called with zero data retention required. If no such provider is available the call fails; it never falls back to one that stores.
- Failed pieces are tried again with growing waits. After a day the meeting shows what is missing and offers **Try again** while the audio exists.
- Audio never goes through the chat's own attachments, and file names contain no personal names.

### The meeting document and its text

A new type `powerchat/meeting` in the protected archive says that a call was recorded: server, channel, title, start, end, and whether its text is ready. A workflow can start from it.

**Changed after the security review:** the text itself, and who spoke, are kept in Power Chat's own tables, not in the document. A document keeps in its history what was deleted from it, so words deleted there would not be gone. The API gives the text to whoever can see the room, the same rule as for messages.

The room gets a list of its recordings. A meeting opens as text with names and times; a click on a line plays it. Audio is served by Switchboard after the same check, never as a public link.

Whoever started the recording or administers the server can delete it, audio and text.

### Deleting

Audio is removed after 30 days by Switchboard. The text stays until someone deletes it.

## The LiveKit add-on

- A **Recording** switch, off by default. On, it adds the recorder and a small Redis, both reachable only inside the environment, and connects LiveKit to that Redis. Turning it on or off restarts LiveKit, which briefly interrupts calls.
- Requests: 100m CPU and 256 MB; limits: 2 CPUs and 1 GB. To be confirmed by a test on the cluster.
- Storage: **a small one of its own in each environment**, next to the recorder, with a generated key and a disk of 10 GB. Hetzner's storage keys can only be made by hand in its console, up to 200 per project, so a switch couldn't hand them out. 10 GB hold at least 170 hours of speech without a pause.
- **The OpenRouter key is per environment.** Vetra's key broker (`vetra-llm`) already gives a Studio environment its own `OPENROUTER_API_KEY` with a monthly limit, and the chart hands every environment secret to Switchboard, so Power Chat finds it without any setup. Elsewhere the owner enters one in the environment's settings. When the limit is reached, transcription waits and the meeting says why; the audio is kept meanwhile. Our shared key isn't used, because an environment's administrators could read it.

## Second step: the knowledge vault

A workflow starts when a meeting is ready, has a text model write a summary, and adds a source of type `TRANSCRIPT` with a task for the vault's pipeline. Meetings from private rooms, or with an incomplete transcript, go there only when someone presses **Send to vault**. How it was built: [Meetings in a knowledge vault](../../power-chat.md#meetings-in-a-knowledge-vault).

## Before anyone uses it

Recording people without their consent is a criminal offence in Germany (§ 201 StGB), and consent at work has its own rules. The agreement text and the 30 days need a look by someone who knows the law. OpenRouter and Cohere process the audio outside the EU.

## Tests

- Unit: who may start, stop, read and delete; consent and withdrawing it; cutting at pauses; retries; deletion.
- With a real LiveKit, recorder and storage: three people, one declines, one mutes and unmutes, one leaves and rejoins, Switchboard restarts in the middle. Checked: nobody unrecorded has a file, and lines are at the right time.
- With the real OpenRouter: a made-up conversation, never a real meeting.
- A security review before release.

## Order

1. Power Chat: recording, transcription, meeting document.
2. The add-on's recorder, storage and switch.
3. Test on one environment, then release.
4. The vault workflow.
