import { Buffer } from 'node:buffer'

import type { SettingManager } from '@olivierzal/melcloud-api'

/**
 * Text in, opaque text out, and back: what keeps a session unreadable
 * where it is stored. A payload is bound to the context it was written
 * under, and read back under that context only.
 */
export interface Cipher {
  /**
   * Reads a payload {@link Cipher.encrypt} wrote under the same context.
   * @returns The text, or `null` for a payload this key cannot read, or
   * that another context wrote.
   */
  readonly decrypt: (payload: string, context: string) => Promise<string | null>
  /**
   * Makes a text unreadable without the key and the context.
   * @returns The payload to store.
   */
  readonly encrypt: (text: string, context: string) => Promise<string>
}

/**
 * The credentials of a MELCloud account, as the Worker's secrets hold them.
 */
export interface Credentials {
  /**
   * The account's password.
   */
  readonly password: string
  /**
   * The name the account signs in with.
   */
  readonly username: string
}

/**
 * The slice of a key-value namespace the session store needs: Cloudflare's
 * `KVNamespace` fits it.
 */
export interface KeyValueStore {
  /**
   * Removes a key.
   */
  readonly delete: (key: string) => Promise<void>
  /**
   * Reads a key.
   * @returns The value, or `null` when the key holds none.
   */
  readonly get: (key: string) => Promise<string | null>
  /**
   * Writes a key.
   */
  readonly put: (key: string, value: string) => Promise<void>
}

const AES_KEY_BYTES = 32

const INITIALIZATION_VECTOR_BYTES = 12

// A payload is the base64 of a fresh initialization vector followed by the
// ciphertext, so two writes of one text never read alike. The context is
// authenticated with it and stored nowhere.
const encrypt = async (
  key: CryptoKey,
  text: string,
  context: string,
): Promise<string> => {
  const iv = crypto.getRandomValues(new Uint8Array(INITIALIZATION_VECTOR_BYTES))
  const encoder = new TextEncoder()
  const ciphertext = await crypto.subtle.encrypt(
    { additionalData: encoder.encode(context), iv, name: 'AES-GCM' },
    key,
    encoder.encode(text),
  )
  return Buffer.concat([iv, new Uint8Array(ciphertext)]).toString('base64')
}

const decrypt = async (
  key: CryptoKey,
  payload: string,
  context: string,
): Promise<string> => {
  const bytes = Buffer.from(payload, 'base64')
  const encoder = new TextEncoder()
  const text = await crypto.subtle.decrypt(
    {
      additionalData: encoder.encode(context),
      iv: bytes.subarray(0, INITIALIZATION_VECTOR_BYTES),
      name: 'AES-GCM',
    },
    key,
    bytes.subarray(INITIALIZATION_VECTOR_BYTES),
  )
  const decoder = new TextDecoder()
  return decoder.decode(text)
}

/**
 * An AES-256-GCM cipher over a key the Worker holds as a secret.
 * @param secret - The key: 32 random bytes, in base64.
 * @returns What encrypts and decrypts under that key.
 * @throws A {@link RangeError} when the secret is not 32 bytes of base64.
 */
export const createCipher = async (secret: string): Promise<Cipher> => {
  const rawKey = Buffer.from(secret, 'base64')
  if (rawKey.length !== AES_KEY_BYTES) {
    throw new RangeError('SESSION_ENCRYPTION_KEY must be 32 bytes, in base64')
  }
  const key = await crypto.subtle.importKey('raw', rawKey, 'AES-GCM', false, [
    'decrypt',
    'encrypt',
  ])
  return {
    decrypt: async (payload, context): Promise<string | null> => {
      try {
        return await decrypt(key, payload, context)
      } catch {
        // A payload written under another key or another context, or not
        // by this store.
        return null
      }
    },
    encrypt: async (text, context): Promise<string> =>
      encrypt(key, text, context),
  }
}

// The two settings the SDK asks its store for that are NOT a session: they
// are served from the Worker's secrets and never written anywhere.
const CREDENTIAL_KEYS: ReadonlySet<string> = new Set(['password', 'username'])

// A session with nothing in it, as it serializes.
const EMPTY_SESSION = '{}'

// The SDK's own setting for its pause on sign-ins: the instant, in epoch
// milliseconds, before which a client signs in to nothing. The SDK writes
// it after a sign-in that FAILED, and every client honours it.
const SIGN_IN_PAUSE_KEY = 'loginBackoffUntil'

// How long a sign-in that did not serve the account holds the next one
// back: the fifteen minutes the SDK keeps after a refusal.
const SIGN_IN_PAUSE_MS = 900_000

// How many times this isolate has written each entry. A key-value store
// has no compare-and-swap and calls open an account side by side: this is
// what lets a store that only resumed tell that another call wrote the
// entry after it read it.
const writes = new Map<string, number>()

const countWrites = (key: string): number => writes.get(key) ?? 0

const isStringRecord = (value: unknown): value is Record<string, string> =>
  typeof value === 'object' &&
  value !== null &&
  Object.values(value).every((entry) => typeof entry === 'string')

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

// Anything but a session (nothing stored, a payload another key or other
// credentials wrote, text that is not one) starts an empty one.
const parseSession = (text: string | null): Map<string, string> => {
  const parsed = text === null ? null : parseJson(text)
  return new Map(isStringRecord(parsed) ? Object.entries(parsed) : [])
}

// What a stored session is bound to: where it sits, and who it is for.
const toContext = ({
  credentials: { password, username },
  key,
}: {
  readonly credentials: Credentials
  readonly key: string
}): string => JSON.stringify([key, username, password])

/**
 * The SDK's settings of ONE MELCloud account, over a key-value store. The
 * SDK reads and writes its settings synchronously and a key-value store
 * answers later, so the account's session is loaded whole before the SDK
 * client is built ({@link SessionStore.load}) and written back whole once
 * the request is served ({@link SessionStore.flush}), encrypted, under one
 * key. The account's credentials never reach the store: the SDK asks for
 * them here and gets the Worker's secrets, and what it writes back of them
 * is dropped. A client that may only resume is served none: it reads the
 * session it finds, renews its tokens, and cannot sign in. A stored
 * session is BOUND to the key it sits under and to
 * the credentials it was opened with: under other credentials it reads as
 * no session, so a changed secret is signed in with at the next request,
 * a sign-in pause the former ones earned included. And a store that only
 * resumed never writes over what another call of the isolate wrote since
 * it read the entry: what it holds is then the older of the two.
 */
export class SessionStore implements SettingManager {
  #canSignIn: boolean

  readonly #cipher: Cipher

  readonly #context: string

  readonly #credentials: Credentials

  // Whether MELCloud took a sign-in of this store's step: the SDK writes
  // back the credentials of a sign-in it accepted, and nothing else does.
  #hasSignedIn = false

  readonly #key: string

  // How many writes of the entry this isolate had made when this store
  // last read or wrote it.
  #seen: number

  readonly #store: KeyValueStore

  // What the store holds of this session, as last read or written.
  #stored: string

  readonly #values: Map<string, string>

  private constructor(
    {
      canSignIn,
      cipher,
      credentials,
      key,
      store,
    }: {
      readonly canSignIn: boolean
      readonly cipher: Cipher
      readonly credentials: Credentials
      readonly key: string
      readonly store: KeyValueStore
    },
    { seen, values }: { seen: number; values: Map<string, string> },
  ) {
    this.#canSignIn = canSignIn
    this.#cipher = cipher
    this.#context = toContext({ credentials, key })
    this.#credentials = credentials
    this.#key = key
    this.#seen = seen
    this.#store = store
    this.#values = values
    this.#stored = this.#serialize()
  }

  /**
   * Loads an account's session, or starts an empty one when the store
   * holds none this cipher can read.
   * @param options - Where the session lives and what serves it.
   * @param options.canSignIn - Whether the SDK is served the credentials.
   * Without them it can resume the session and no more; the session is
   * bound to them either way.
   * @param options.cipher - What encrypts the session at rest.
   * @param options.credentials - The account's credentials, from the
   * Worker's secrets.
   * @param options.key - The key the session is stored under.
   * @param options.store - The key-value store.
   * @returns The store to hand to the SDK client.
   */
  public static async load(options: {
    readonly canSignIn: boolean
    readonly cipher: Cipher
    readonly credentials: Credentials
    readonly key: string
    readonly store: KeyValueStore
  }): Promise<SessionStore> {
    // Counted before the read: a write made while it is in flight may or
    // may not be in what it returns.
    const seen = countWrites(options.key)
    const payload = await options.store.get(options.key)
    const text =
      payload === null
        ? null
        : await options.cipher.decrypt(payload, toContext(options))
    return new SessionStore(options, { seen, values: parseSession(text) })
  }

  /**
   * Reads a setting: a credential from the secrets, when this store
   * serves them, anything else from the session.
   * @param key - The setting's name.
   * @returns Its value, if it has one.
   */
  public readonly get = (key: string): string | undefined => {
    if (!CREDENTIAL_KEYS.has(key)) {
      return this.#values.get(key)
    }
    const credential = key === 'password' ? 'password' : 'username'
    return this.#canSignIn ? this.#credentials[credential] : undefined
  }

  /**
   * Writes a setting of the session; a credential is dropped, and read
   * as the sign-in MELCloud took that the SDK writes it back for.
   * @param key - The setting's name.
   * @param value - Its new value.
   */
  public readonly set = (key: string, value: string): void => {
    if (CREDENTIAL_KEYS.has(key)) {
      this.#hasSignedIn ||= this.#canSignIn
      return
    }
    this.#values.set(key, value)
  }

  /**
   * Removes a setting of the session.
   * @param key - The setting's name.
   */
  public readonly unset = (key: string): void => {
    this.#values.delete(key)
  }

  /**
   * Ends what the sign-in step alone may do: from here on the SDK is
   * served no credentials, so that a client never signs in outside that
   * step, and this store writes as one that resumed.
   */
  public endSignIn(): void {
    this.#canSignIn = false
  }

  /**
   * Writes the session back when the SDK changed it since it was last
   * read or written: a fresh sign-in, a token renewed, a backoff armed or
   * lifted. An unchanged session costs no write, and neither does one
   * that another call has written over since.
   */
  public async flush(): Promise<void> {
    const serialized = this.#serialize()
    if (serialized === this.#stored || this.#isOutdated()) {
      return
    }
    this.#seen = countWrites(this.#key) + 1
    writes.set(this.#key, this.#seen)
    await (serialized === EMPTY_SESSION
      ? this.#store.delete(this.#key)
      : this.#store.put(
          this.#key,
          await this.#cipher.encrypt(serialized, this.#context),
        ))
    this.#stored = serialized
  }

  /**
   * Holds the account's next sign-in back when the sign-in step signed
   * in and the account is still not served: a sign-in MELCloud took,
   * then a listing it would not answer. Signing in again changes nothing,
   * and MELCloud throttles sign-ins. A step that changed the session
   * without a sign-in (a token renewed, the SDK's pause on renewals)
   * spent none, and leaves none. The SDK pauses that way itself after a
   * sign-in that failed: a pause that is running, its own included, is
   * left as it is.
   */
  public holdSignIns(): void {
    if (
      !this.#hasSignedIn ||
      Number(this.#values.get(SIGN_IN_PAUSE_KEY)) > Date.now()
    ) {
      return
    }
    this.#values.set(SIGN_IN_PAUSE_KEY, String(Date.now() + SIGN_IN_PAUSE_MS))
  }

  // A store that only resumed read the entry at some point, and another
  // call of this isolate may have written it since: the session a sign-in
  // got, the pause a refusal earned. The store of the call that signs in
  // writes all the same: that place is one call's at a time, and what it
  // got from MELCloud is the latest word.
  #isOutdated(): boolean {
    return !this.#canSignIn && countWrites(this.#key) !== this.#seen
  }

  // Keys sorted, empty values left out (the SDK stores '' for "unset"), so
  // that the same session always serializes alike.
  #serialize(): string {
    return JSON.stringify(
      Object.fromEntries(
        [...this.#values]
          .filter(([, value]) => value !== '')
          .toSorted(([key], [other]) => key.localeCompare(other)),
      ),
    )
  }
}
