import {
  type AtaGroup,
  joinFailures,
  NoChangesError,
} from '@olivierzal/melcloud-api'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { openMelcloud } from '../../src/melcloud/clients.ts'
import { AccountNotSignedInError } from '../../src/melcloud/failures.ts'
import {
  MelcloudReadError,
  readAtaGroup,
  writeAtaGroup,
} from '../../src/melcloud/group.ts'
import {
  combineAccountZones,
  listAtaZones,
  resolveAtaZone,
  ZoneNotFoundError,
} from '../../src/melcloud/targets.ts'
import {
  type WireOptions,
  createMemoryStore,
  seedHomeSession,
  stageWire,
  toTestOptions,
} from '../wire.ts'

const open = async (
  options: WireOptions = {},
): ReturnType<typeof openMelcloud> => {
  stageWire(options)
  const { store } = createMemoryStore()
  await seedHomeSession(store)
  return openMelcloud(toTestOptions(store), AbortSignal.timeout(5000))
}

// A group reduced to its write, which fails as told.
const toGroup = (failure?: Error): AtaGroup => ({
  getGroup: async (): ReturnType<AtaGroup['getGroup']> => {
    await Promise.resolve()
    return { ok: true, value: {} }
  },
  getMemberOperationModes: () => [],
  getTemperatureRange: () => null,
  updateGroupState: async (): Promise<void> => {
    await Promise.resolve()
    if (failure !== undefined) {
      throw failure
    }
  },
})

// The house of two groups, which exists as soon as both do.
const toHouse = (classic: AtaGroup, home: AtaGroup): AtaGroup => {
  const house = combineAccountZones(
    { group: classic, units: [] },
    { group: home, units: [] },
  )
  if (house === null) {
    throw new Error('Two groups make a house')
  }
  return house.group
}

describe('the two accounts of a merged house', () => {
  it('should be no group when either half is missing', () => {
    const half = { group: toGroup(), units: [] }

    expect(combineAccountZones(null, half)).toBeNull()
    expect(combineAccountZones(half, null)).toBeNull()
  })

  it('should read and write as one group', async () => {
    const house = toHouse(toGroup(), toGroup())

    await expect(house.getGroup()).resolves.toMatchObject({ ok: true })
    expect(house.getMemberOperationModes({ poweredOnly: true })).toStrictEqual(
      [],
    )
    await expect(
      house.updateGroupState({ Power: true }),
    ).resolves.toBeUndefined()
  })

  it('should count an account with nothing to change as done', async () => {
    const house = toHouse(toGroup(new NoChangesError(1)), toGroup())

    await expect(
      house.updateGroupState({ Power: true }),
    ).resolves.toBeUndefined()
  })

  it('should name the account behind each failure, a fan-out of units included', async () => {
    const house = toHouse(
      toGroup(new Error('Invalid value')),
      toGroup(
        new AggregateError(
          [new Error('fetch failed'), 'unit refused'],
          'Group update failed on members',
        ),
      ),
    )
    const write = async (): Promise<void> => {
      try {
        await house.updateGroupState({ Power: true })
      } catch (error) {
        throw joinFailures(error)
      }
    }

    await expect(write()).rejects.toThrow(
      'Group update failed on groups: MELCloud Classic: Invalid value; MELCloud Home: fetch failed; MELCloud Home: unit refused',
    )
  })
})

describe('the zones of the two accounts', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('should resolve a Home building as a group of its own', async () => {
    const melcloud = await open({ homeBuildingName: 'Chalet' })

    await expect(
      readAtaGroup(melcloud, 'homeBuildings_building-1'),
    ).resolves.toMatchObject({
      memberModes: ['heat'],
      state: { operationMode: 'heat', setTemperature: 21 },
    })
  })

  it('should refuse a unit MELCloud lists that is not air-to-air', async () => {
    const melcloud = await open()

    expect(melcloud.classic?.getById('devices', 13)).not.toBeNull()
    expect(melcloud.home?.getById('unit-2')).not.toBeNull()
    expect(() => resolveAtaZone(melcloud, 'devices_13')).toThrow(
      /No air-to-air zone "devices_13"/v,
    )
    expect(() => resolveAtaZone(melcloud, 'homeDevices_unit-2')).toThrow(
      ZoneNotFoundError,
    )
  })

  it.each([
    ['a building that holds no air-to-air unit', 'buildings_2'],
    ['another spelling of a number', 'buildings_01'],
    ['a number in another notation', 'devices_1.1e1'],
    ['a number after a space', 'devices_ 11'],
  ])(
    'should refuse %s, which the zone list does not give: %j',
    async (_label, zoneId) => {
      const melcloud = await open()

      expect(listAtaZones(melcloud).map(({ id }) => id)).not.toContain(zoneId)
      expect(() => resolveAtaZone(melcloud, zoneId)).toThrow(ZoneNotFoundError)
    },
  )

  // A zone is not gone because its account is not served: the answer
  // names the account to wait for, both for a merged house.
  it.each([
    ['buildings_1', 'MELCloud Classic is', 'account'],
    ['devices_11', 'MELCloud Classic is', 'account'],
    ['areas_1', 'MELCloud Classic is', 'account'],
    ['floors_1', 'MELCloud Classic is', 'account'],
    ['homeBuildings_building-1', 'MELCloud Home is', 'account'],
    ['homeDevices_unit-1', 'MELCloud Home is', 'account'],
    [
      'mergedBuildings_1_building-1',
      'MELCloud Classic and MELCloud Home are',
      'accounts',
    ],
  ])(
    'should say whose sign-in zone %j waits for when neither account is signed in',
    async (zoneId, accounts, waitedFor) => {
      stageWire({
        classicLogin: { ErrorId: 1, LoginData: null },
        homeSignInStatus: 500,
      })
      const { store } = createMemoryStore()
      const melcloud = await openMelcloud(
        toTestOptions(store),
        AbortSignal.timeout(5000),
      )

      expect(melcloud.accounts).toStrictEqual({
        classic: 'signed_out',
        home: 'signed_out',
      })
      expect(() => resolveAtaZone(melcloud, zoneId)).toThrow(
        AccountNotSignedInError,
      )
      expect(() => resolveAtaZone(melcloud, zoneId)).toThrow(
        `${accounts} not signed in, so zone "${zoneId}" is out of reach for now. The zone is not gone: it comes back with its ${waitedFor}`,
      )

      await melcloud.close()
    },
  )

  it('should name the one account of a merged house that is not signed in', async () => {
    stageWire({ homeSignInStatus: 500 })
    const { store } = createMemoryStore()
    const melcloud = await openMelcloud(
      toTestOptions(store),
      AbortSignal.timeout(5000),
    )

    expect(melcloud.accounts).toStrictEqual({
      classic: 'signed_in',
      home: 'signed_out',
    })
    expect(() =>
      resolveAtaZone(melcloud, 'mergedBuildings_1_building-1'),
    ).toThrow(
      'MELCloud Home is not signed in, so zone "mergedBuildings_1_building-1" is out of reach for now. The zone is not gone: it comes back with its account',
    )

    await melcloud.close()
  })

  // An id that is no zone id of either account names nothing, wherever the
  // accounts stand: nobody is told to wait for an account over it.
  it.each([
    'nonsense',
    '',
    'rooms_1',
    'homedevices_unit-1',
    'buildings_abc',
    'buildings_01',
    'buildings_1.5',
    'buildings_-1',
    'devices_1.1e1',
  ])(
    'should refuse %j, which is no zone id, while MELCloud Classic is not signed in',
    async (zoneId) => {
      const melcloud = await open({
        classicLogin: { ErrorId: 1, LoginData: null },
      })

      expect(melcloud.accounts.classic).toBe('signed_out')
      expect(() => resolveAtaZone(melcloud, zoneId)).toThrow(ZoneNotFoundError)

      await melcloud.close()
    },
  )

  // The connector holds no credentials for an account: none of its zones
  // is one here, and there is nothing to wait for.
  it.each([
    [{ classic: null }, 'buildings_1'],
    [{ classic: null }, 'devices_11'],
    [{ classic: null }, 'mergedBuildings_1_building-1'],
    [{ home: null }, 'homeBuildings_building-1'],
    [{ home: null }, 'homeDevices_unit-1'],
    [{ home: null }, 'mergedBuildings_1_building-1'],
  ] as const)(
    'should refuse, with %j left out of the connector, the zone %j',
    async (leftOut, zoneId) => {
      stageWire()
      const { store } = createMemoryStore()
      await seedHomeSession(store)
      const melcloud = await openMelcloud(
        toTestOptions(store, leftOut),
        AbortSignal.timeout(5000),
      )

      expect(() => resolveAtaZone(melcloud, zoneId)).toThrow(ZoneNotFoundError)

      await melcloud.close()
    },
  )

  it('should say that a zone could not be read', async () => {
    const melcloud = await open({ homeBuildingName: 'Chalet' })
    for (const facade of resolveAtaZone(melcloud, 'devices_11').units) {
      vi.spyOn(facade, 'getGroup').mockResolvedValue({
        error: { kind: 'server', status: 500 },
        ok: false,
      })
    }

    await expect(readAtaGroup(melcloud, 'devices_11')).rejects.toThrow(
      MelcloudReadError,
    )
  })

  it('should count a change that changes nothing as done', async () => {
    const melcloud = await open({ homeBuildingName: 'Chalet' })

    await expect(
      writeAtaGroup(melcloud, { update: {}, zoneId: 'buildings_1' }),
    ).resolves.toBeUndefined()
  })

  it('should name both accounts of a merged house when both refuse', async () => {
    const melcloud = await open({
      classicWrite: {
        AttributeErrors: { SetTemperature: ['Invalid value'] },
        Success: false,
      },
      homeWriteStatus: 500,
    })

    await expect(
      writeAtaGroup(melcloud, {
        update: { setTemperature: 22 },
        zoneId: 'mergedBuildings_1_building-1',
      }),
    ).rejects.toThrow(
      /^Group update failed on groups: MELCloud Classic: .+; MELCloud Home: /v,
    )
  })
})
