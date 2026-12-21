import type { Logger } from '@olivierzal/melcloud-api'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { openMelcloud } from '../../src/melcloud/clients.ts'
import { readAtaGroup, writeAtaGroup } from '../../src/melcloud/group.ts'
import { listAtaZones } from '../../src/melcloud/targets.ts'
import {
  type WireRequest,
  createMemoryStore,
  seedClassicPause,
  seedClassicSession,
  seedHomeSession,
  stageWire,
  toTestOptions,
  wait,
  withSilentRead,
  withSlowWrites,
} from '../wire.ts'

// What one account's trouble costs the other, and what a change of
// credentials does to a session stored under the former ones.

const CLASSIC_SIGN_IN = '/Mitsubishi.Wifi.Client/Login/ClientLogin3'

const CLASSIC_LISTING = '/Mitsubishi.Wifi.Client/User/ListDevices'

// The first request of a MELCloud Home sign-in.
const HOME_SIGN_IN = '/connect/par'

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

// What a race is given to lose against: a value that comes after a while.
const after = async <T>(durationMs: number, value: T): Promise<T> => {
  await wait(durationMs)
  return value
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
      writeAtaGroup(melcloud, 'buildings_1', { power: false }),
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
      writeAtaGroup(melcloud, 'buildings_1', { power: false }),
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
      writeAtaGroup(melcloud, 'buildings_1', { power: false }),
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
    await expect(
      writeAtaGroup(melcloud, 'mergedBuildings_1_building-1', { power: false }),
    ).rejects.toThrow('MELCloud Classic is not signed in')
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

  // Left alive until the call ends, the clients of the calls open when a
  // stored pause runs out would each sign in at that instant, all at once.
  it('should not sign in from a call still open when a stored pause ends', async () => {
    const requests = stageWire({
      classicLogin: { ErrorId: 1, LoginData: null },
    })
    const { store } = createMemoryStore()
    await seedClassicPause(store, 300)

    const calls = await Promise.all(
      Array.from({ length: 3 }, async () =>
        openMelcloud(
          toTestOptions(store, { home: null }),
          AbortSignal.timeout(5000),
        ),
      ),
    )
    await wait(450)

    expect(calls.map(({ accounts }) => accounts.classic)).toStrictEqual([
      'signed_out',
      'signed_out',
      'signed_out',
    ])
    expect(toPaths(requests)).toStrictEqual([])

    await Promise.all(calls.map(async (melcloud) => melcloud.close()))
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
    const logger = toLogger()
    const first = openMelcloud(
      toTestOptions(store, { home: null }),
      AbortSignal.timeout(5000),
    )
    await untilSignInAsked(requests)

    const second = await openMelcloud(
      toTestOptions(store, { home: null, logger, openTimeoutMs: 50 }),
      AbortSignal.timeout(5000),
    )
    const third = openMelcloud(
      toTestOptions(store, { home: null }),
      AbortSignal.timeout(5000),
    )

    expect(second.accounts.classic).toBe('signed_out')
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
    await expect(
      Promise.race([ended, after(10, 'still opening')]),
    ).resolves.toBe('still opening')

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
