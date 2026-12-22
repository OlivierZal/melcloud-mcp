import type { Logger } from '@olivierzal/melcloud-api'
import { vi } from 'vitest'

import type { MelcloudOptions } from '../src/melcloud/clients.ts'
import {
  type KeyValueStore,
  createCipher,
  SessionStore,
} from '../src/melcloud/session-store.ts'
import { TEST_ENCRYPTION_KEY } from './secrets.ts'

// A stand-in for MELCloud's two services, at the level of `fetch`: the
// SDK under test is the real one, signing in, listing and writing against
// answers shaped like the wire's.

/**
 * What a scenario changes on the stand-in's answers.
 */
export interface WireOptions {
  readonly classicListingStatus?: number
  readonly classicLogin?: Readonly<Record<string, unknown>>
  /**
   * A context key MELCloud Classic no longer takes: a listing asked with
   * it is answered 401, as a session that ended on MELCloud's side is.
   */
  readonly classicRefusedKey?: string
  readonly classicWrite?: Readonly<Record<string, unknown>>
  /**
   * How long every answer takes, so that calls made at once overlap as
   * they do on a network.
   */
  readonly delayMs?: number
  /**
   * A unit of each account is listed without some of its values: "Salon",
   * on MELCloud Classic, with neither its room temperature nor whether it
   * is on; "Chambre", on MELCloud Home, without its room temperature.
   */
  readonly hasBlankUnit?: boolean
  /**
   * "Manoir", a MELCloud Classic house with a floor and areas, one of its
   * units under an area the listing does not carry.
   */
  readonly hasFloors?: boolean
  /**
   * A second house both accounts list, "Chalet", whose MELCloud Home ids
   * hold underscores.
   */
  readonly hasSecondHouse?: boolean
  /**
   * A unit of each account no longer talks to MELCloud: "Bureau" has been
   * silent for months, "Chambre" is listed disconnected. What the listing
   * holds of them is the last MELCloud knew.
   */
  readonly hasSilentUnit?: boolean
  readonly homeBuildingName?: string
  readonly homeContextStatus?: number
  readonly homeSignInStatus?: number
  /**
   * The status of the page a MELCloud Home sign-in ends on once the
   * credentials are sent: the hosted page cannot be served, and no code
   * comes back.
   */
  readonly homeSubmissionStatus?: number
  readonly homeWriteStatus?: number
  readonly isClassicSilent?: boolean
  /**
   * A building MELCloud Home answers in a shape the SDK refuses: the
   * identity is read, no unit is listed.
   */
  readonly isHomeBuildingDrifted?: boolean
  readonly isHomeSilent?: boolean
}

/**
 * A request the SDK sent to the stand-in.
 */
export interface WireRequest {
  readonly body: unknown
  readonly method: string
  readonly path: string
}

const CLASSIC_ORIGIN = 'https://app.melcloud.com'

const HOME_ORIGIN = 'https://mobile.bff.melcloudhome.com'

const HOME_AUTH_ORIGIN = 'https://auth.melcloudhome.com'

const COGNITO_ORIGIN =
  'https://live-melcloudhome.auth.eu-west-1.amazoncognito.com'

const HTTP_FOUND = 302

const HTTP_OK = 200

// A unit of building 1 unless the header says otherwise: what the listing
// names it by, then what it holds.
const classicUnit = (
  header: Readonly<Record<string, unknown>> & {
    readonly DeviceID: number
    readonly DeviceName: string
  },
  state: Readonly<Record<string, unknown>> = {},
): Record<string, unknown> => ({
  AreaID: null,
  BuildingID: 1,
  Device: {
    ActualFanSpeed: 3,
    EffectiveFlags: 0,
    ErrorCode: 8000,
    ErrorMessages: '',
    FanSpeed: 3,
    HasAutomaticFanSpeed: true,
    HasError: false,
    HasHalfDegreeIncrements: true,
    MaxTempAutomatic: 31,
    MaxTempCoolDry: 31,
    MaxTempHeat: 31,
    MinTempAutomatic: 16,
    MinTempCoolDry: 16,
    MinTempHeat: 10,
    Offline: false,
    OperationMode: 1,
    OutdoorTemperature: 20,
    Power: true,
    RoomTemperature: 22,
    SetTemperature: 24,
    VaneHorizontalDirection: 0,
    VaneVerticalDirection: 0,
    WifiSignalStrength: -50,
    ...state,
  },
  FloorID: null,
  Type: 0,
  ...header,
})

const classicBuilding = (
  id: number,
  name: string,
  devices: readonly Record<string, unknown>[],
): Record<string, unknown> => ({
  FPDefined: true,
  FPEnabled: false,
  FPMaxTemperature: 16,
  FPMinTemperature: 4,
  HMDefined: false,
  HMEnabled: false,
  HMEndDate: null,
  HMStartDate: null,
  ID: id,
  Location: 10,
  Name: name,
  Structure: { Areas: [], Devices: devices, Floors: [] },
  TimeZone: 0,
})

// "Domicile" holds two air-to-air units, one heating, one cooling and
// switched off, and an air-to-water one. "Garage" holds an air-to-water
// unit alone: no zone of this connector.
const toClassicBuildings = ({
  hasBlankUnit,
  hasSilentUnit,
}: WireOptions): Record<string, unknown>[] => [
  classicBuilding(1, 'Domicile', [
    classicUnit(
      { DeviceID: 11, DeviceName: 'Salon' },
      hasBlankUnit === true
        ? { Power: undefined, RoomTemperature: undefined }
        : {},
    ),
    classicUnit(
      { DeviceID: 12, DeviceName: 'Bureau' },
      {
        OperationMode: 3,
        Power: false,
        RoomTemperature: 19.5,
        ...(hasSilentUnit === true && { LastTimeStamp: '2026-05-03T07:00:00' }),
      },
    ),
    classicUnit({ DeviceID: 13, DeviceName: 'Ballon', Type: 1 }),
  ]),
  classicBuilding(2, 'Garage', [
    classicUnit({
      BuildingID: 2,
      DeviceID: 21,
      DeviceName: 'Chaudière',
      Type: 1,
    }),
  ]),
]

// "Chalet", the second house: one air-to-air unit on MELCloud Classic.
const CLASSIC_CHALET = classicBuilding(3, 'Chalet', [
  classicUnit({ BuildingID: 3, DeviceID: 31, DeviceName: 'Mezzanine' }),
])

// "Manoir": "Cave" stands right under the building, "Studio" in the area
// "Annexe", "Palier" on the floor "Étage", "Alcôve" in "Suite", an area of
// that floor, and "Grenier" in an area the listing does not carry.
const manoirUnit = (
  id: number,
  name: string,
  place: Readonly<Record<string, unknown>> = {},
): Record<string, unknown> =>
  classicUnit({ BuildingID: 4, DeviceID: id, DeviceName: name, ...place })

const manoirArea = (
  id: number,
  name: string,
  { devices, floor }: { devices: readonly unknown[]; floor: number | null },
): Record<string, unknown> => ({
  BuildingId: 4,
  Devices: devices,
  FloorId: floor,
  ID: id,
  Name: name,
})

const CLASSIC_MANOIR = {
  ...classicBuilding(4, 'Manoir', []),
  Structure: {
    Areas: [
      manoirArea(1, 'Annexe', {
        devices: [manoirUnit(42, 'Studio', { AreaID: 1 })],
        floor: null,
      }),
    ],
    Devices: [
      manoirUnit(41, 'Cave'),
      manoirUnit(45, 'Grenier', { AreaID: 99 }),
    ],
    Floors: [
      {
        Areas: [
          manoirArea(2, 'Suite', {
            devices: [manoirUnit(44, 'Alcôve', { AreaID: 2, FloorID: 5 })],
            floor: 5,
          }),
        ],
        BuildingId: 4,
        Devices: [manoirUnit(43, 'Palier', { FloorID: 5 })],
        ID: 5,
        Name: 'Étage',
      },
    ],
  },
}

const toClassicListing = (options: WireOptions): Record<string, unknown>[] => [
  ...toClassicBuildings(options),
  ...(options.hasSecondHouse === true ? [CLASSIC_CHALET] : []),
  ...(options.hasFloors === true ? [CLASSIC_MANOIR] : []),
]

const homeCapabilities = {
  hasAirDirection: true,
  hasAutomaticFanSpeed: true,
  hasAutoOperationMode: true,
  hasCoolOperationMode: true,
  hasDemandSideControl: true,
  hasDryOperationMode: true,
  hasEnergyConsumedMeter: true,
  hasExtendedTemperatureRange: true,
  hasHalfDegreeIncrements: true,
  hasHeatOperationMode: true,
  hasStandby: true,
  hasSwing: true,
  isLegacyDevice: false,
  isMultiSplitSystem: false,
  maxTempAutomatic: 31,
  maxTempCoolDry: 31,
  maxTempHeat: 31,
  minTempAutomatic: 16,
  minTempCoolDry: 16,
  minTempHeat: 10,
  numberOfFanSpeeds: 5,
  supportsWideVane: false,
}

const homeWaterCapabilities = {
  ftcModel: 3,
  hasBoiler: true,
  hasDemandSideControl: true,
  hasDualRoomTemperature: false,
  hasEstimatedEnergyConsumption: true,
  hasEstimatedEnergyProduction: true,
  hasHalfDegrees: true,
  hasHeatZone1: true,
  hasHeatZone2: false,
  hasHotWater: false,
  hasMeasuredEnergyConsumption: false,
  hasMeasuredEnergyProduction: false,
  hasThermostatZone1: true,
  hasThermostatZone2: false,
  hasWirelessRemote: true,
  hasZone2: false,
  immersionHeaterCapacity: 0,
  maxHeatOutput: 0,
  maxImportPower: 0,
  maxSetTankTemperature: 60,
  maxSetTemperature: 30,
  minSetTankTemperature: 40,
  minSetTemperature: 10,
  refridgerentAddress: 0,
  temperatureIncrement: 0.5,
  temperatureIncrementOverride: '2',
  temperatureUnit: '',
}

// What MELCloud Home lists of an air-to-air unit heating at 21, in a room
// at 20.
const HOME_UNIT_SETTINGS = [
  { name: 'Power', value: 'True' },
  { name: 'OperationMode', value: 'Heat' },
  { name: 'SetTemperature', value: '21' },
  { name: 'SetFanSpeed', value: 'Auto' },
  { name: 'VaneHorizontalDirection', value: 'Auto' },
  { name: 'VaneVerticalDirection', value: 'Auto' },
  { name: 'RoomTemperature', value: '20' },
]

// An air-to-air unit of MELCloud Home, heating at 21.
const homeUnit = (
  id: string,
  name: string,
  settings: readonly Readonly<Record<string, string>>[] = HOME_UNIT_SETTINGS,
): Record<string, unknown> => ({
  capabilities: homeCapabilities,
  connectedInterfaceIdentifier: 'FE0000060403388D3DFFFE000000000000',
  connectedInterfaceType: 'fourthGenWifi',
  displayIcon: 'Bedroom',
  frostProtection: null,
  givenDisplayName: name,
  holidayMode: null,
  id,
  isConnected: true,
  isInError: false,
  overheatProtection: null,
  rssi: -50,
  schedule: [],
  scheduleEnabled: false,
  settings,
  systemId: null,
  timeZone: 'Europe/Paris',
  unitSettings: null,
})

// An air-to-water unit of MELCloud Home: never a zone of this connector.
const HOME_WATER_UNIT = {
  capabilities: homeWaterCapabilities,
  displayIcon: 'Office',
  frostProtection: null,
  ftcModel: 'ftC6',
  givenDisplayName: 'Ballon',
  holidayMode: null,
  id: 'unit-2',
  isConnected: true,
  isInError: false,
  macAddress: 'FE0000060403388D3DFFFE000000000001',
  overheatProtection: null,
  rssi: -55,
  schedule: [],
  scheduleEnabled: false,
  settings: [],
  timeZone: 'Europe/Paris',
}

// "Chalet", the second house: its MELCloud Home ids hold underscores.
const HOME_CHALET = {
  airToAirUnits: [homeUnit('unit_2_a', 'Combles')],
  airToWaterUnits: [],
  id: 'building_2',
  name: 'Chalet',
  timezone: 'Europe/Paris',
}

// One Home building with one air-to-air unit and one air-to-water unit,
// and the second house when the scenario lists it. A drifted building
// answers no timezone: the SDK reads the identity and refuses the rest.
const toHomeContext = ({
  hasBlankUnit,
  hasSecondHouse,
  hasSilentUnit,
  homeBuildingName = 'Domicile',
  isHomeBuildingDrifted,
}: WireOptions): Record<string, unknown> => ({
  buildings: [
    {
      airToAirUnits: [
        {
          ...homeUnit(
            'unit-1',
            'Chambre',
            hasBlankUnit === true
              ? HOME_UNIT_SETTINGS.filter(
                  ({ name }) => name !== 'RoomTemperature',
                )
              : HOME_UNIT_SETTINGS,
          ),
          isConnected: hasSilentUnit !== true,
        },
      ],
      airToWaterUnits: [HOME_WATER_UNIT],
      id: 'building-1',
      name: homeBuildingName,
      timezone: isHomeBuildingDrifted === true ? null : 'Europe/Paris',
    },
    ...(hasSecondHouse === true ? [HOME_CHALET] : []),
  ],
  country: 'FR',
  email: 'someone@example.com',
  firstname: 'Some',
  guestBuildings: [],
  id: 'user-1',
  language: 'fr',
  lastname: 'One',
  numberOfBuildingsAllowed: 2,
  numberOfDevicesAllowed: 10,
  numberOfGuestDevicesAllowed: 10,
  numberOfGuestUsersAllowedPerUnit: 5,
  scenes: [],
})

const toJson = (data: unknown, status = HTTP_OK): Response =>
  Response.json(data, { status })

/**
 * Lets time pass.
 * @param durationMs - How long.
 */
export const wait = async (durationMs: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, durationMs)
  })

// What the stand-in reads of a request to MELCloud Classic.
interface ClassicRequest {
  readonly body: unknown
  readonly contextKey: string | null
  readonly path: string
}

// What `fetch` is asked for.
type FetchInput = string | Request | URL

const readBody = (body: unknown): unknown => {
  if (typeof body !== 'string') {
    return null
  }
  try {
    return JSON.parse(body)
  } catch {
    return body
  }
}

// What MELCloud Classic answers to a listing: the context key a test
// staged as ended is refused, any other is served.
const answerClassicListing = (
  contextKey: string | null,
  options: WireOptions,
): Response =>
  options.classicRefusedKey !== undefined &&
  contextKey === options.classicRefusedKey
    ? new Response('Unauthorized', { status: 401 })
    : toJson(toClassicListing(options), options.classicListingStatus)

const answerClassic = (
  { body, contextKey, path }: ClassicRequest,
  options: WireOptions,
): Response => {
  switch (path) {
    case '/Mitsubishi.Wifi.Client/Device/SetAta': {
      return toJson({
        ...(typeof body === 'object' && body),
        LastCommunication: '2026-12-21T07:00:00',
        NextCommunication: '2026-12-21T07:01:00',
        Offline: false,
      })
    }
    case '/Mitsubishi.Wifi.Client/Group/SetAta': {
      return toJson(
        options.classicWrite ?? { AttributeErrors: null, Success: true },
      )
    }
    case '/Mitsubishi.Wifi.Client/Login/ClientLogin3': {
      return toJson(
        options.classicLogin ?? {
          ErrorId: null,
          LoginData: { ContextKey: 'context', Expiry: '2099-12-31T00:00:00' },
        },
      )
    }
    case '/Mitsubishi.Wifi.Client/User/ListDevices': {
      return answerClassicListing(contextKey, options)
    }
    default: {
      return new Response('Not found', { status: 404 })
    }
  }
}

const answerHome = (
  path: string,
  method: string,
  options: WireOptions,
): Response => {
  if (path === '/context') {
    return toJson(toHomeContext(options), options.homeContextStatus)
  }
  if (method === 'PUT' && path.startsWith('/monitor/ataunit/')) {
    return toJson({}, options.homeWriteStatus)
  }
  return new Response('Not found', { status: 404 })
}

const toRedirect = (location: string): Response =>
  new Response(null, {
    headers: { Location: location, 'Set-Cookie': 'hop=1; Path=/; Secure' },
    status: HTTP_FOUND,
  })

const toPage = (html: string, status = HTTP_OK): Response =>
  new Response(html, { headers: { 'Content-Type': 'text/html' }, status })

// What the hosted login page answers the credentials with: the way on to
// the code, or a page it could not serve.
const answerHomeSubmission = ({
  homeSubmissionStatus,
}: WireOptions): Response =>
  homeSubmissionStatus === undefined
    ? toRedirect(`${HOME_AUTH_ORIGIN}/signin-oidc-meu?code=abc&state=xyz`)
    : toPage('', homeSubmissionStatus)

// MELCloud Home's sign-in, hop by hop: the pushed request, the redirect
// to the hosted login page, its form, the credentials, the page that
// hands the code to the app, and the token.
const answerHomeSignIn = (
  { origin, pathname }: URL,
  method: string,
  options: WireOptions,
): Response => {
  if (origin === COGNITO_ORIGIN) {
    return method === 'POST'
      ? answerHomeSubmission(options)
      : toPage(
          '<form action="/login?client_id=test&amp;state=abc" method="POST">' +
            '<input type="hidden" name="_csrf" value="csrf-token"/>' +
            '<input type="hidden" name="cognitoAsfData" value=""/></form>',
        )
  }
  switch (pathname) {
    case '/connect/authorize': {
      return toRedirect(`${COGNITO_ORIGIN}/login?client_id=test`)
    }
    case '/connect/par': {
      return toJson(
        { request_uri: 'urn:ietf:params:oauth:request_uri:test' },
        options.homeSignInStatus,
      )
    }
    case '/connect/token': {
      return toJson({
        access_token: 'access-token',
        expires_in: 3600,
        id_token: 'id-token',
        refresh_token: 'refresh-token',
        scope: 'openid profile email offline_access IdentityServerApi',
        token_type: 'Bearer',
      })
    }
    case '/signin-oidc-meu': {
      return toPage(
        "<script>window.location='melcloudhome://?code=auth-code&amp;state=xyz'</script>",
      )
    }
    default: {
      return new Response('Not found', { status: 404 })
    }
  }
}

const untilFired = async (signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    if (signal.aborted) {
      resolve()
      return
    }
    signal.addEventListener(
      'abort',
      () => {
        resolve()
      },
      { once: true },
    )
  })

/**
 * A service that never answers: the request ends when it is given up, on
 * the reason it is given up for, as `fetch` ends it (a `TimeoutError` for
 * a budget that ran out, which the SDK reads as a passing failure).
 * @param signal - The signal of the request left unanswered.
 * @returns Never an answer: the signal's reason, thrown once it fires.
 */
export const untilAborted = async (signal: AbortSignal): Promise<Response> => {
  await untilFired(signal)
  signal.throwIfAborted()
  // Never reached: a signal that fired has just thrown its reason.
  return Response.error()
}

// The time an answer takes. A request given up meanwhile ends at once, on
// the reason it is given up for, and its answer is never delivered: what
// `fetch` does, and what lets a test show a budget cutting a slow answer.
const untilAnswered = async (
  durationMs: number,
  signal: AbortSignal,
): Promise<void> => {
  await Promise.race([wait(durationMs), untilFired(signal)])
  signal.throwIfAborted()
}

// The request a call of `fetch` makes, its signal being the one the call
// was given, which is what `fetch` listens to. The signal a Request makes
// of its own follows that one through a weak reference: with nothing else
// holding the request, Node collected both while the answer was awaited,
// the request never heard that it was given up, and the call under test
// waited for ever.
const toRequest = (input: FetchInput, init?: RequestInit): Request => {
  const request = new Request(input, init)
  return Object.defineProperty(request, 'signal', {
    value: init?.signal ?? request.signal,
  })
}

/**
 * Replaces `fetch` with the MELCloud stand-in for the test that runs.
 * Requests to any other host are refused, loudly.
 * @param options - What this scenario changes on the answers.
 * @returns The requests the stand-in received, in order, as they come.
 */
export const stageWire = (options: WireOptions = {}): WireRequest[] => {
  const requests: WireRequest[] = []
  vi.stubGlobal('fetch', async (input: FetchInput, init?: RequestInit) => {
    const request = toRequest(input, init)
    const url = new URL(request.url)
    const { origin, pathname } = url
    // As `fetch` does: a request whose signal has fired is not sent.
    request.signal.throwIfAborted()
    const body = readBody(await request.text())
    requests.push({ body, method: request.method, path: pathname })
    if (options.delayMs !== undefined) {
      await untilAnswered(options.delayMs, request.signal)
    }
    if (
      (origin === HOME_ORIGIN && options.isHomeSilent === true) ||
      (origin === CLASSIC_ORIGIN && options.isClassicSilent === true)
    ) {
      return untilAborted(request.signal)
    }
    if (origin === CLASSIC_ORIGIN) {
      return answerClassic(
        {
          body,
          contextKey: request.headers.get('X-MitsContextKey'),
          path: pathname,
        },
        options,
      )
    }
    if (origin === HOME_ORIGIN) {
      return answerHome(pathname, request.method, options)
    }
    if (origin === HOME_AUTH_ORIGIN || origin === COGNITO_ORIGIN) {
      return answerHomeSignIn(url, request.method, options)
    }
    throw new TypeError(`Unexpected request to ${origin}`)
  })
  return requests
}

/**
 * Lets a test answer before the stand-in staged for it: one request held
 * back, refused or counted, the others passed on as they are.
 * @param answer - Sees each request, and passes on those it leaves alone.
 */
export const interceptWire = (
  answer: (
    request: Request,
    pass: () => Promise<Response>,
  ) => Promise<Response>,
): void => {
  const staged = globalThis.fetch
  vi.stubGlobal('fetch', async (input: FetchInput, init?: RequestInit) =>
    answer(toRequest(input, init), async () => staged(input, init)),
  )
}

/**
 * A key-value store in memory, with what it holds and what was written
 * to it in view.
 * @param failing - The operation that fails, and the key it fails for.
 * @param failing.key - The key the store fails for.
 * @param failing.operation - The operation that fails for that key.
 * @param failing.times - How many times it fails: always, when left out.
 * @returns The store, its entries, and the keys written in order.
 */
export const createMemoryStore = (failing?: {
  readonly key: string
  readonly operation: 'get' | 'put'
  readonly times?: number
}): {
  readonly entries: Map<string, string>
  readonly store: KeyValueStore
  readonly writes: string[]
} => {
  const entries = new Map<string, string>()
  const writes: string[] = []
  let failures = 0
  const fail = (operation: 'get' | 'put', key: string): void => {
    if (!(
      failing?.operation === operation &&
      failing.key === key &&
      failures < (failing.times ?? Number.POSITIVE_INFINITY)
    )) {
      return
    }

    failures += 1
    throw new Error(
      `KV ${operation.toUpperCase()} failed: 429 Too Many Requests`,
    )
  }
  return {
    entries,
    store: {
      delete: async (key): Promise<void> => {
        entries.delete(key)
        await Promise.resolve()
      },
      get: async (key): Promise<string | null> => {
        await Promise.resolve()
        fail('get', key)
        return entries.get(key) ?? null
      },
      put: async (key, value): Promise<void> => {
        await Promise.resolve()
        fail('put', key)
        writes.push(key)
        entries.set(key, value)
      },
    },
    writes,
  }
}

/**
 * A store whose writes take time, as those of a store on a network do.
 * @param store - The store to slow down.
 * @param durationMs - How long each write takes.
 * @returns The same store, its writes delayed.
 */
export const withSlowWrites = (
  store: KeyValueStore,
  durationMs: number,
): KeyValueStore => ({
  ...store,
  put: async (key, value): Promise<void> => {
    await wait(durationMs)
    await store.put(key, value)
  },
})

/**
 * A store one read of which takes time, as a store on a network can.
 * @param store - The store to slow down.
 * @param slowRead - Which of its reads is slow, counted from 1.
 * @param durationMs - How long that read takes.
 * @returns The same store, that one read delayed.
 */
export const withSlowRead = (
  store: KeyValueStore,
  slowRead: number,
  durationMs: number,
): KeyValueStore => {
  let reads = 0
  return {
    ...store,
    get: async (key): Promise<string | null> => {
      reads += 1
      if (reads === slowRead) {
        await wait(durationMs)
      }
      return store.get(key)
    },
  }
}

/**
 * A store one read of which never answers: what a call the runtime ended
 * while it opened an account leaves behind.
 * @param store - The store to wrap.
 * @param silentRead - Which of its reads never answers, counted from 1.
 * @returns The same store, that one read left hanging, and whether that
 * read has been asked for yet.
 */
export const withSilentRead = (
  store: KeyValueStore,
  silentRead: number,
): { readonly store: KeyValueStore; readonly isReached: () => boolean } => {
  let reads = 0
  return {
    store: {
      ...store,
      get: async (key): Promise<string | null> => {
        reads += 1
        return reads === silentRead
          ? new Promise<never>(() => {
              // Never settles.
            })
          : store.get(key)
      },
    },
    isReached: () => reads >= silentRead,
  }
}

const HOME_CREDENTIALS = {
  password: 'home-password',
  username: 'someone@example.com',
} as const

/**
 * Stores a MELCloud Home session that needs no sign-in: a token that
 * does not expire while the suites run, under the credentials the suites
 * open MELCloud Home with.
 * @param store - The store the sessions are read from.
 */
export const seedHomeSession = async (store: KeyValueStore): Promise<void> => {
  const session = await SessionStore.load({
    canSignIn: true,
    cipher: await createCipher(TEST_ENCRYPTION_KEY),
    credentials: HOME_CREDENTIALS,
    key: 'melcloud:home',
    store,
  })
  session.set('accessToken', 'access-token')
  session.set('expiry', '2099-12-31T00:00:00.000Z')
  session.set('refreshToken', 'refresh-token')
  await session.flush()
}

/**
 * Stores a MELCloud Home session of the test's choosing: one the service
 * has ended on its side when the test refuses these tokens.
 * @param store - The store the sessions are read from.
 * @param tokens - The session's two tokens.
 * @param tokens.accessToken - What its requests are sent with.
 * @param tokens.refreshToken - What renews it.
 */
export const seedHomeTokens = async (
  store: KeyValueStore,
  tokens: { readonly accessToken: string; readonly refreshToken: string },
): Promise<void> => {
  const session = await SessionStore.load({
    canSignIn: true,
    cipher: await createCipher(TEST_ENCRYPTION_KEY),
    credentials: HOME_CREDENTIALS,
    key: 'melcloud:home',
    store,
  })
  session.set('accessToken', tokens.accessToken)
  session.set('expiry', '2099-12-31T00:00:00.000Z')
  session.set('refreshToken', tokens.refreshToken)
  await session.flush()
}

const CLASSIC_CREDENTIALS = {
  password: 'classic-password',
  username: 'someone@example.com',
} as const

/**
 * Stores a MELCloud Classic session under a context key of the test's
 * choosing, as a sign-in made earlier left it.
 * @param store - The store the sessions are read from.
 * @param contextKey - The context key the session holds.
 */
export const seedClassicSession = async (
  store: KeyValueStore,
  contextKey: string,
): Promise<void> => {
  const session = await SessionStore.load({
    canSignIn: true,
    cipher: await createCipher(TEST_ENCRYPTION_KEY),
    credentials: CLASSIC_CREDENTIALS,
    key: 'melcloud:classic',
    store,
  })
  session.set('contextKey', contextKey)
  session.set('expiry', '2099-12-31T00:00:00')
  await session.flush()
}

/**
 * Stores, for MELCloud Classic, the pause the SDK keeps after a sign-in
 * that failed: no session, and no sign-in before it ends.
 * @param store - The store the sessions are read from.
 * @param durationMs - How long the pause still has to run.
 */
export const seedClassicPause = async (
  store: KeyValueStore,
  durationMs: number,
): Promise<void> => {
  const session = await SessionStore.load({
    canSignIn: true,
    cipher: await createCipher(TEST_ENCRYPTION_KEY),
    credentials: CLASSIC_CREDENTIALS,
    key: 'melcloud:classic',
    store,
  })
  session.set('loginBackoffUntil', String(Date.now() + durationMs))
  await session.flush()
}

/**
 * Reads how long the sign-ins of an account are still paused for, off
 * what the store holds: the SDK's own pause, kept with the session.
 * @param store - The store the sessions are read from.
 * @param account - The account whose pause is read.
 * @returns The minutes the pause still has to run, or `null` without one.
 */
export const readStoredPause = async (
  store: KeyValueStore,
  account: 'classic' | 'home',
): Promise<number | null> => {
  const session = await SessionStore.load({
    canSignIn: false,
    cipher: await createCipher(TEST_ENCRYPTION_KEY),
    credentials: account === 'classic' ? CLASSIC_CREDENTIALS : HOME_CREDENTIALS,
    key: `melcloud:${account}`,
    store,
  })
  const until = session.get('loginBackoffUntil')
  return until === undefined
    ? null
    : Math.round((Number(until) - Date.now()) / 60_000)
}

/**
 * What opening both accounts takes in the suites: each with credentials,
 * a logger that keeps nothing.
 * @param store - The store the sessions are kept in.
 * @param overrides - What a scenario changes: an account left out.
 * @returns The options to open the accounts with.
 */
export const toTestOptions = (
  store: KeyValueStore,
  overrides: Partial<MelcloudOptions> = {},
): MelcloudOptions => ({
  classic: CLASSIC_CREDENTIALS,
  encryptionKey: TEST_ENCRYPTION_KEY,
  home: HOME_CREDENTIALS,
  logger: { error: vi.fn<Logger['error']>(), log: vi.fn<Logger['log']>() },
  openTimeoutMs: 5000,
  store,
  ...overrides,
})
