import {
  type Logger,
  ClassicAPI,
  ClassicFacadeManager,
  HomeAPI,
  HomeFacadeManager,
} from '@olivierzal/melcloud-api'

import {
  type Cipher,
  type Credentials,
  type KeyValueStore,
  createCipher,
  SessionStore,
} from './session-store.ts'
import { type Managers, ACCOUNT_NAMES } from './targets.ts'

/**
 * Where an account can stand for a request: left out of the configuration,
 * signed in with its units listed, or not served: MELCloud refused the
 * sign-in (wrong credentials, a throttled sign-in), or did not answer in
 * time.
 */
export const ACCOUNT_STATUSES = [
  'not_configured',
  'signed_in',
  'signed_out',
] as const

// One of the two accounts: what tells it from the other.
interface Account<TClient extends SessionClient, TManager> {
  readonly credentials: Credentials | null
  readonly key: string
  readonly name: string
  readonly create: (seat: ClientSeat) => Promise<TClient>
  readonly isReady: (client: TClient, hasListed: boolean) => boolean
  readonly toManager: (client: TClient) => TManager
}

// Where an account stands for this request.
type AccountStatus = (typeof ACCOUNT_STATUSES)[number]

// What a client is created with, beyond what is the same for every one.
interface ClientSeat {
  readonly abortSignal: AbortSignal
  readonly events: { readonly onSyncComplete: () => Promise<void> }
  readonly settingManager: SessionStore
}

interface OpenedAccount<TManager> {
  readonly manager: TManager | null
  readonly status: AccountStatus
  readonly close: () => Promise<void>
}

// What both accounts are opened with.
interface Opening {
  readonly abortSignal: AbortSignal
  readonly cipher: Cipher
  readonly logger: Logger
  readonly openTimeoutMs: number
  readonly store: KeyValueStore
}

interface SessionClient {
  readonly isAuthenticated: () => boolean
  readonly [Symbol.dispose]: () => void
}

/**
 * Both MELCloud accounts, opened for one request.
 */
export interface Melcloud extends Managers {
  /**
   * Where each account stands for this request.
   */
  readonly accounts: {
    readonly classic: AccountStatus
    readonly home: AccountStatus
  }
  /**
   * Ends the request: stops what the SDK armed and writes back the
   * sessions it changed. It never fails the request it ends: a session
   * that could not be stored is reported, and signed in again next time.
   */
  readonly close: () => Promise<void>
}

/**
 * What opening the accounts takes.
 */
export interface MelcloudOptions {
  /**
   * The MELCloud Classic credentials, or `null` to leave the account out.
   */
  readonly classic: Credentials | null
  /**
   * The key the sessions are encrypted with at rest: 32 bytes, in base64.
   */
  readonly encryptionKey: string
  /**
   * The MELCloud Home credentials, or `null` to leave the account out.
   */
  readonly home: Credentials | null
  /**
   * Where the SDK's lines, and the accounts' own failures, are written.
   */
  readonly logger: Logger
  /**
   * How long an account may take to open, in milliseconds. Past it the
   * account is given up for this request, and the other one keeps the
   * rest of the request's time.
   */
  readonly openTimeoutMs: number
  /**
   * Where the sessions are kept between requests.
   */
  readonly store: KeyValueStore
}

// One MELCloud request may not outlast the time a connector call is given.
const REQUEST_TIMEOUT_MS = 8000

const closeNothing = async (): Promise<void> => {
  await Promise.resolve()
}

const NOT_CONFIGURED = {
  close: closeNothing,
  manager: null,
  status: 'not_configured',
} as const

const NOT_SERVED = {
  close: closeNothing,
  manager: null,
  status: 'signed_out',
} as const

const isSet = (secret: string | undefined): secret is string =>
  secret !== undefined && secret !== ''

/**
 * The credentials of an account, from the two secrets that hold them. A
 * secret left empty counts as left out: an account is opened only when
 * there is something to sign in with.
 * @param username - The account's sign-in name, if the secret is set.
 * @param password - The account's password, if the secret is set.
 * @returns The credentials, or `null` when the account is left out.
 */
export const toCredentials = (
  username: string | undefined,
  password: string | undefined,
): Credentials | null =>
  isSet(username) && isSet(password) ? { password, username } : null

// An account is given `openTimeoutMs` to open. Past it its requests are
// ended, whatever the SDK was waiting for (an answer, the pause before a
// retry), so that a service that is down costs the request that budget
// and no more. An account that opened in time keeps the request's own
// signal for what the tool then asks of it.
const openInTime = async <TClient>(
  { abortSignal, openTimeoutMs }: Opening,
  open: (abortSignal: AbortSignal) => Promise<TClient>,
): Promise<TClient> => {
  const budget = new AbortController()
  const timer = setTimeout(() => {
    budget.abort()
  }, openTimeoutMs)
  try {
    return await open(AbortSignal.any([abortSignal, budget.signal]))
  } finally {
    clearTimeout(timer)
  }
}

// The SDK's `create()` resumes the stored session or signs in from the
// credentials the store serves, then lists the account's units once. It
// never throws on a refused sign-in: the client then reads signed out.
const openConfigured = async <TClient extends SessionClient, TManager>(
  { create, isReady, key, name, toManager }: Account<TClient, TManager>,
  credentials: Credentials,
  opening: Opening,
): Promise<OpenedAccount<TManager>> => {
  const { cipher, logger, store } = opening
  const session = await SessionStore.load({ cipher, credentials, key, store })
  const listing = { hasAnswered: false }
  const client = await openInTime(opening, async (abortSignal) =>
    create({
      abortSignal,
      events: {
        onSyncComplete: async (): Promise<void> => {
          listing.hasAnswered = true
          await Promise.resolve()
        },
      },
      settingManager: session,
    }),
  )
  const isServed = isReady(client, listing.hasAnswered)
  return {
    manager: isServed ? toManager(client) : null,
    status: isServed ? 'signed_in' : 'signed_out',
    close: async (): Promise<void> => {
      client[Symbol.dispose]()
      try {
        await session.flush()
      } catch (error) {
        logger.error(`${name} session not stored:`, error)
      }
    },
  }
}

// One account's trouble is its own: whatever opening it throws (the store
// not answering) is reported, and the account is not served this time.
const openAccount = async <TClient extends SessionClient, TManager>(
  account: Account<TClient, TManager>,
  opening: Opening,
): Promise<OpenedAccount<TManager>> => {
  if (account.credentials === null) {
    return NOT_CONFIGURED
  }
  try {
    return await openConfigured(account, account.credentials, opening)
  } catch (error) {
    opening.logger.error(`${account.name} could not be opened:`, error)
    return NOT_SERVED
  }
}

/**
 * Opens both MELCloud accounts for one request: each resumes its stored
 * session, or signs in, and lists its units once. An account is served
 * when it is signed in AND its units are listed; one that is not costs
 * the other nothing but the time it was given.
 * @param options - The accounts and what serves them.
 * @param abortSignal - What ends every MELCloud request of this call.
 * @returns The accounts, to close once the request is served.
 * @throws A {@link RangeError} when the encryption key is not one.
 */
export const openMelcloud = async (
  options: MelcloudOptions,
  abortSignal: AbortSignal,
): Promise<Melcloud> => {
  const { logger, openTimeoutMs, store } = options
  const cipher = await createCipher(options.encryptionKey)
  const opening = { abortSignal, cipher, logger, openTimeoutMs, store }
  const config = {
    logger,
    syncIntervalMinutes: false,
    transport: { timeoutMs: REQUEST_TIMEOUT_MS },
  } as const
  const [classic, home] = await Promise.all([
    openAccount(
      {
        credentials: options.classic,
        key: 'melcloud:classic',
        name: ACCOUNT_NAMES.classic,
        create: async (seat) => ClassicAPI.create({ ...config, ...seat }),
        // A context key outlives a listing that failed: without its
        // units, the account has nothing to serve.
        isReady: (client, hasListed) => client.isAuthenticated() && hasListed,
        toManager: (client) => new ClassicFacadeManager(client),
      },
      opening,
    ),
    openAccount(
      {
        credentials: options.home,
        key: 'melcloud:home',
        name: ACCOUNT_NAMES.home,
        create: async (seat) => HomeAPI.create({ ...config, ...seat }),
        // Signed in means listed: the listing is where the identity comes
        // from, and an account with no home has nothing to list.
        isReady: (client) => client.isAuthenticated(),
        toManager: (client) => new HomeFacadeManager(client),
      },
      opening,
    ),
  ])
  return {
    accounts: { classic: classic.status, home: home.status },
    classic: classic.manager,
    home: home.manager,
    close: async (): Promise<void> => {
      await Promise.all([classic.close(), home.close()])
    },
  }
}
