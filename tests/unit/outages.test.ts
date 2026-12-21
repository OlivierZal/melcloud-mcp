import type { Logger } from '@olivierzal/melcloud-api'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { openMelcloud } from '../../src/melcloud/clients.ts'
import { readAtaGroup, writeAtaGroup } from '../../src/melcloud/group.ts'
import { listAtaZones } from '../../src/melcloud/targets.ts'
import {
  type WireRequest,
  createMemoryStore,
  seedHomeSession,
  stageWire,
  toTestOptions,
} from '../wire.ts'

// What one account's trouble costs the other, and what a change of
// credentials does to a session stored under the former ones.

const CLASSIC_SIGN_IN = '/Mitsubishi.Wifi.Client/Login/ClientLogin3'

const CLASSIC_LISTING = '/Mitsubishi.Wifi.Client/User/ListDevices'

const HOME_ZONES = ['homeBuildings_building-1', 'homeDevices_unit-1']

const toLogger = (): Logger => ({
  error: vi.fn<Logger['error']>(),
  log: vi.fn<Logger['log']>(),
})

const toPaths = (requests: readonly WireRequest[]): string[] =>
  requests.map(({ path }) => path)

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
})

describe('an account that could not sign in', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('should stop, when it is closed, the retry the SDK armed', async () => {
    vi.useFakeTimers({ toFake: ['clearTimeout', 'setTimeout'] })
    stageWire({ homeSignInStatus: 500 })
    const { store } = createMemoryStore()
    const melcloud = await openMelcloud(
      toTestOptions(store, { classic: null }),
      AbortSignal.timeout(5000),
    )

    expect(melcloud.accounts.home).toBe('signed_out')
    expect(vi.getTimerCount()).toBeGreaterThan(0)

    await melcloud.close()

    expect(vi.getTimerCount()).toBe(0)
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
        classic: { password: 'the-right-one', username: 'someone@example.com' },
        home: null,
      }),
      AbortSignal.timeout(5000),
    )

    expect(melcloud.accounts.classic).toBe('signed_in')
    expect(toPaths(requests)).toStrictEqual([CLASSIC_SIGN_IN, CLASSIC_LISTING])
  })
})
