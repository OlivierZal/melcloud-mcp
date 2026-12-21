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
import { type AccountStatus, type Managers, ACCOUNT_NAMES } from './targets.ts'

// One of the two accounts: what tells it from the other.
interface Account<TClient extends SessionClient, TManager> {
  readonly credentials: Credentials | null
  readonly key: string
  readonly name: string
  readonly create: (seat: ClientSeat) => Promise<TClient>
  readonly toManager: (client: TClient) => TManager
}

// What one call brings to the opening of one account.
interface Attempt<TClient extends SessionClient, TManager> {
  readonly account: Account<TClient, TManager>
  readonly budget: Budget
  readonly credentials: Credentials
  readonly opening: Opening
}

// The time an account is given to open, as one call counts it: the signal
// that ends its MELCloud requests when the time has run out, the moment
// that happens on the isolate's clock, and what stops the count once the
// account has answered.
interface Budget {
  readonly signal: AbortSignal
  readonly until: number
  readonly stop: () => void
}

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

// The sign-in a call of this isolate is making for an account: what
// settles once that call has stored what it got, a session or a pause, and
// the moment its budget runs out. Past that moment it asks MELCloud
// nothing more, whatever became of it.
interface SignIn {
  readonly done: Promise<unknown>
  readonly until: number
}

/**
 * Both MELCloud accounts, opened for one request.
 */
export interface Melcloud extends Managers {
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
// and no more. The count is MELCloud's alone: it stops as soon as the
// account has answered, and the time its session then takes to be stored
// is not in it. An account that opened in time keeps the request's own
// signal for what the tool then asks of it.
const openInTime = async <T>(
  { abortSignal, openTimeoutMs }: Opening,
  open: (budget: Budget) => Promise<T>,
): Promise<T> => {
  const controller = new AbortController()
  const timer = setTimeout(() => {
    controller.abort()
  }, openTimeoutMs)
  const stop = (): void => {
    clearTimeout(timer)
  }
  try {
    return await open({
      signal: AbortSignal.any([abortSignal, controller.signal]),
      stop,
      until: performance.now() + openTimeoutMs,
    })
  } finally {
    stop()
  }
}

// MELCloud throttles sign-ins (four in seventy seconds trip it, by the
// SDK's own count), and every call opens an account with a client of its
// own: calls that arrive together would each sign in, and each present a
// password MELCloud refuses. So an isolate makes ONE sign-in at a time
// for an account, and a call that finds one in flight waits for it
// instead of making its own.
const signIns = new Map<string, SignIn>()

const untilGivenUp = async (abortSignal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    abortSignal.addEventListener(
      'abort',
      () => {
        resolve()
      },
      { once: true },
    )
  })

// The sign-in in flight for an account, while it can still be asking
// MELCloud something. One whose call has run out of time is over, whether
// that call stepped aside or the runtime ended it before it could: left
// to count, it would hold up every later call of the isolate.
const getSignIn = (key: string): SignIn | undefined => {
  const inFlight = signIns.get(key)
  return inFlight !== undefined && inFlight.until > performance.now()
    ? inFlight
    : undefined
}

// Takes the place of the one call that signs in to an account, and hands
// back what gives it up, once that call has stored what it got.
const claimSignIn = (key: string, until: number): (() => void) => {
  const done = Promise.withResolvers<null>()
  const claim = { done: done.promise, until }
  signIns.set(key, claim)
  return (): void => {
    done.resolve(null)
    // A claim that outlived its budget may have been taken over: the
    // place is then another call's to give back.
    if (signIns.get(key) === claim) {
      signIns.delete(key)
    }
  }
}

// A sign-in in flight is waited for no longer than this call's own budget
// lasts: given up meanwhile, the account is not opened this time, and
// MELCloud has been asked nothing. A call whose time is already out does
// not begin to wait: a signal that has fired tells nobody again.
const waitFor = async ({ done }: SignIn, { signal }: Budget): Promise<void> => {
  signal.throwIfAborted()
  await Promise.race([done, untilGivenUp(signal)])
  signal.throwIfAborted()
}

// A session that cannot be written back is reported, and signed in again
// next time: it never fails the call it served.
const keepSession = async (
  session: SessionStore,
  { name }: { readonly name: string },
  logger: Logger,
): Promise<void> => {
  try {
    await session.flush()
  } catch (error) {
    logger.error(`${name} session not stored:`, error)
  }
}

// What an opening that does not serve leaves behind: nothing armed, what
// it changed in the session stored, and with it a pause on sign-ins when
// the step spent one.
const letGo = async (
  client: SessionClient,
  session: SessionStore,
  {
    account,
    logger,
  }: { readonly account: { readonly name: string }; readonly logger: Logger },
): Promise<typeof NOT_SERVED> => {
  client[Symbol.dispose]()
  session.holdSignIns()
  await keepSession(session, account, logger)
  return NOT_SERVED
}

// One client over the stored session. The SDK's `create()` resumes that
// session, or signs in when it is handed the credentials, then lists the
// account's units once. It never throws on a refused sign-in: the client
// then reads signed out. Signed in is not enough to be served: a session
// stands until MELCloud refuses it, a context key as MELCloud Home's
// tokens, whatever its listing answered, and MELCloud Home names who is
// signed in before the buildings the SDK may not be able to read. Without
// its units, an account has nothing to serve.
//
// And in time: an account whose budget ran out while the SDK was still
// asking is handed a client whose signal has fired, which no request of
// the tool gets past.
//
// A client that is not served is let go at once, with what the SDK armed
// in it for later: the retry it defers to the end of a pause would sign in
// on its own, from every call still open at that moment. What the opening
// changed in the session (a sign-in, a renewed token, a pause) is stored
// before the next call looks for it. A sign-in step whose sign-in MELCloud
// took, and that still does not serve, leaves a pause behind: MELCloud
// would not list the account, which the same sign-in at the next call
// would not change. A step that only renewed a token, or stored the SDK's
// pause on renewals, signed in to nothing and leaves none. And the
// credentials are that step's alone: once it is over, the client it leaves
// cannot sign in again on its own, outside the place.
const openOnce = async <TClient extends SessionClient, TManager>(
  {
    account,
    budget,
    credentials,
    opening: { cipher, logger, store },
  }: Attempt<TClient, TManager>,
  canSignIn: boolean,
): Promise<OpenedAccount<TManager>> => {
  const session = await SessionStore.load({
    canSignIn,
    cipher,
    credentials,
    key: account.key,
    store,
  })
  // The store may have taken what was left of the budget. The SDK is not
  // handed a signal that has fired: it would fail before any request and
  // book a sign-in that failed, a minute's pause with it.
  budget.signal.throwIfAborted()
  const listing = { hasAnswered: false }
  const client = await account.create({
    abortSignal: budget.signal,
    events: {
      onSyncComplete: async (): Promise<void> => {
        listing.hasAnswered = true
        await Promise.resolve()
      },
    },
    settingManager: session,
  })
  if (
    !client.isAuthenticated() ||
    !listing.hasAnswered ||
    budget.signal.aborted
  ) {
    return letGo(client, session, { account, logger })
  }
  budget.stop()
  await keepSession(session, account, logger)
  session.endSignIn()
  return {
    manager: account.toManager(client),
    status: 'signed_in',
    close: async (): Promise<void> => {
      client[Symbol.dispose]()
      await keepSession(session, account, logger)
    },
  }
}

// The sign-in of an account, one call at a time. Looking for a sign-in in
// flight and claiming the place are one step, with nothing in between: two
// calls can never both find the place free. A call that finds it taken
// waits, then resumes what the other stored, and never signs in itself:
// the other has just asked MELCloud, and a failure is not to be repeated.
const signIn = async <TClient extends SessionClient, TManager>(
  attempt: Attempt<TClient, TManager>,
): Promise<OpenedAccount<TManager>> => {
  const {
    account: { key },
    budget,
  } = attempt
  const inFlight = getSignIn(key)
  if (inFlight !== undefined) {
    await waitFor(inFlight, budget)
    return openOnce(attempt, false)
  }
  const release = claimSignIn(key, budget.until)
  try {
    return await openOnce(attempt, true)
  } finally {
    release()
  }
}

// An account opens in two steps at most. First it RESUMES: the client is
// handed no credentials, so it reads the stored session, renews its
// tokens, and can do no more. Calls that hold a session open that way side
// by side, with a listing each and no sign-in, however long MELCloud takes
// to answer. Only a call the resume did not serve signs in, in its turn,
// and only with time left: a resume that used up the budget is where the
// opening ends. A call that arrives while another signs in waits for it
// first, and resumes what it stored.
const openConfigured = async <TClient extends SessionClient, TManager>(
  account: Account<TClient, TManager>,
  credentials: Credentials,
  opening: Opening,
): Promise<OpenedAccount<TManager>> =>
  openInTime(opening, async (budget) => {
    const attempt = { account, budget, credentials, opening }
    const inFlight = getSignIn(account.key)
    if (inFlight !== undefined) {
      await waitFor(inFlight, budget)
    }
    const resumed = await openOnce(attempt, false)
    return inFlight !== undefined ||
      resumed.status === 'signed_in' ||
      budget.signal.aborted
      ? resumed
      : signIn(attempt)
  })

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
