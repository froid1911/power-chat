/**
 * Keeps the bots' keys closed: what the database holds is of no use without
 * the server's master key, and only for the bot it was meant for.
 */
import {
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  randomBytes,
} from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

type Env = Record<string, string | undefined>;

/** The one Powerhouse's workflows need too, so a server mostly has it. */
const MASTER_KEY = "PH_WORKFLOWS_SECRETS_MASTER_KEY";
/** Ours is made from it and good for nothing else. */
const LABEL = "power-chat/bot-keys/v1";
const VERSION = "v1.";
const IV = 12;
const TAG = 16;

export class KeyBox {
  /** Private for real: it can't get into a log with the box. */
  readonly #key: Buffer;

  private constructor(master: Buffer) {
    this.#key = Buffer.from(hkdfSync("sha256", master, "", LABEL, 32));
  }

  /** Null: this server can't keep keys. */
  static from(env: Env = process.env): KeyBox | null {
    const given = env[MASTER_KEY]?.trim();
    const master = given ? bytesOf(given) : ownMaster(env);
    return master && new KeyBox(master);
  }

  seal(value: string, boundTo: string): string {
    const iv = randomBytes(IV);
    const cipher = createCipheriv("aes-256-gcm", this.#key, iv);
    cipher.setAAD(Buffer.from(boundTo, "utf8"));
    const closed = Buffer.concat([
      cipher.update(value, "utf8"),
      cipher.final(),
    ]);
    return (
      VERSION +
      Buffer.concat([iv, cipher.getAuthTag(), closed]).toString("base64")
    );
  }

  /** Throws if it was sealed for something else, elsewhere, or changed. */
  open(sealed: string, boundTo: string): string {
    try {
      if (!sealed.startsWith(VERSION)) throw new Error();
      const all = Buffer.from(sealed.slice(VERSION.length), "base64");
      const decipher = createDecipheriv(
        "aes-256-gcm",
        this.#key,
        all.subarray(0, IV),
        { authTagLength: TAG },
      );
      decipher.setAAD(Buffer.from(boundTo, "utf8"));
      decipher.setAuthTag(all.subarray(IV, IV + TAG));
      return Buffer.concat([
        decipher.update(all.subarray(IV + TAG)),
        decipher.final(),
      ]).toString("utf8");
    } catch {
      throw new Error("The bot's key can't be opened on this server.");
    }
  }
}

const bytesOf = (hex: string): Buffer | null =>
  /^[0-9a-f]{64}$/i.test(hex) ? Buffer.from(hex, "hex") : null;

const DATABASES = [
  "DATABASE_URL",
  "PH_REACTOR_DATABASE_URL",
  "PH_SWITCHBOARD_DATABASE_URL",
];

/**
 * For work on one's own computer: a key in a file, beside the database it
 * belongs to. Powerhouse has such a file for its workflows, but makes it when
 * it likes; one of our own is there from the start and stays the same.
 *
 * Not where a server is meant to last: there the file could be gone with the
 * next start, and the bots' keys with it.
 */
function ownMaster(env: Env): Buffer | null {
  if (env.NODE_ENV === "production") return null;
  if (DATABASES.some((name) => /^postgres(ql)?:/i.test(env[name] ?? ""))) {
    return null;
  }
  const folder = join(env.PH_USER_DATA_DIR ?? process.cwd(), ".ph");
  const file = join(folder, "power-chat-bots.key");
  try {
    mkdirSync(folder, { recursive: true });
    // Fails if there is one, also if it was made just now.
    writeFileSync(file, `${randomBytes(32).toString("hex")}\n`, {
      mode: 0o600,
      flag: "wx",
    });
  } catch {
    // Then it is read, if that works.
  }
  try {
    chmodSync(file, 0o600);
    return bytesOf(readFileSync(file, "utf8").trim());
  } catch {
    return null;
  }
}
