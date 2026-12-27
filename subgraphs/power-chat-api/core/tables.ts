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
  type RecordingDB,
  type RecordingStore,
  setUpRecording,
} from "../recording-store.js";
import { setUpVoice, VOICE_NAMESPACE, type VoiceDB } from "../voice.js";

/** What {@link Tables} needs of the rest of the chat. */
export type TablesDeps = {
  readonly relationalDb: Subgraph["relationalDb"];
};

/** Hands out the tables, set up. */
export class Tables {
  constructor(private readonly deps: TablesDeps) {}

  index() {
    return MessageIndex.query(ARCHIVE_DRIVE_SLUG, this.deps.relationalDb);
  }

  private readsDb: Promise<IRelationalDb<ReadsDB>> | null = null;

  /** Where read positions are kept: the API's own namespace, set up once. */
  reads(): Promise<IRelationalDb<ReadsDB>> {
    this.readsDb ??= (async () => {
      const db =
        await this.deps.relationalDb.createNamespace<ReadsDB>(READS_NAMESPACE);
      await setUpReads(db);
      return db;
    })().catch((error: unknown) => {
      this.readsDb = null;
      throw error;
    });
    return this.readsDb;
  }

  private moderationDb: Promise<IRelationalDb<ModerationDB>> | null = null;

  /** Bans, and which servers take no guests, set up once. */
  moderation(): Promise<IRelationalDb<ModerationDB>> {
    this.moderationDb ??= (async () => {
      const db =
        await this.deps.relationalDb.createNamespace<ModerationDB>(
          MODERATION_NAMESPACE,
        );
      await setUpModeration(db);
      return db;
    })().catch((error: unknown) => {
      this.moderationDb = null;
      throw error;
    });
    return this.moderationDb;
  }

  private profilesDb: Promise<IRelationalDb<ProfilesDB>> | null = null;

  /** What Renown said last, and members' earlier names, set up once. */
  profiles(): Promise<IRelationalDb<ProfilesDB>> {
    this.profilesDb ??= (async () => {
      const db =
        await this.deps.relationalDb.createNamespace<ProfilesDB>(
          PROFILES_NAMESPACE,
        );
      await setUpProfiles(db);
      return db;
    })().catch((error: unknown) => {
      this.profilesDb = null;
      throw error;
    });
    return this.profilesDb;
  }

  private personalDb: Promise<IRelationalDb<PersonalDB>> | null = null;

  /** Whom people blocked, and what they closed, set up once. */
  personal(): Promise<IRelationalDb<PersonalDB>> {
    this.personalDb ??= (async () => {
      const db = await this.deps.relationalDb.createNamespace<PersonalDB>(
        CONVERSATIONS_NAMESPACE,
      );
      await setUpPersonal(db);
      return db;
    })().catch((error: unknown) => {
      this.personalDb = null;
      throw error;
    });
    return this.personalDb;
  }

  private catchingUpDb: Promise<IRelationalDb<CatchingUpDB>> | null = null;

  /** Knows what is stored and not in the index yet. */
  readonly catchingUp = new CatchingUp(
    () => this.index(),
    () => {
      this.catchingUpDb ??= (async () => {
        const db = await this.deps.relationalDb.createNamespace<CatchingUpDB>(
          CATCHING_UP_NAMESPACE,
        );
        await setUpCatchingUp(db);
        return db;
      })().catch((error: unknown) => {
        this.catchingUpDb = null;
        throw error;
      });
      return this.catchingUpDb;
    },
  );

  private voiceDb: Promise<IRelationalDb<VoiceDB>> | null = null;

  /** Which LiveKit room each voice channel uses, set up once. */
  voices(): Promise<IRelationalDb<VoiceDB>> {
    this.voiceDb ??= (async () => {
      const db =
        await this.deps.relationalDb.createNamespace<VoiceDB>(VOICE_NAMESPACE);
      await setUpVoice(db);
      return db;
    })().catch((error: unknown) => {
      this.voiceDb = null;
      throw error;
    });
    return this.voiceDb;
  }

  private recordingDb: Promise<RecordingStore> | null = null;

  recordings(): Promise<RecordingStore> {
    this.recordingDb ??= (async () => {
      const db =
        await this.deps.relationalDb.createNamespace<RecordingDB>(
          RECORDING_NAMESPACE,
        );
      await setUpRecording(db);
      return db;
    })().catch((error: unknown) => {
      this.recordingDb = null;
      throw error;
    });
    return this.recordingDb;
  }

  private pushDb: Promise<IRelationalDb<PushDB>> | null = null;

  /** Where push subscriptions and choices are kept, set up once. */
  pushes(): Promise<IRelationalDb<PushDB>> {
    this.pushDb ??= (async () => {
      const db =
        await this.deps.relationalDb.createNamespace<PushDB>(PUSH_NAMESPACE);
      await setUpPush(db);
      return db;
    })().catch((error: unknown) => {
      this.pushDb = null;
      throw error;
    });
    return this.pushDb;
  }
}
