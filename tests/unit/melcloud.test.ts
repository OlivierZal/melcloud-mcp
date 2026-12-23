import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  type Melcloud,
  type MelcloudOptions,
  openMelcloud,
  toCredentials,
} from '../../src/melcloud/clients.ts'
import { readAtaGroup, writeAtaGroup } from '../../src/melcloud/group.ts'
import {
  type KeyValueStore,
  createCipher,
} from '../../src/melcloud/session-store.ts'
import { listAtaZones, ZoneNotFoundError } from '../../src/melcloud/targets.ts'
import { TEST_ENCRYPTION_KEY } from '../secrets.ts'
import {
  type WireOptions,
  type WireRequest,
  createMemoryStore,
  seedHomeSession,
  stageWire,
  toTestOptions,
} from '../wire.ts'

const HOUSE = 'mergedBuildings_1_building-1'

// The three air-to-air units of the stand-in, as a read tells them.
const BUREAU = {
  name: 'Bureau',
  operationMode: 'cool',
  power: false,
  reachable: true,
  roomTemperature: 19.5,
  zoneId: 'devices_12',
}

const CHAMBRE = {
  name: 'Chambre',
  operationMode: 'heat',
  power: true,
  reachable: true,
  roomTemperature: 20,
  zoneId: 'homeDevices_unit-1',
}

const SALON = {
  name: 'Salon',
  operationMode: 'heat',
  power: true,
  reachable: true,
  roomTemperature: 22,
  zoneId: 'devices_11',
}

const WRITE_PATHS = new Set([
  '/Mitsubishi.Wifi.Client/Group/SetAta',
  '/monitor/ataunit/unit-1',
])

// Both accounts, MELCloud Home already holding a session, over the
// stand-in wire: what a request finds once the connector is set up.
const stage = async (
  options: WireOptions = {},
  overrides: Partial<MelcloudOptions> = {},
): Promise<{
  readonly entries: Map<string, string>
  readonly melcloud: Melcloud
  readonly requests: WireRequest[]
  readonly store: KeyValueStore
}> => {
  const requests = stageWire(options)
  const { entries, store } = createMemoryStore()
  await seedHomeSession(store)
  const melcloud = await openMelcloud(
    toTestOptions(store, overrides),
    AbortSignal.timeout(5000),
  )
  return { entries, melcloud, requests, store }
}

const toWrites = (requests: readonly WireRequest[]): WireRequest[] =>
  requests.filter(({ path }) => WRITE_PATHS.has(path))

describe('the MELCloud accounts of a request', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it.each([
    { isConfigured: true, password: 'a-password', username: 'someone' },
    { isConfigured: false, password: 'a-password', username: undefined },
    { isConfigured: false, password: undefined, username: 'someone' },
    { isConfigured: false, password: undefined, username: undefined },
    { isConfigured: false, password: 'a-password', username: '' },
    { isConfigured: false, password: '', username: 'someone' },
  ])(
    'should take an account as configured only when both its secrets are set: %j',
    ({ isConfigured, password, username }) => {
      expect(toCredentials(username, password) !== null).toBe(isConfigured)
    },
  )

  it('should list a house both accounts name alike once, over the units of both', async () => {
    const { melcloud } = await stage()

    expect(melcloud.accounts).toStrictEqual({
      classic: 'signed_in',
      home: 'signed_in',
    })
    expect(listAtaZones(melcloud)).toStrictEqual([
      { id: HOUSE, level: 0, name: 'Domicile' },
      { id: 'devices_12', level: 1, name: 'Bureau' },
      { id: 'homeDevices_unit-1', level: 1, name: 'Chambre' },
      { id: 'devices_11', level: 1, name: 'Salon' },
    ])
  })

  it('should list each account its own building when the names differ', async () => {
    const { melcloud } = await stage({ homeBuildingName: 'Chalet' })

    expect(listAtaZones(melcloud)).toStrictEqual([
      { id: 'homeBuildings_building-1', level: 0, name: 'Chalet' },
      { id: 'homeDevices_unit-1', level: 1, name: 'Chambre' },
      { id: 'buildings_1', level: 0, name: 'Domicile' },
      { id: 'devices_12', level: 1, name: 'Bureau' },
      { id: 'devices_11', level: 1, name: 'Salon' },
    ])
  })

  it('should leave out an account no credentials are given for', async () => {
    const { melcloud, requests } = await stage({}, { home: null })

    expect(melcloud.accounts.home).toBe('not_configured')
    expect(listAtaZones(melcloud).map(({ id }) => id)).toStrictEqual([
      'buildings_1',
      'devices_12',
      'devices_11',
    ])
    expect(requests.map(({ path }) => path)).not.toContain('/context')
  })

  it('should read an account MELCloud refuses as signed out, the other one served', async () => {
    const { melcloud } = await stage({
      classicLogin: { ErrorId: 1, LoginData: null },
    })

    expect(melcloud.accounts).toStrictEqual({
      classic: 'signed_out',
      home: 'signed_in',
    })
    expect(listAtaZones(melcloud).map(({ id }) => id)).toStrictEqual([
      'homeBuildings_building-1',
      'homeDevices_unit-1',
    ])
  })

  it('should read a Classic building by name, a mixed field as null, with the modes of the units that are on', async () => {
    const { melcloud } = await stage({ homeBuildingName: 'Chalet' })

    await expect(readAtaGroup(melcloud, 'buildings_1')).resolves.toStrictEqual({
      memberModes: ['heat'],
      state: {
        fanSpeed: 'moderate',
        operationMode: null,
        power: null,
        setTemperature: 24,
        vaneHorizontal: 'auto',
        vaneVertical: 'auto',
      },
      units: [BUREAU, SALON],
      zoneId: 'buildings_1',
    })
  })

  // MELCloud Classic answers its own route for a group with a failure on
  // some buildings, whose units it lists well: a read asks it nothing
  // beyond the listing the call opened with.
  it('should read a zone off the listing alone', async () => {
    const { melcloud, requests } = await stage({ homeBuildingName: 'Chalet' })
    const sentBefore = requests.length

    await readAtaGroup(melcloud, 'buildings_1')
    await readAtaGroup(melcloud, 'homeBuildings_building-1')

    expect(requests.slice(sentBefore)).toStrictEqual([])
  })

  it('should say which unit no longer talks to MELCloud, with the last it was known to hold', async () => {
    const { melcloud } = await stage({ hasSilentUnit: true })

    await expect(readAtaGroup(melcloud, HOUSE)).resolves.toMatchObject({
      units: [
        { ...BUREAU, reachable: false },
        { ...CHAMBRE, reachable: false },
        SALON,
      ],
    })
    await expect(readAtaGroup(melcloud, 'devices_12')).resolves.toMatchObject({
      state: { operationMode: 'cool', power: false, setTemperature: 24 },
      units: [{ ...BUREAU, reachable: false }],
    })
  })

  // One unit MELCloud knows little of used to be able to take the whole
  // zone down with it: the answer was refused by its own schema. On either
  // account a room temperature the listing lacks is told as missing: a
  // MELCloud Home one read 0, a temperature, until melcloud-api 64.0.0.
  it('should read a zone over units listed without their temperature or their power', async () => {
    const { melcloud } = await stage({ hasBlankUnit: true })

    await expect(readAtaGroup(melcloud, HOUSE)).resolves.toMatchObject({
      memberModes: ['heat'],
      state: { power: null },
      units: [
        BUREAU,
        { ...CHAMBRE, roomTemperature: null },
        { ...SALON, power: false, roomTemperature: null },
      ],
    })
  })

  // Wherever MELCloud stands them, and whatever it lists of the place: a
  // read covers the units a write reaches.
  it.each([
    {
      names: ['Cave', 'Studio', 'Palier', 'Alcôve', 'Grenier'],
      zoneId: 'buildings_4',
    },
    { names: ['Palier', 'Alcôve'], zoneId: 'floors_5' },
    { names: ['Studio'], zoneId: 'areas_1' },
    { names: ['Alcôve'], zoneId: 'areas_2' },
    { names: ['Cave'], zoneId: 'devices_41' },
  ])('should read every unit under $zoneId', async ({ names, zoneId }) => {
    const { melcloud } = await stage({ hasFloors: true })
    const { units } = await readAtaGroup(melcloud, zoneId)

    expect(units.map(({ name }) => name)).toStrictEqual(names)
  })

  // A widget draws the units of a zone beside the picker it took the zone
  // from: one order for both, the zone list's, whichever account a unit is
  // on. A unit the list has no line for comes after the others.
  it('should answer the units of a zone in the order the zone list gives them', async () => {
    const { melcloud } = await stage({ hasFloors: true })
    const toUnitIds = async (zoneId: string): Promise<string[]> => {
      const { units } = await readAtaGroup(melcloud, zoneId)
      return units.map(({ zoneId: unitId }) => unitId)
    }

    expect(listAtaZones(melcloud).map(({ id }) => id)).toStrictEqual([
      HOUSE,
      'devices_12',
      'homeDevices_unit-1',
      'devices_11',
      'buildings_4',
      'devices_41',
      'areas_1',
      'devices_42',
      'floors_5',
      'devices_43',
      'areas_2',
      'devices_44',
    ])
    await expect(toUnitIds(HOUSE)).resolves.toStrictEqual([
      'devices_12',
      'homeDevices_unit-1',
      'devices_11',
    ])
    await expect(toUnitIds('buildings_4')).resolves.toStrictEqual([
      'devices_41',
      'devices_42',
      'devices_43',
      'devices_44',
      'devices_45',
    ])
  })

  it('should read a single unit of each account', async () => {
    const { melcloud } = await stage()

    await expect(
      readAtaGroup(melcloud, 'homeDevices_unit-1'),
    ).resolves.toMatchObject({
      memberModes: ['heat'],
      state: { operationMode: 'heat', power: true, setTemperature: 21 },
    })
    await expect(readAtaGroup(melcloud, 'devices_12')).resolves.toMatchObject({
      memberModes: [],
      state: { operationMode: 'cool', power: false },
    })
  })

  it('should read a merged house as one group, null wherever its two accounts differ', async () => {
    const { melcloud } = await stage()

    await expect(readAtaGroup(melcloud, HOUSE)).resolves.toStrictEqual({
      memberModes: ['heat', 'heat'],
      state: {
        fanSpeed: null,
        operationMode: null,
        power: null,
        setTemperature: null,
        vaneHorizontal: 'auto',
        vaneVertical: 'auto',
      },
      units: [BUREAU, CHAMBRE, SALON],
      zoneId: HOUSE,
    })
  })

  it('should write a Classic zone in one request and read nothing around it', async () => {
    const { melcloud, requests } = await stage({ homeBuildingName: 'Chalet' })
    const sentBefore = requests.length

    await writeAtaGroup(melcloud, {
      update: { operationMode: 'cool', setTemperature: 22.5 },
      zoneId: 'buildings_1',
    })

    expect(requests.slice(sentBefore)).toStrictEqual([
      {
        body: {
          Specification: { BuildingID: 1 },
          State: { OperationMode: 3, SetTemperature: 22.5 },
        },
        method: 'POST',
        path: '/Mitsubishi.Wifi.Client/Group/SetAta',
      },
    ])
  })

  it('should write a merged house to both accounts', async () => {
    const { melcloud, requests } = await stage()

    await writeAtaGroup(melcloud, { update: { power: false }, zoneId: HOUSE })

    expect(
      toWrites(requests).map(({ method, path }) => `${method} ${path}`),
    ).toStrictEqual([
      'POST /Mitsubishi.Wifi.Client/Group/SetAta',
      'PUT /monitor/ataunit/unit-1',
    ])
  })

  // Two houses both accounts list: a change to one reaches its own two
  // buildings, and the ids of MELCloud Home, underscores included, are
  // read whole.
  it('should write a house to its own buildings when the accounts hold two', async () => {
    const { melcloud, requests } = await stage({ hasSecondHouse: true })
    const toSent = (from: number): unknown[][] =>
      requests
        .slice(from)
        .filter(({ method }) => method !== 'GET')
        .map(({ body, method, path }) => [method, path, body])
    const sentBeforeChalet = requests.length

    await writeAtaGroup(melcloud, {
      update: { power: false },
      zoneId: 'mergedBuildings_3_building_2',
    })

    expect(toSent(sentBeforeChalet)).toStrictEqual([
      [
        'POST',
        '/Mitsubishi.Wifi.Client/Group/SetAta',
        { Specification: { BuildingID: 3 }, State: { Power: false } },
      ],
      ['PUT', '/monitor/ataunit/unit_2_a', { power: false }],
    ])

    const sentBeforeDomicile = requests.length
    await writeAtaGroup(melcloud, { update: { power: false }, zoneId: HOUSE })

    expect(toSent(sentBeforeDomicile)).toStrictEqual([
      [
        'POST',
        '/Mitsubishi.Wifi.Client/Group/SetAta',
        { Specification: { BuildingID: 1 }, State: { Power: false } },
      ],
      ['PUT', '/monitor/ataunit/unit-1', { power: false }],
    ])
  })

  it('should resolve the ids of MELCloud Home that hold underscores', async () => {
    const { melcloud, requests } = await stage({
      hasSecondHouse: true,
      homeBuildingName: 'Maison',
    })

    expect(listAtaZones(melcloud).map(({ id }) => id)).toStrictEqual([
      'mergedBuildings_3_building_2',
      'homeDevices_unit_2_a',
      'devices_31',
      'buildings_1',
      'devices_12',
      'devices_11',
      'homeBuildings_building-1',
      'homeDevices_unit-1',
    ])
    await expect(
      readAtaGroup(melcloud, 'homeDevices_unit_2_a'),
    ).resolves.toMatchObject({ state: { setTemperature: 21 } })

    const sentBefore = requests.length
    await writeAtaGroup(melcloud, {
      update: { power: false },
      zoneId: 'homeDevices_unit_2_a',
    })

    expect(
      requests
        .slice(sentBefore)
        .filter(({ method }) => method !== 'GET')
        .map(({ method, path }) => `${method} ${path}`),
    ).toStrictEqual(['PUT /monitor/ataunit/unit_2_a'])
  })

  // One unit of MELCloud Classic: ONE request, the unit's own, and a
  // setpoint held within what a unit that cools accepts.
  it('should write one Classic unit in one request, within its limits', async () => {
    const { melcloud, requests } = await stage({ homeBuildingName: 'Chalet' })
    const sentBefore = requests.length

    await writeAtaGroup(melcloud, {
      update: { setTemperature: 12 },
      zoneId: 'devices_12',
    })

    expect(
      requests
        .slice(sentBefore)
        .map(({ body, method, path }) => [method, path, body]),
    ).toStrictEqual([
      [
        'POST',
        '/Mitsubishi.Wifi.Client/Device/SetAta',
        expect.objectContaining({ DeviceID: 12, SetTemperature: 16 }),
      ],
    ])
  })

  // A Classic building, floor or area: ONE request for all its units, and a
  // setpoint named alone held within the range they share, by the mode each
  // is in.
  it('should write a Classic zone within the limits its units share', async () => {
    const { melcloud, requests } = await stage({ homeBuildingName: 'Chalet' })
    const zoneId = 'buildings_1'
    await writeAtaGroup(melcloud, { update: { operationMode: 'cool' }, zoneId })
    const sentBefore = requests.length

    await writeAtaGroup(melcloud, { update: { setTemperature: 12 }, zoneId })

    expect(requests.slice(sentBefore)).toMatchObject([
      {
        body: {
          Specification: { BuildingID: 1 },
          State: { SetTemperature: 16 },
        },
        method: 'POST',
      },
    ])
  })

  // MELCloud Classic took it: what follows a write follows this one too.
  it('should name the account of a merged house that did not take a change, the write over all the same', async () => {
    const { melcloud } = await stage({ homeWriteStatus: 500 })
    const onSettled = vi.fn<() => void>()

    await expect(
      writeAtaGroup(melcloud, {
        onSettled,
        update: { power: false },
        zoneId: HOUSE,
      }),
    ).rejects.toThrow(/^MELCloud Home: /v)
    expect(onSettled).toHaveBeenCalledTimes(1)
  })

  it('should say what MELCloud Classic refuses of a change', async () => {
    const { melcloud } = await stage({
      classicWrite: {
        AttributeErrors: { SetTemperature: ['Invalid value'] },
        Success: false,
      },
      homeBuildingName: 'Chalet',
    })

    await expect(
      writeAtaGroup(melcloud, {
        update: { setTemperature: 22 },
        zoneId: 'buildings_1',
      }),
    ).rejects.toThrow(/Invalid value/v)
  })

  // A MELCloud Home building id may hold underscores, as a unit id may: it
  // is told by its prefix and read whole, never cut.
  it('should read a MELCloud Home building whose id holds an underscore', async () => {
    const { melcloud } = await stage(
      { hasSecondHouse: true },
      { classic: null },
    )

    expect(listAtaZones(melcloud).map(({ id }) => id)).toContain(
      'homeBuildings_building_2',
    )
    await expect(
      readAtaGroup(melcloud, 'homeBuildings_building_2'),
    ).resolves.toMatchObject({ zoneId: 'homeBuildings_building_2' })
  })

  // An account MELCloud Home accepts and that holds no home: signed in,
  // with nothing to list.
  it('should serve a MELCloud Home account that holds no home, over no zone', async () => {
    const { melcloud } = await stage(
      { homeContextStatus: 404 },
      { classic: null },
    )

    expect(melcloud.accounts.home).toBe('signed_in')
    expect(listAtaZones(melcloud)).toStrictEqual([])
  })

  it.each([
    'buildings_99',
    'devices_99',
    'floors_1',
    'areas_1',
    'homeBuildings_nowhere',
    'homeDevices_nothing',
    'mergedBuildings_1_elsewhere',
    'rooms_1',
    'nonsense',
    '',
  ])('should refuse the zone id %j, which names no zone', async (zoneId) => {
    const { melcloud } = await stage()

    await expect(readAtaGroup(melcloud, zoneId)).rejects.toThrow(
      ZoneNotFoundError,
    )
  })

  it('should keep the session it was given, encrypted, and nothing else', async () => {
    const { entries, melcloud, store } = await stage()

    await melcloud.close()

    const cipher = await createCipher(TEST_ENCRYPTION_KEY)
    const { classic } = toTestOptions(store)
    const stored = entries.get('melcloud:classic') ?? ''

    expect(stored).not.toContain('context')
    // Read as the store itself does: under its key and its credentials.
    await expect(
      cipher.decrypt(
        stored,
        JSON.stringify([
          'melcloud:classic',
          classic?.username,
          classic?.password,
        ]),
      ),
    ).resolves.toBe(
      JSON.stringify({ contextKey: 'context', expiry: '2099-12-31T00:00:00' }),
    )
  })

  it('should resume a stored session without signing in again', async () => {
    const first = await stage()
    await first.melcloud.close()
    const requests = stageWire()
    const { store } = createMemoryStore()
    await Promise.all(
      [...first.entries].map(async ([key, value]) => store.put(key, value)),
    )

    const melcloud = await openMelcloud(
      toTestOptions(store, { home: null }),
      AbortSignal.timeout(5000),
    )

    expect(melcloud.accounts.classic).toBe('signed_in')
    expect(requests.map(({ path }) => path)).toStrictEqual([
      '/Mitsubishi.Wifi.Client/User/ListDevices',
    ])
  })
})
