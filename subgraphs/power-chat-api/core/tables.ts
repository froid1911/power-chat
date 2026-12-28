/**
 * The tables this package keeps, a namespace for each concern. Each is made
 * when it is first asked for, and tried again if that failed. Some are made
 * where they are used: the bots' and the webhooks' in hosting/, those of
 * previews in links/, and pins in messages/pinning.ts.
 */
import type { Subgraph } from "@powerhousedao/reactor-api";
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { ARCHIVE_DRIVE_SLUG } from "../../../processors/message-index/config.js";
import { MessageIndex } from "../../../processors/message-index/index.js";
import {
  CATCHING_UP_NAMESPACE,
  CatchingUp,
  type CatchingUpDB,
  setUpCatchingUp,
} from "../catching-up.js";
import {
  type ChannelPicturesDB,
  setUpChannelPictures,
} from "../channel-pictures.js";
import {
  CONVERSATIONS_NAMESPACE,
  type PersonalDB,
  setUpPersonal,
} from "../conversations.js";
import {
  MODERATION_NAMESPACE,
  type ModerationDB,
  setUpModeration,
} from "../moderation.js";
import {
  PROFILES_NAMESPACE,
  type ProfilesDB,
  setUpProfiles,
} from "../profile-store.js";
import { PUSH_NAMESPACE, type PushDB, setUpPush } from "../push-store.js";
import { READS_NAMESPACE, type ReadsDB, setUpReads } from "../reads.js";
import {
  RECORDING_NAMESPACE,
  type RecordingStore,
  setUpRecording,
} from "../recording-store.js";
import {
  setUpSpoken,
  SPOKEN_NAMESPACE,
  type SpokenDB,
} from "../spoken/spoken-store.js";
import { setUpVoice, VOICE_NAMESPACE, type VoiceDB } from "../voice.js";

/** What {@link Tables} needs of the rest of the chat. */
export type TablesDeps = {
  readonly relationalDb: Subgraph["relationalDb"];
};

/** Hands out the tables, set up. */
export class Tables {
  constructor(private readonly deps: TablesDeps) {}

  /** A namespace with its tables; `failed` when there is none to keep. */
  private async open<Schema>(
    namespace: string,
    setUp: (db: IRelationalDb<Schema>) => Promise<void>,
    failed: () => void,
  ): Promise<IRelationalDb<Schema>> {
    try {
      const made = await this.deps.relationalDb.createNamespace(namespace);
      // Its type follows from what `setUp` makes in it.
      const db = made as unknown as IRelationalDb<Schema>;
      await setUp(db);
      return db;
    } catch (error) {
      failed();
      throw error;
    }
  }

  index() {
    return MessageIndex.query(ARCHIVE_DRIVE_SLUG, this.deps.relationalDb);
  }

  private readsDb: Promise<IRelationalDb<ReadsDB>> | null = null;

  /** Where read positions are kept: the API's own namespace, set up once. */
  reads(): Promise<IRelationalDb<ReadsDB>> {
    return (this.readsDb ??= this.open(READS_NAMESPACE, setUpReads, () => {
      this.readsDb = null;
    }));
  }

  private moderationDb: Promise<IRelationalDb<ModerationDB>> | null = null;

  /** Bans, and which servers take no guests, set up once. */
  moderation(): Promise<IRelationalDb<ModerationDB>> {
    return (this.moderationDb ??= this.open(
      MODERATION_NAMESPACE,
      setUpModeration,
      () => {
        this.moderationDb = null;
      },
    ));
  }

  private picturesDb: Promise<IRelationalDb<ChannelPicturesDB>> | null = null;

  channelPictures(): Promise<IRelationalDb<ChannelPicturesDB>> {
    return (this.picturesDb ??= this.open(
      "power-chat-channel-pictures",
      setUpChannelPictures,
      () => {
        this.picturesDb = null;
      },
    ));
  }

  private profilesDb: Promise<IRelationalDb<ProfilesDB>> | null = null;

  /** What Renown said last, and members' earlier names, set up once. */
  profiles(): Promise<IRelationalDb<ProfilesDB>> {
    return (this.profilesDb ??= this.open(
      PROFILES_NAMESPACE,
      setUpProfiles,
      () => {
        this.profilesDb = null;
      },
    ));
  }

  private spokenDb: Promise<IRelationalDb<SpokenDB>> | null = null;

  /** What is noted before a message is written: see spoken/. */
  spoken(): Promise<IRelationalDb<SpokenDB>> {
    return (this.spokenDb ??= this.open(SPOKEN_NAMESPACE, setUpSpoken, () => {
      this.spokenDb = null;
    }));
  }

  private personalDb: Promise<IRelationalDb<PersonalDB>> | null = null;

  /** Whom people blocked, and what they closed, set up once. */
  personal(): Promise<IRelationalDb<PersonalDB>> {
    return (this.personalDb ??= this.open(
      CONVERSATIONS_NAMESPACE,
      setUpPersonal,
      () => {
        this.personalDb = null;
      },
    ));
  }

  private catchingUpDb: Promise<IRelationalDb<CatchingUpDB>> | null = null;

  /** Knows what is stored and not in the index yet. */
  readonly catchingUp = new CatchingUp(
    () => this.index(),
    () => {
      return (this.catchingUpDb ??= this.open(
        CATCHING_UP_NAMESPACE,
        setUpCatchingUp,
        () => {
          this.catchingUpDb = null;
        },
      ));
    },
  );

  private voiceDb: Promise<IRelationalDb<VoiceDB>> | null = null;

  /** Which LiveKit room each voice channel uses, set up once. */
  voices(): Promise<IRelationalDb<VoiceDB>> {
    return (this.voiceDb ??= this.open(VOICE_NAMESPACE, setUpVoice, () => {
      this.voiceDb = null;
    }));
  }

  private recordingDb: Promise<RecordingStore> | null = null;

  recordings(): Promise<RecordingStore> {
    return (this.recordingDb ??= this.open(
      RECORDING_NAMESPACE,
      setUpRecording,
      () => {
        this.recordingDb = null;
      },
    ));
  }

  private pushDb: Promise<IRelationalDb<PushDB>> | null = null;

  /** Where push subscriptions and choices are kept, set up once. */
  pushes(): Promise<IRelationalDb<PushDB>> {
    return (this.pushDb ??= this.open(PUSH_NAMESPACE, setUpPush, () => {
      this.pushDb = null;
    }));
  }
}
