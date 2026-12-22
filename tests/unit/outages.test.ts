import type { Logger } from '@olivierzal/melcloud-api'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { KeyValueStore } from '../../src/melcloud/session-store.ts'
import {
  type Melcloud,
  type MelcloudOptions,
  openMelcloud,
} from '../../src/melcloud/clients.ts'
import { readAtaGroup, writeAtaGroup } from '../../src/melcloud/group.ts'
import { listAtaZones } from '../../src/melcloud/targets.ts'
import {
  type WireOptions,
  type WireRequest,
  createMemoryStore,
  interceptWire,
  readStoredPause,
  seedClassicPause,
  seedClassicSession,
  seedHomeSession,
  seedHomeTokens,
  stageWire,
  toTestOptions,
  untilAborted,
  wait,
  withSilentRead,
  withSlowRead,
  withSlowWrites,
} from '../wire.ts'

// What one account's trouble costs the other, and what a change of
// credentials does to a session stored under the former ones.

const CLASSIC_SIGN_IN = '/Mitsubishi.Wifi.Client/Login/ClientLogin3'

const CLASSIC_LISTING = '/Mitsubishi.Wifi.Client/User/ListDevices'

// The first request of a MELCloud Home sign-in.
const HOME_SIGN_IN = '/connect/par'

// Where a MELCloud Home session is renewed, and a sign-in ends.
const HOME_TOKEN = '/connect/token'

const HOME_ZONES = ['homeBuildings_building-1', 'homeDevices_unit-1']

const toLogger = (): Logger => ({
  error: vi.fn<Logger['error']>(),
  log: vi.fn<Logger['log']>(),
})

const toPaths = (requests: readonly WireRequest[]): string[] =>
  requests.map(({ path }) => path)

// Waits until the stand-in has been asked for a MELCloud Classic sign-in:
// what a test builds on has then begun, at whatever pace the machine runs.
const untilSignInAsked = async (
  requests: readonly WireRequest[],
): Promise<void> => {
  await vi.waitUntil(() => toPaths(requests).includes(CLASSIC_SIGN_IN), {
    interval: 2,
  })
}

// What a race is given to lose against: an opening that should be over
// well before, and is not.
const stillOpeningAfter = async (
  durationMs: number,
): Promise<'still opening'> => {
  await wait(durationMs)
  return 'still opening'
}

// Where MELCloud Classic stands for a call, once it has opened.
const toClassicStatus = async (
  opening: Promise<Melcloud>,
): Promise<Melcloud['accounts']['classic']> => {
  const { accounts } = await opening
  return accounts.classic
}

// One call, as a widget makes it: opened, then closed.
const openThenClose = async (
  options: MelcloudOptions,
): Promise<Melcloud['accounts']> => {
  const melcloud = await openMelcloud(options, AbortSignal.timeout(5000))
  await melcloud.close()
  return melcloud.accounts
}

const seedClassicKey = async (store: KeyValueStore): Promise<void> => {
  await seedClassicSession(store, 'a-key-it-keeps')
}

// MELCloud Classic with answers of the test's choosing ahead of the
// stand-in: one listing that is never answered, and a sign-in that waits
// for the test to let it go. Both end as `fetch` ends a request given up.
const holdClassic = ({
  isSignInHeld = false,
  silentListing,
}: {
  readonly silentListing: number
  readonly isSignInHeld?: boolean
}): {
  readonly seen: { listings: number; signIns: number }
  readonly release: () => void
} => {
  const held = Promise.withResolvers<null>()
  const seen = { listings: 0, signIns: 0 }
  interceptWire(async (request, pass) => {
    const { pathname } = new URL(request.url)
    if (pathname === CLASSIC_LISTING) {
      seen.listings += 1
      if (seen.listings === silentListing) {
        return untilAborted(request.signal)
      }
    }
    if (pathname === CLASSIC_SIGN_IN) {
      seen.signIns += 1
      if (isSignInHeld) {
        await Promise.race([held.promise, untilAborted(request.signal)])
      }
    }
    return pass()
  })
  return {
    seen,
    release: (): void => {
      held.resolve(null)
    },
  }
}

// The tokens of a MELCloud Home session the service has ended.
const ENDED_TOKENS = {
  accessToken: 'ended-access-token',
  refreshToken: 'ended-refresh-token',
} as const

// MELCloud Home over that session: its requests are answered 401 and its
// refresh token is refused. The answer to the FIRST refusal waits for the
// test to let it go: one call's resume that ends later than another's.
const stageEndedHomeSession = (
  options: WireOptions = {},
): {
  readonly requests: WireRequest[]
  readonly refreshes: () => number
  readonly release: () => void
} => {
  const requests = stageWire(options)
  const held = Promise.withResolvers<null>()
  let refreshes = 0
  interceptWire(async (request, pass) => {
    const { pathname } = new URL(request.url)
    if (
      pathname === '/context' &&
      request.headers.get('Authorization') ===
        `Bearer ${ENDED_TOKENS.accessToken}`
    ) {
      return new Response('Unauthorized', { status: 401 })
    }
    if (pathname !== HOME_TOKEN) {
      return pass()
    }
    const body = await request.clone().text()
    if (!body.includes('grant_type=refresh_token')) {
      return pass()
    }
    refreshes += 1
    if (refreshes === 1) {
      await Promise.race([held.promise, untilAborted(request.signal)])
    }
    return Response.json({ error: 'invalid_grant' }, { status: 400 })
  })
  return {
    requests,
    refreshes: () => refreshes,
    release: (): void => {
      held.resolve(null)
    },
  }
}

describe('an account in trouble', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('should read an account MELCloud lists no unit of as signed out, right after its sign-in', async () => {
    stageWire({ classicListingStatus: 403 })
    const { store } = createMemoryStore()
    await seedHomeSession(store)

    const melcloud = await openMelcloud(
      toTestOptions(store),
      AbortSignal.timeout(5000),
    )

    expect(melcloud.accounts).toStrictEqual({
      classic: 'signed_out',
      home: 'signed_in',
    })
    expect(listAtaZones(melcloud).map(({ id }) => id)).toStrictEqual(HOME_ZONES)
  })

  it('should read it as signed out over a stored session too', async () => {
    stageWire()
    const { store } = createMemoryStore()
    const first = await openMelcloud(
      toTestOptions(store, { home: null }),
      AbortSignal.timeout(5000),
    )
    await first.close()
    stageWire({ classicListingStatus: 403 })

    const melcloud = await openMelcloud(
      toTestOptions(store, { home: null }),
      AbortSignal.timeout(5000),
    )

    expect(melcloud.accounts.classic).toBe('signed_out')
    expect(listAtaZones(melcloud)).toStrictEqual([])
  })

  it('should give up an account that does not answer, and serve the other one in time', async () => {
    const requests = stageWire({ isHomeSilent: true })
    const { store } = createMemoryStore()
    await seedHomeSession(store)

    const melcloud = await openMelcloud(
      toTestOptions(store, { openTimeoutMs: 50 }),
      AbortSignal.timeout(5000),
    )

    expect(melcloud.accounts).toStrictEqual({
      classic: 'signed_in',
      home: 'signed_out',
    })
    await expect(readAtaGroup(melcloud, 'buildings_1')).resolves.toMatchObject({
      state: { setTemperature: 24 },
    })
    await expect(
      writeAtaGroup(melcloud, {
        update: { power: false },
        zoneId: 'buildings_1',
      }),
    ).resolves.toBeUndefined()
    expect(toPaths(requests)).toContain('/Mitsubishi.Wifi.Client/Group/SetAta')

    await melcloud.close()
  })

  it('should give up the other account alike, whose units are then not listed', async () => {
    stageWire({ isClassicSilent: true })
    const { store } = createMemoryStore()
    await seedHomeSession(store)

    const melcloud = await openMelcloud(
      toTestOptions(store, { openTimeoutMs: 50 }),
      AbortSignal.timeout(5000),
    )

    expect(melcloud.accounts).toStrictEqual({
      classic: 'signed_out',
      home: 'signed_in',
    })
    expect(listAtaZones(melcloud).map(({ id }) => id)).toStrictEqual(HOME_ZONES)
    await expect(
      readAtaGroup(melcloud, 'homeDevices_unit-1'),
    ).resolves.toMatchObject({ state: { setTemperature: 21 } })

    await melcloud.close()
  })

  it('should not wait out the retries of a service that answers with failures', async () => {
    const requests = stageWire({ homeContextStatus: 500 })
    const { store } = createMemoryStore()
    await seedHomeSession(store)
    const startedAt = performance.now()

    const melcloud = await openMelcloud(
      toTestOptions(store, { openTimeoutMs: 50 }),
      AbortSignal.timeout(5000),
    )

    // The SDK pauses a second before its first retry: the account is
    // given up long before.
    expect(performance.now() - startedAt).toBeLessThan(1000)
    expect(melcloud.accounts).toStrictEqual({
      classic: 'signed_in',
      home: 'signed_out',
    })
    await expect(
      writeAtaGroup(melcloud, {
        update: { power: false },
        zoneId: 'buildings_1',
      }),
    ).resolves.toBeUndefined()
    expect(toPaths(requests)).toContain('/Mitsubishi.Wifi.Client/Group/SetAta')

    await melcloud.close()
  })

  it('should serve the other account when the store cannot be read for one, and say so', async () => {
    stageWire()
    const { store } = createMemoryStore({
      key: 'melcloud:home',
      operation: 'get',
    })
    const logger = toLogger()

    const melcloud = await openMelcloud(
      toTestOptions(store, { logger }),
      AbortSignal.timeout(5000),
    )

    expect(melcloud.accounts).toStrictEqual({
      classic: 'signed_in',
      home: 'signed_out',
    })
    expect(logger.error).toHaveBeenCalledWith(
      'MELCloud Home could not be opened:',
      expect.any(Error),
    )

    await melcloud.close()
  })

  it('should end a call whose session could not be stored without failing it, and say so', async () => {
    stageWire()
    const { store } = createMemoryStore({
      key: 'melcloud:classic',
      operation: 'put',
    })
    const logger = toLogger()
    const melcloud = await openMelcloud(
      toTestOptions(store, { home: null, logger }),
      AbortSignal.timeout(5000),
    )

    await expect(melcloud.close()).resolves.toBeUndefined()
    expect(logger.error).toHaveBeenCalledWith(
      'MELCloud Classic session not stored:',
      expect.any(Error),
    )
  })

  // The budget is for MELCloud's answers. Once an account has answered in
  // time, what its session takes to be stored is not counted: the account
  // is served, on a signal that has not fired.
  it('should serve an account whose session takes longer to store than its budget had left', async () => {
    const requests = stageWire({ delayMs: 20 })
    const { store } = createMemoryStore()
    const melcloud = await openMelcloud(
      toTestOptions(withSlowWrites(store, 500), {
        home: null,
        openTimeoutMs: 300,
      }),
      AbortSignal.timeout(5000),
    )

    expect(melcloud.accounts.classic).toBe('signed_in')
    await expect(
      writeAtaGroup(melcloud, {
        update: { power: false },
        zoneId: 'buildings_1',
      }),
    ).resolves.toBeUndefined()
    expect(toPaths(requests)).toContain('/Mitsubishi.Wifi.Client/Group/SetAta')

    await melcloud.close()
  })

  // MELCloud Home says who is signed in before what the account holds: an
  // answer whose buildings the SDK cannot read names the user and lists
  // nothing.
  it('should read an account whose units MELCloud Home does not list as signed out', async () => {
    stageWire({ isHomeBuildingDrifted: true })
    const { store } = createMemoryStore()
    await seedHomeSession(store)

    const melcloud = await openMelcloud(
      toTestOptions(store),
      AbortSignal.timeout(5000),
    )

    expect(melcloud.accounts).toStrictEqual({
      classic: 'signed_in',
      home: 'signed_out',
    })
    expect(listAtaZones(melcloud).map(({ id }) => id)).toStrictEqual([
      'buildings_1',
      'devices_12',
      'devices_11',
    ])

    await melcloud.close()
  })

  // A zone is not gone because its account did not answer: a widget that
  // remembers its zone is told which account to wait for.
  // Its session was accepted before its buildings were read, so it is
  // kept: a sign-in would be answered the same buildings, at every call,
  // on a sign-in MELCloud throttles (the SDK's rule since 62.4.1; until
  // then every call of such an account signed in).
  it('should keep the session of such an account, and not sign in again', async () => {
    const requests = stageWire({ isHomeBuildingDrifted: true })
    const { store } = createMemoryStore()
    await seedHomeSession(store)

    const melcloud = await openMelcloud(
      toTestOptions(store, { classic: null }),
      AbortSignal.timeout(5000),
    )
    await melcloud.close()

    expect(melcloud.accounts.home).toBe('signed_out')
    // One read for each step of the opening: the one that resumes, and
    // the one that would sign in if the session had not been accepted.
    expect(toPaths(requests)).toStrictEqual(['/context', '/context'])
  })

  it('should say that an account is not signed in, not that its zone is gone', async () => {
    stageWire({ classicListingStatus: 403 })
    const { store } = createMemoryStore()
    await seedHomeSession(store)
    const melcloud = await openMelcloud(
      toTestOptions(store),
      AbortSignal.timeout(5000),
    )

    await expect(readAtaGroup(melcloud, 'buildings_1')).rejects.toThrow(
      'MELCloud Classic is not signed in, so zone "buildings_1" is out of reach for now. The zone is not gone: it comes back with its account',
    )

    // Nothing is sent, so nothing follows.
    const onSettled = vi.fn<() => void>()

    await expect(
      writeAtaGroup(melcloud, {
        onSettled,
        update: { power: false },
        zoneId: 'mergedBuildings_1_building-1',
      }),
    ).rejects.toThrow('MELCloud Classic is not signed in')
    expect(onSettled).not.toHaveBeenCalled()
    // An id that names nothing keeps its own answer.
    await expect(readAtaGroup(melcloud, 'homeDevices_unknown')).rejects.toThrow(
      'No air-to-air zone "homeDevices_unknown"',
    )

    await melcloud.close()
  })
})

describe('an account that could not sign in', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  // An account that is not served has no use for its client: it is let
  // go at once, and with it the retry the SDK armed for later.
  it('should stop the retry the SDK armed as soon as the account is not served', async () => {
    vi.useFakeTimers({ toFake: ['clearTimeout', 'setTimeout'] })
    stageWire({ homeSignInStatus: 500 })
    const { store } = createMemoryStore()
    const melcloud = await openMelcloud(
      toTestOptions(store, { classic: null }),
      AbortSignal.timeout(5000),
    )

    expect(melcloud.accounts.home).toBe('signed_out')
    expect(vi.getTimerCount()).toBe(0)

    await melcloud.close()
  })

  // Left alive until the call ends, the clients of the calls open over a
  // stored pause would each sign in the instant it runs out, all at once:
  // the SDK arms that retry in every client it cannot sign in. None is
  // left armed. Counted, not waited for: the pause outlasts the test.
  it('should leave no sign-in armed in the calls open over a stored pause', async () => {
    vi.useFakeTimers({ toFake: ['clearTimeout', 'setTimeout'] })
    const requests = stageWire({
      classicLogin: { ErrorId: 1, LoginData: null },
    })
    const { store } = createMemoryStore()
    await seedClassicPause(store, 600_000)

    const calls = await Promise.all(
      Array.from({ length: 3 }, async () =>
        openMelcloud(
          toTestOptions(store, { home: null }),
          AbortSignal.timeout(5000),
        ),
      ),
    )

    expect(calls.map(({ accounts }) => accounts.classic)).toStrictEqual([
      'signed_out',
      'signed_out',
      'signed_out',
    ])
    expect(toPaths(requests)).toStrictEqual([])
    expect(vi.getTimerCount()).toBe(0)

    await Promise.all(calls.map(async (melcloud) => melcloud.close()))
  })

  // A resume that uses up the whole budget is where an opening ends: the
  // sign-in step is not begun on a budget that ran out. It used to be
  // (fourth review): the SDK then failed before any request left, booked
  // a sign-in that failed, and stored a minute's pause for a sign-in
  // nobody sent.
  it('should leave nothing behind for a sign-in that was never sent', async () => {
    const requests = stageWire({ isHomeSilent: true })
    const { store, writes } = createMemoryStore()
    await seedHomeSession(store)
    const logger = toLogger()

    const accounts = await openThenClose(
      toTestOptions(store, { classic: null, logger, openTimeoutMs: 100 }),
    )

    expect(accounts.home).toBe('signed_out')
    expect(toPaths(requests)).toStrictEqual(['/context'])
    // The one write is the session this test stored.
    expect(writes).toStrictEqual(['melcloud:home'])
    await expect(readStoredPause(store, 'home')).resolves.toBeNull()
    // The opening ends there, quietly: the SDK has said what failed, and
    // no step was begun that would have had to be given up.
    expect(logger.error).not.toHaveBeenCalledWith(
      'MELCloud Home could not be opened:',
      expect.anything(),
    )
  })

  // The store can take what is left of a budget too, between the two
  // steps. No client is built on a signal that has fired: the SDK would
  // book there a sign-in that failed, for a request that never left.
  it('should build no client once the budget is out, however long the store took to answer', async () => {
    const requests = stageWire()
    const { store } = createMemoryStore()
    const logger = toLogger()

    // The first read is the resume's, the second the sign-in step's.
    const accounts = await openThenClose(
      toTestOptions(withSlowRead(store, 2, 300), {
        home: null,
        logger,
        openTimeoutMs: 100,
      }),
    )

    expect(accounts.classic).toBe('signed_out')
    expect(toPaths(requests)).toStrictEqual([])
    await expect(readStoredPause(store, 'classic')).resolves.toBeNull()
    expect(logger.error).toHaveBeenCalledWith(
      'MELCloud Classic could not be opened:',
      expect.objectContaining({ name: 'AbortError' }),
    )
  })

  // What that pause cost: MELCloud Home answers again, the session is one
  // it has ended, and the sign-in the next call needs had to wait it out.
  it('should sign in at the next call when the session is then refused', async () => {
    stageWire({ isHomeSilent: true })
    const { store } = createMemoryStore()
    await seedHomeTokens(store, ENDED_TOKENS)
    await openThenClose(
      toTestOptions(store, { classic: null, openTimeoutMs: 100 }),
    )
    stageEndedHomeSession().release()

    const accounts = await openThenClose(
      toTestOptions(store, { classic: null }),
    )

    expect(accounts.home).toBe('signed_in')
  })

  // A call can end while MELCloud Home's token endpoint has not answered
  // the renewal a 401 led to: its time ran out, or its client left. A
  // request given up says nothing of the grant, so the session the call
  // resumed stays as it was stored. Until melcloud-api 63.0.0 the SDK
  // cleared it there, and the call then deleted what the store held: the
  // next call had a whole sign-in to make, over tokens nobody had
  // refused. The call ends here on the renewal itself, never on a clock.
  // A token endpoint that asks to be left alone is asked nothing more by
  // the next call while its pause runs: the SDK stores that pause with the
  // session, and the store carries it from one call to the next. Until
  // melcloud-api 63.0.0 the grant kept was renewed ahead of every request
  // and again on its 401, four token requests at the next call (fifth
  // review, reproduced). The sign-in MELCloud throttled leaves its own
  // pause, two hours.
  it('should ask a token endpoint that asked to be left alone nothing more at the next call', async () => {
    stageWire()
    const asked: string[] = []
    interceptWire(async (request) => {
      const { hostname, pathname } = new URL(request.url)
      if (hostname === 'auth.melcloudhome.com') {
        asked.push(pathname)
        await Promise.resolve()
        return new Response('Too Many Requests', {
          headers: { 'Retry-After': '3600' },
          status: 429,
        })
      }
      return new Response('Unauthorized', { status: 401 })
    })
    const { store } = createMemoryStore()
    await seedHomeTokens(store, ENDED_TOKENS)
    const options = toTestOptions(store, { classic: null })
    const first = await openThenClose(options)
    const atFirstCall = asked.length

    const second = await openThenClose(options)

    expect({
      atSecondCall: asked.slice(atFirstCall),
      first: first.home,
      pause: await readStoredPause(store, 'home'),
      second: second.home,
    }).toStrictEqual({
      atSecondCall: [],
      first: 'signed_out',
      pause: 120,
      second: 'signed_out',
    })
  })

  it('should leave the stored session as it is when the call ends during a renewal', async () => {
    stageWire()
    const call = new AbortController()
    let renewals = 0
    interceptWire(async (request, pass) => {
      const { pathname } = new URL(request.url)
      if (pathname === '/context') {
        return new Response('Unauthorized', { status: 401 })
      }
      if (pathname !== HOME_TOKEN) {
        return pass()
      }
      renewals += 1
      call.abort()
      return untilAborted(request.signal)
    })
    const { entries, store } = createMemoryStore()
    await seedHomeTokens(store, ENDED_TOKENS)
    const stored = [...entries]

    const melcloud = await openMelcloud(
      toTestOptions(store, { classic: null }),
      call.signal,
    )
    await melcloud.close()

    expect(melcloud.accounts.home).toBe('signed_out')
    expect(renewals).toBe(1)
    expect([...entries]).toStrictEqual(stored)
  })

  // Served is "signed in and listed", and the budget has its say too.
  // After the sign-in a refused key leads to, the SDK lists the account,
  // then asks again the listing that was refused: a budget that runs out
  // on that last answer left an account reading `signed_in` over a client
  // whose signal had fired, every request of the tool refused (fourth
  // review).
  it('should not serve an account whose budget ran out before its client was handed over', async () => {
    stageWire({ classicRefusedKey: 'ended' })
    // The resume's listing, the sign-in step's, the one that follows the
    // sign-in, then the SDK's replay: that fourth one is never answered.
    holdClassic({ silentListing: 4 })
    const { store } = createMemoryStore()
    await seedClassicSession(store, 'ended')

    const accounts = await openThenClose(
      toTestOptions(store, { home: null, openTimeoutMs: 300 }),
    )

    expect(accounts.classic).toBe('signed_out')
  })
})

describe('a sign-in that does not serve the account', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  // MELCloud can take a sign-in and still not list the account: a listing
  // answered with no word on the session (a 403, a 429), or refused as
  // signed out whatever key it is asked with. The sign-in step then ran
  // again at every call (fourth review): the same sign-in, taken each
  // time, for the same listing. It now leaves the pause a refusal leaves,
  // and the session it got is the one the next calls resume.
  it.each([
    {
      account: 'home',
      name: 'MELCloud Home, its listing answered 403',
      overrides: { classic: null },
      signIn: HOME_SIGN_IN,
      wire: { homeContextStatus: 403 },
    },
    {
      account: 'home',
      name: 'MELCloud Home, its listing answered 429',
      overrides: { classic: null },
      signIn: HOME_SIGN_IN,
      wire: { homeContextStatus: 429 },
    },
    {
      account: 'classic',
      name: 'MELCloud Classic, its listing answered 401 whatever the key',
      overrides: { home: null },
      signIn: CLASSIC_SIGN_IN,
      wire: { classicListingStatus: 401 },
    },
  ] as const)(
    'should sign in once to $name, not at every call',
    async ({ account, overrides, signIn, wire }) => {
      const requests = stageWire(wire)
      const { store } = createMemoryStore()
      const options = toTestOptions(store, overrides)

      const first = await openThenClose(options)
      const second = await openThenClose(options)
      const third = await openThenClose(options)

      expect(
        [first, second, third].map((accounts) => accounts[account]),
      ).toStrictEqual(['signed_out', 'signed_out', 'signed_out'])
      expect(toPaths(requests).filter((path) => path === signIn)).toHaveLength(
        1,
      )
      await expect(readStoredPause(store, account)).resolves.toBe(15)
    },
  )

  // The pause holds sign-ins back, nothing else: the session the sign-in
  // got is resumed at every call, and serves as soon as MELCloud lists.
  it('should serve the account as soon as MELCloud lists it again, the pause still running', async () => {
    stageWire({ homeContextStatus: 403 })
    const { store } = createMemoryStore()
    const options = toTestOptions(store, { classic: null })
    await openThenClose(options)
    const requests = stageWire()

    const accounts = await openThenClose(options)

    expect(accounts.home).toBe('signed_in')
    expect(toPaths(requests)).toStrictEqual(['/context'])
    await expect(readStoredPause(store, 'home')).resolves.toBe(15)
  })

  // What MELCloud's own answer earned is not shortened: a throttled
  // sign-in pauses for as long as the SDK says.
  it('should leave the pause a throttled sign-in earned as it is', async () => {
    stageWire({ homeSignInStatus: 429 })
    const { store } = createMemoryStore()

    const accounts = await openThenClose(
      toTestOptions(store, { classic: null }),
    )

    expect(accounts.home).toBe('signed_out')
    await expect(readStoredPause(store, 'home')).resolves.toBe(120)
  })

  // The page the credentials are sent to may be one MELCloud Home cannot
  // serve for now, which says nothing of the pair. Until melcloud-api
  // 64.0.0 the SDK read a refusal there and left its fifteen minutes. It
  // now leaves a minute under the same setting, or the two hours of a
  // throttle, and the store carries either: the call that follows sends
  // nothing, so an outage of that page costs one sign-in a minute at most,
  // never one at each call.
  it.each([
    { pause: 1, status: 502 },
    { pause: 1, status: 503 },
    { pause: 1, status: 504 },
    { pause: 120, status: 429 },
  ])(
    'should pause $pause min after a sign-in that ended on a page answered $status',
    async ({ pause, status }) => {
      const requests = stageWire({ homeSubmissionStatus: status })
      const { store } = createMemoryStore()
      const options = toTestOptions(store, { classic: null })

      const first = await openThenClose(options)
      const signIn = toPaths(requests)
      const stored = await readStoredPause(store, 'home')
      const second = await openThenClose(options)

      expect({ first: first.home, second: second.home }).toStrictEqual({
        first: 'signed_out',
        second: 'signed_out',
      })
      expect(signIn).toStrictEqual([
        HOME_SIGN_IN,
        '/connect/authorize',
        '/login',
        '/login',
      ])
      expect(stored).toBe(pause)
      expect(toPaths(requests)).toStrictEqual(signIn)
    },
  )

  // The pause answers a sign-in that was spent. A sign-in step that signed
  // in to nothing leaves none: a session nobody refused stands over a
  // listing answered with no word on it, the key of MELCloud Classic as
  // the tokens of MELCloud Home, and the SDK asks for no other. So a call
  // costs such an account its listing twice, once for each step of the
  // opening, and no sign-in, at the third call as at the first. (A
  // status the SDK retries, a 500 or a 503, never gets that far: the
  // first step's three listings use up the account's time.)
  it.each([
    {
      account: 'classic',
      listing: CLASSIC_LISTING,
      name: 'MELCloud Classic, its listing answered 403',
      overrides: { home: null },
      seed: seedClassicKey,
      wire: { classicListingStatus: 403 },
    },
    {
      account: 'classic',
      listing: CLASSIC_LISTING,
      name: 'MELCloud Classic, its listing answered 429',
      overrides: { home: null },
      seed: seedClassicKey,
      wire: { classicListingStatus: 429 },
    },
    {
      account: 'home',
      listing: '/context',
      name: 'MELCloud Home, its listing answered 403',
      overrides: { classic: null },
      seed: seedHomeSession,
      wire: { homeContextStatus: 403 },
    },
    {
      account: 'home',
      listing: '/context',
      name: 'MELCloud Home, its listing answered 429',
      overrides: { classic: null },
      seed: seedHomeSession,
      wire: { homeContextStatus: 429 },
    },
  ] as const)(
    'should sign in to nothing, and hold nothing back, over a stored session of $name',
    async ({ account, listing, overrides, seed, wire }) => {
      const requests = stageWire(wire)
      const { store } = createMemoryStore()
      await seed(store)
      const options = toTestOptions(store, overrides)

      const first = await openThenClose(options)
      await openThenClose(options)
      const third = await openThenClose(options)

      expect([first[account], third[account]]).toStrictEqual([
        'signed_out',
        'signed_out',
      ])
      expect(toPaths(requests)).toStrictEqual(
        Array.from({ length: 6 }, () => listing),
      )
      await expect(readStoredPause(store, account)).resolves.toBeNull()
    },
  )

  // The credentials are the sign-in step's alone. A client that signed in
  // and is then refused a request does not sign in again on its own,
  // outside the place: the next call does, in its turn.
  it('should not sign in again from a call that signed in, when MELCloud refuses one of its requests', async () => {
    const requests = stageWire()
    interceptWire(async (request, pass) =>
      request.url.endsWith('/Group/SetAta')
        ? new Response(null, { status: 401 })
        : pass(),
    )
    const { store } = createMemoryStore()
    const melcloud = await openMelcloud(
      toTestOptions(store, { home: null }),
      AbortSignal.timeout(5000),
    )

    await expect(
      writeAtaGroup(melcloud, {
        update: { power: false },
        zoneId: 'buildings_1',
      }),
    ).rejects.toThrow('401')

    await melcloud.close()

    expect(
      toPaths(requests).filter((path) => path === CLASSIC_SIGN_IN),
    ).toHaveLength(1)
  })
})

describe('a session and the credentials that opened it', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('should sign in again when the credentials of an account change', async () => {
    stageWire()
    const { store } = createMemoryStore()
    const first = await openMelcloud(
      toTestOptions(store, { home: null }),
      AbortSignal.timeout(5000),
    )
    await first.close()
    const requests = stageWire()

    await openMelcloud(
      toTestOptions(store, {
        classic: { password: 'another-password', username: 'another-account' },
        home: null,
      }),
      AbortSignal.timeout(5000),
    )

    expect(toPaths(requests)).toStrictEqual([CLASSIC_SIGN_IN, CLASSIC_LISTING])
  })

  it('should not ask MELCloud again right after a refusal, the credentials unchanged', async () => {
    stageWire({ classicLogin: { ErrorId: 1, LoginData: null } })
    const { store } = createMemoryStore()
    const first = await openMelcloud(
      toTestOptions(store, { home: null }),
      AbortSignal.timeout(5000),
    )
    await first.close()
    const requests = stageWire()

    const melcloud = await openMelcloud(
      toTestOptions(store, { home: null }),
      AbortSignal.timeout(5000),
    )

    expect(melcloud.accounts.classic).toBe('signed_out')
    expect(requests).toStrictEqual([])
  })

  it('should try a corrected password at once', async () => {
    stageWire({ classicLogin: { ErrorId: 1, LoginData: null } })
    const { store } = createMemoryStore()
    const first = await openMelcloud(
      toTestOptions(store, { home: null }),
      AbortSignal.timeout(5000),
    )
    await first.close()
    const requests = stageWire()

    const melcloud = await openMelcloud(
      toTestOptions(store, {
        classic: {
          password: 'corrected-password',
          username: 'someone@example.com',
        },
        home: null,
      }),
      AbortSignal.timeout(5000),
    )

    expect(melcloud.accounts.classic).toBe('signed_in')
    expect(toPaths(requests)).toStrictEqual([CLASSIC_SIGN_IN, CLASSIC_LISTING])
  })
})

describe('what a call writes to the store', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('should write a session once when it signs in, and nothing when it resumes it', async () => {
    stageWire()
    const { store, writes } = createMemoryStore()
    const first = await openMelcloud(
      toTestOptions(store, { home: null }),
      AbortSignal.timeout(5000),
    )
    await first.close()

    expect(writes).toStrictEqual(['melcloud:classic'])

    const second = await openMelcloud(
      toTestOptions(store, { home: null }),
      AbortSignal.timeout(5000),
    )
    await second.close()

    expect(second.accounts.classic).toBe('signed_in')
    expect(writes).toStrictEqual(['melcloud:classic'])
  })

  // MELCloud Home says that a unit has lost its link, never since when:
  // the SDK keeps that instant with the session (melcloud-api 63.2.0), and
  // the store carries it like any setting. It costs one write when a unit
  // loses its link and one when it finds it again, never one at each call.
  it('should write a session when a unit loses its link or finds it again, and at no other call', async () => {
    const { store, writes } = createMemoryStore()
    const options = toTestOptions(store, { classic: null })
    const callOver = async (hasSilentUnit: boolean): Promise<number> => {
      stageWire({ hasSilentUnit })
      await openThenClose(options)
      return writes.length
    }

    const signedIn = await callOver(false)
    const cutOff = await callOver(true)
    const stillCutOff = await callOver(true)
    const back = await callOver(false)
    const stillBack = await callOver(false)

    expect({ back, cutOff, signedIn, stillBack, stillCutOff }).toStrictEqual({
      back: 3,
      cutOff: 2,
      signedIn: 1,
      stillBack: 3,
      stillCutOff: 2,
    })
  })

  it('should store when a call ends the session it could not store when it opened', async () => {
    stageWire()
    const { entries, store } = createMemoryStore({
      key: 'melcloud:classic',
      operation: 'put',
      times: 1,
    })
    const logger = toLogger()
    const melcloud = await openMelcloud(
      toTestOptions(store, { home: null, logger }),
      AbortSignal.timeout(5000),
    )

    expect(melcloud.accounts.classic).toBe('signed_in')
    expect(entries.has('melcloud:classic')).toBe(false)

    await melcloud.close()

    expect(entries.has('melcloud:classic')).toBe(true)
    expect(logger.error).toHaveBeenCalledTimes(1)
  })
})

describe('calls made at once', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  // MELCloud throttles sign-ins, and every call opens the accounts with a
  // client of its own: calls that arrive together take turns, and the
  // session the first one opened serves the others.
  it('should sign in once', async () => {
    const requests = stageWire({ delayMs: 1 })
    const { store } = createMemoryStore()

    const calls = await Promise.all(
      Array.from({ length: 5 }, async () =>
        openMelcloud(toTestOptions(store), AbortSignal.timeout(5000)),
      ),
    )

    expect(calls.map(({ accounts }) => accounts)).toStrictEqual(
      Array.from({ length: 5 }, () => ({
        classic: 'signed_in',
        home: 'signed_in',
      })),
    )
    expect(
      toPaths(requests).filter((path) => path === CLASSIC_SIGN_IN),
    ).toHaveLength(1)
    expect(
      toPaths(requests).filter((path) => path === HOME_SIGN_IN),
    ).toHaveLength(1)

    await Promise.all(calls.map(async (melcloud) => melcloud.close()))
  })

  // A call that runs out of time while another one signs in has asked
  // MELCloud nothing: the account is not served this time, and no pause is
  // left behind for a sign-in that was never made. Its giving up lets
  // nobody in: a call made after it still waits for the sign-in in flight,
  // and resumes the session it leaves.
  it('should give up an account another call is signing in to, nothing asked', async () => {
    const requests = stageWire({ delayMs: 200 })
    const { store } = createMemoryStore()
    const read = vi.spyOn(store, 'get')
    const logger = toLogger()
    const first = openMelcloud(
      toTestOptions(store, { home: null }),
      AbortSignal.timeout(5000),
    )
    await untilSignInAsked(requests)
    const readsBefore = read.mock.calls.length

    const second = await openMelcloud(
      toTestOptions(store, { home: null, logger, openTimeoutMs: 50 }),
      AbortSignal.timeout(5000),
    )
    const readsOfSecond = read.mock.calls.length - readsBefore
    const third = openMelcloud(
      toTestOptions(store, { home: null }),
      AbortSignal.timeout(5000),
    )

    expect(second.accounts.classic).toBe('signed_out')
    // Nor has it asked the store anything, once it gave up its wait.
    expect(readsOfSecond).toBe(0)
    expect(toPaths(requests)).toStrictEqual([CLASSIC_SIGN_IN])
    expect(logger.error).toHaveBeenCalledWith(
      'MELCloud Classic could not be opened:',
      expect.objectContaining({ name: 'AbortError' }),
    )

    await second.close()
    const opened = [await first, await third]

    expect(opened.map(({ accounts }) => accounts.classic)).toStrictEqual([
      'signed_in',
      'signed_in',
    ])
    expect(toPaths(requests)).toStrictEqual([
      CLASSIC_SIGN_IN,
      CLASSIC_LISTING,
      CLASSIC_LISTING,
    ])

    await Promise.all(opened.map(async (melcloud) => melcloud.close()))
  })

  // A call that holds a session has a listing to make and no sign-in: such
  // calls open side by side, however long MELCloud takes to answer each.
  it('should open side by side the calls that hold a session', async () => {
    stageWire()
    const { store } = createMemoryStore()
    const first = await openMelcloud(
      toTestOptions(store, { home: null }),
      AbortSignal.timeout(5000),
    )
    await first.close()
    stageWire({ delayMs: 100 })

    const calls = await Promise.all(
      Array.from({ length: 4 }, async () =>
        openMelcloud(
          toTestOptions(store, { home: null, openTimeoutMs: 350 }),
          AbortSignal.timeout(5000),
        ),
      ),
    )

    expect(calls.map(({ accounts }) => accounts.classic)).toStrictEqual(
      Array.from({ length: 4 }, () => 'signed_in'),
    )

    await Promise.all(calls.map(async (melcloud) => melcloud.close()))
  })

  // MELCloud not answering at all: the call that signs in is cut by its
  // budget, and those that waited for it have seen it fail and ask nothing.
  it('should ask a MELCloud that does not answer once, however many calls wait', async () => {
    const requests = stageWire({ isClassicSilent: true })
    const { store } = createMemoryStore()

    const calls = await Promise.all(
      Array.from({ length: 5 }, async () =>
        openMelcloud(
          toTestOptions(store, { home: null, openTimeoutMs: 100 }),
          AbortSignal.timeout(5000),
        ),
      ),
    )

    expect(calls.map(({ accounts }) => accounts.classic)).toStrictEqual(
      Array.from({ length: 5 }, () => 'signed_out'),
    )
    expect(toPaths(requests)).toStrictEqual([CLASSIC_SIGN_IN])

    await Promise.all(calls.map(async (melcloud) => melcloud.close()))
  })

  // A session MELCloud ended on its side: each call finds it out with a
  // listing of its own, and one of them signs in for all.
  it('should sign in once for the calls that hold a session MELCloud no longer takes', async () => {
    const requests = stageWire({ classicRefusedKey: 'ended', delayMs: 1 })
    const { store } = createMemoryStore()
    await seedClassicSession(store, 'ended')

    const calls = await Promise.all(
      Array.from({ length: 4 }, async () =>
        openMelcloud(
          toTestOptions(store, { home: null }),
          AbortSignal.timeout(5000),
        ),
      ),
    )

    expect(calls.map(({ accounts }) => accounts.classic)).toStrictEqual(
      Array.from({ length: 4 }, () => 'signed_in'),
    )
    expect(
      toPaths(requests).filter((path) => path === CLASSIC_SIGN_IN),
    ).toHaveLength(1)

    await Promise.all(calls.map(async (melcloud) => melcloud.close()))
  })

  // The pause a refusal earns is what keeps the next call from asking
  // again, and a store that fails cannot keep it. The calls of the burst
  // do not need it: they waited for that sign-in, and saw it fail.
  it('should present a refused password once to a burst whose pause could not be stored', async () => {
    const requests = stageWire({
      classicLogin: { ErrorId: 1, LoginData: null },
      delayMs: 200,
    })
    const { store } = createMemoryStore({
      key: 'melcloud:classic',
      operation: 'put',
    })
    const open = async (): ReturnType<typeof openMelcloud> =>
      openMelcloud(
        toTestOptions(store, { home: null }),
        AbortSignal.timeout(5000),
      )
    const atOnce = Array.from({ length: 3 }, async () => open())
    await untilSignInAsked(requests)
    const meanwhile = Array.from({ length: 2 }, async () => open())

    const calls = await Promise.all([...atOnce, ...meanwhile])

    expect(calls.map(({ accounts }) => accounts.classic)).toStrictEqual(
      Array.from({ length: 5 }, () => 'signed_out'),
    )
    expect(toPaths(requests)).toStrictEqual([CLASSIC_SIGN_IN])

    await Promise.all(calls.map(async (melcloud) => melcloud.close()))
  })

  // A call the runtime ended while it signed in never gives its place
  // back. It stops counting when its own budget runs out: the calls made
  // meanwhile wait and give up, the next one signs in.
  it('should not wait for a sign-in whose call ran out of time', async () => {
    const requests = stageWire()
    const { store } = createMemoryStore()
    const stuck = withSilentRead(store, 2)
    const ended = openMelcloud(
      toTestOptions(stuck.store, { home: null, openTimeoutMs: 300 }),
      AbortSignal.timeout(5000),
    )
    await vi.waitUntil(() => stuck.isReached(), { interval: 2 })

    const meanwhile = await openMelcloud(
      toTestOptions(stuck.store, { home: null, openTimeoutMs: 100 }),
      AbortSignal.timeout(5000),
    )
    await wait(300)
    const next = await openMelcloud(
      toTestOptions(stuck.store, { home: null }),
      AbortSignal.timeout(5000),
    )

    expect(meanwhile.accounts.classic).toBe('signed_out')
    expect(next.accounts.classic).toBe('signed_in')
    expect(toPaths(requests)).toStrictEqual([CLASSIC_SIGN_IN, CLASSIC_LISTING])
    await expect(Promise.race([ended, stillOpeningAfter(10)])).resolves.toBe(
      'still opening',
    )

    await Promise.all([meanwhile.close(), next.close()])
  })

  // A call whose budget ran out while it signed in can still be storing
  // what it got when another takes its place. The place is then that
  // other call's: the first one, done at last, leaves it alone.
  it('should leave its place to the call that took it over', async () => {
    const requests = stageWire({ delayMs: 150 })
    const { store } = createMemoryStore()
    const slow = withSlowWrites(store, 300)
    const logger = toLogger()
    const first = openMelcloud(
      toTestOptions(slow, { home: null, openTimeoutMs: 60 }),
      AbortSignal.timeout(5000),
    )
    await untilSignInAsked(requests)
    await wait(100)
    const second = openMelcloud(
      toTestOptions(slow, { home: null }),
      AbortSignal.timeout(5000),
    )
    await first

    const third = await openMelcloud(
      toTestOptions(slow, { home: null, logger, openTimeoutMs: 80 }),
      AbortSignal.timeout(5000),
    )

    expect(third.accounts.classic).toBe('signed_out')
    expect(logger.error).toHaveBeenCalledWith(
      'MELCloud Classic could not be opened:',
      expect.objectContaining({ name: 'AbortError' }),
    )

    const opened = [await first, await second, third]

    expect(opened.map(({ accounts }) => accounts.classic)).toStrictEqual([
      'signed_out',
      'signed_in',
      'signed_out',
    ])
    expect(toPaths(requests)).toStrictEqual([
      CLASSIC_SIGN_IN,
      CLASSIC_SIGN_IN,
      CLASSIC_LISTING,
    ])

    await Promise.all(opened.map(async (melcloud) => melcloud.close()))
  })

  // A call whose budget ran out while it resumed has nothing left to wait
  // with. It used to wait for whoever was signing in all the same (fourth
  // review): past its budget, the other account held up with it, and for
  // ever behind a call the runtime had ended.
  it('should give up an account whose budget ran out, however long another call then signs in for', async () => {
    stageWire({ classicRefusedKey: 'ended' })
    const classic = holdClassic({ isSignInHeld: true, silentListing: 1 })
    const { store } = createMemoryStore()
    await seedClassicSession(store, 'ended')
    const early = openMelcloud(
      toTestOptions(store, { home: null, openTimeoutMs: 400 }),
      AbortSignal.timeout(5000),
    )
    await vi.waitUntil(() => classic.seen.listings === 1, { interval: 2 })
    const signingIn = openMelcloud(
      toTestOptions(store, { home: null }),
      AbortSignal.timeout(5000),
    )
    await vi.waitUntil(() => classic.seen.signIns === 1, { interval: 2 })

    await expect(
      Promise.race([toClassicStatus(early), stillOpeningAfter(2500)]),
    ).resolves.toBe('signed_out')

    classic.release()
    const opened = [await early, await signingIn]

    expect(opened.map(({ accounts }) => accounts.classic)).toStrictEqual([
      'signed_out',
      'signed_in',
    ])

    await Promise.all(opened.map(async (melcloud) => melcloud.close()))
  })

  // A call that is over before it opens waits for nobody either.
  it('should not wait for a sign-in in flight on a call that is already over', async () => {
    stageWire()
    const classic = holdClassic({ isSignInHeld: true, silentListing: 0 })
    const { store } = createMemoryStore()
    const signingIn = openMelcloud(
      toTestOptions(store, { home: null }),
      AbortSignal.timeout(5000),
    )
    await vi.waitUntil(() => classic.seen.signIns === 1, { interval: 2 })
    const over = openMelcloud(
      toTestOptions(store, { home: null }),
      AbortSignal.abort(),
    )

    await expect(
      Promise.race([toClassicStatus(over), stillOpeningAfter(2500)]),
    ).resolves.toBe('signed_out')

    classic.release()
    const opened = [await over, await signingIn]
    await Promise.all(opened.map(async (melcloud) => melcloud.close()))
  })

  // A resume that finds its session ended clears it, and what it writes
  // back is what IT read. By then another call may have signed in: over
  // the session it stored, that session was signed in for a second time,
  // and over the pause a throttled sign-in earned, the sign-in was
  // presented again (fourth review). A call that only resumed never
  // writes over what another wrote since it read.
  it.each([
    {
      name: 'taken: the session it got serves both',
      pause: null,
      statuses: ['signed_in', 'signed_in'],
      wire: {},
    },
    {
      name: 'throttled: the pause it earned is kept',
      pause: 120,
      statuses: ['signed_out', 'signed_out'],
      wire: { homeSignInStatus: 429 },
    },
  ])(
    'should sign in once to MELCloud Home for two calls that find its session ended, one of them late, the sign-in $name',
    async ({ pause, statuses, wire }) => {
      const ended = stageEndedHomeSession(wire)
      const { store } = createMemoryStore()
      await seedHomeTokens(store, ENDED_TOKENS)
      const slow = openMelcloud(
        toTestOptions(store, { classic: null }),
        AbortSignal.timeout(5000),
      )
      await vi.waitUntil(() => ended.refreshes() === 1, { interval: 2 })
      const fast = await openMelcloud(
        toTestOptions(store, { classic: null }),
        AbortSignal.timeout(5000),
      )
      ended.release()
      const late = await slow

      expect([fast.accounts.home, late.accounts.home]).toStrictEqual(statuses)
      expect(
        toPaths(ended.requests).filter((path) => path === HOME_SIGN_IN),
      ).toHaveLength(1)
      await expect(readStoredPause(store, 'home')).resolves.toBe(pause)

      await Promise.all([fast.close(), late.close()])
    },
  )

  it('should present a refused password once', async () => {
    const requests = stageWire({
      classicLogin: { ErrorId: 1, LoginData: null },
      delayMs: 1,
    })
    const { store } = createMemoryStore()

    const calls = await Promise.all(
      Array.from({ length: 5 }, async () =>
        openMelcloud(
          toTestOptions(store, { home: null }),
          AbortSignal.timeout(5000),
        ),
      ),
    )

    expect(calls.map(({ accounts }) => accounts.classic)).toStrictEqual(
      Array.from({ length: 5 }, () => 'signed_out'),
    )
    expect(toPaths(requests)).toStrictEqual([CLASSIC_SIGN_IN])

    await Promise.all(calls.map(async (melcloud) => melcloud.close()))
  })
})
