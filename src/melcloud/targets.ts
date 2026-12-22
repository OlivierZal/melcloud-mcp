import {
  type AtaGroup,
  type ClassicBuildingZone,
  type ClassicDeviceAtaFacade,
  type ClassicFacadeManager,
  type HomeBuildingZone,
  type HomeDeviceAtaFacade,
  type HomeDeviceZone,
  type HomeFacadeManager,
  ClassicDeviceType,
  combineAtaGroups,
  getHomeBuildingId,
  getHomeDeviceId,
  getZoneId,
  HomeDeviceType,
  isClassicAtaFacade,
  isHomeAtaFacade,
  isHomeBuildingValue,
  isHomeDeviceValue,
  isMergedBuildingValue,
  NoChangesError,
  pairSameNameBuildings,
  toMergedValue,
} from '@olivierzal/melcloud-api'

import { AccountNotSignedInError, labelFailure } from './failures.ts'
import { type ZoneEntry, listZones } from './zones.ts'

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

/**
 * What a zone id stands for: the group a write goes to whole, and the
 * units that write reaches, whose listed values are what a read answers.
 */
interface AtaZone {
  readonly group: AtaGroup
  readonly units: readonly AtaUnitFacade[]
}

/**
 * Where an account stands for this request.
 */
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number]

/**
 * An air-to-air unit, on either account.
 */
export type AtaUnitFacade = ClassicDeviceAtaFacade | HomeDeviceAtaFacade

/**
 * What the two accounts give the connector for a request: where each
 * stands, and for a signed-in one the SDK's facade manager over its
 * registry. `null` stands for an account that is not configured or could
 * not sign in.
 */
export interface Managers {
  /**
   * Where each account stands for this request.
   */
  readonly accounts: {
    readonly classic: AccountStatus
    readonly home: AccountStatus
  }
  readonly classic: ClassicFacadeManager | null
  readonly home: HomeFacadeManager | null
}

/**
 * The zone id asked for names no zone of this connector now: a building
 * renamed, a unit removed, an account the connector holds no credentials
 * for, or an id that is none.
 */
export class ZoneNotFoundError extends Error {
  public override readonly name = 'ZoneNotFoundError'

  /**
   * Names the zone id that matched nothing.
   * @param zoneId - The zone id that matched nothing.
   * @param options - What the error carries beyond its message.
   */
  public constructor(zoneId: string, options?: ErrorOptions) {
    super(`No air-to-air zone "${zoneId}": list the zones again`, options)
  }
}

/**
 * The two MELCloud accounts, by the name a person knows each under.
 */
export const ACCOUNT_NAMES = {
  classic: 'MELCloud Classic',
  home: 'MELCloud Home',
} as const

// A merged house's write reaches two accounts, either of which can fail
// alone: each one's failure names its account, so the message says which
// one did not take the change. A no-change passes through untouched, for
// `combineAtaGroups` to count as the success it is.
const withAccountOnFailure = (
  group: AtaGroup,
  account: keyof typeof ACCOUNT_NAMES,
): AtaGroup => ({
  getGroup: async (): ReturnType<AtaGroup['getGroup']> => group.getGroup(),
  getMemberOperationModes: (
    options,
  ): ReturnType<AtaGroup['getMemberOperationModes']> =>
    group.getMemberOperationModes(options),
  updateGroupState: async (state): Promise<void> => {
    try {
      await group.updateGroupState(state)
    } catch (error) {
      throw error instanceof NoChangesError
        ? error
        : labelFailure(error, ACCOUNT_NAMES[account])
    }
  },
})

const getClassicBuildings = ({ classic }: Managers): ClassicBuildingZone[] =>
  classic?.getBuildings({ type: ClassicDeviceType.Ata }) ?? []

const getHomeZones = ({
  home,
}: Managers): (HomeBuildingZone | HomeDeviceZone)[] =>
  home?.getZones({ type: HomeDeviceType.Ata }) ?? []

/**
 * What the zone list calls a unit, which is there a zone of its own.
 * @param unit - An air-to-air unit, on either account.
 * @returns What its line in the list is found by, and the group tools
 * take.
 */
export const getUnitZoneId = (unit: AtaUnitFacade): string =>
  'isConnected' in unit
    ? getZoneId(unit.id, 'homeDevices')
    : getZoneId(unit.id, 'devices')

/**
 * The zone list over the accounts that are signed in.
 * @param managers - Each account's facade manager, or `null`.
 * @returns One entry per zone, in the order a picker shows it.
 */
export const listAtaZones = (managers: Managers): ZoneEntry[] =>
  listZones(getClassicBuildings(managers), getHomeZones(managers))

/**
 * The one zone of a house both accounts list: a write goes to both at
 * once, each account's failure named after it, and a read covers the units
 * of both.
 * @param classic - The house's MELCloud Classic building.
 * @param home - Its MELCloud Home building.
 * @returns The house, or `null` when either half is missing.
 */
export const combineAccountZones = (
  classic: AtaZone | null,
  home: AtaZone | null,
): AtaZone | null =>
  classic === null || home === null
    ? null
    : {
        group: combineAtaGroups([
          withAccountOnFailure(classic.group, 'classic'),
          withAccountOnFailure(home.group, 'home'),
        ]),
        units: [...classic.units, ...home.units],
      }

const toClassicUnit = (
  classic: ClassicFacadeManager,
  id: number,
): ClassicDeviceAtaFacade | null => {
  const facade = classic.getById('devices', id)
  return facade !== null && isClassicAtaFacade(facade) ? facade : null
}

const toHomeUnit = (
  home: HomeFacadeManager,
  id: string,
): HomeDeviceAtaFacade | null => {
  const facade = home.getById(id)
  return facade !== null && isHomeAtaFacade(facade) ? facade : null
}

// A building, a floor or an area: the units are the zone's own, which a
// group write reaches, wherever the listing stands them under it.
const toZone = <TId>(
  zone:
    (AtaGroup & { readonly devices: readonly { readonly id: TId }[] }) | null,
  toUnit: (id: TId) => AtaUnitFacade | null,
): AtaZone | null =>
  zone === null
    ? null
    : {
        group: zone,
        units: zone.devices
          .map(({ id }) => toUnit(id))
          .filter((unit) => unit !== null),
      }

// A unit alone is the group of itself.
const toUnitZone = (unit: AtaUnitFacade | null): AtaZone | null =>
  unit === null ? null : { group: unit, units: [unit] }

// The manager of the account a zone is served by, or `null` for an account
// the connector holds no credentials for: none of its zones is one here,
// and there is nothing to wait for. An account that is configured and not
// signed in has no manager either, and its zone is then not gone but out
// of reach.
const toServing = <TManager>(
  manager: TManager | null,
  { accounts }: Managers,
  { account, zoneId }: { account: keyof typeof ACCOUNT_NAMES; zoneId: string },
): TManager | null => {
  if (manager === null && accounts[account] !== 'not_configured') {
    throw new AccountNotSignedInError(zoneId, [ACCOUNT_NAMES[account]])
  }
  return manager
}

// A merged house is looked up whole among the pairs the accounts list NOW,
// never split: both halves are ids, and a Home id may hold underscores. It
// takes both accounts: with one left out of the connector there is no
// such house, and otherwise the answer names whichever is not signed in.
const resolveMergedBuilding = (
  { accounts, classic, home }: Managers,
  zoneId: string,
): AtaZone | null => {
  if (
    accounts.classic === 'not_configured' ||
    accounts.home === 'not_configured'
  ) {
    return null
  }
  if (classic === null || home === null) {
    throw new AccountNotSignedInError(zoneId, [
      ...(classic === null ? [ACCOUNT_NAMES.classic] : []),
      ...(home === null ? [ACCOUNT_NAMES.home] : []),
    ])
  }
  const pair = pairSameNameBuildings([
    ...classic.getBuildings({ type: ClassicDeviceType.Ata }),
    ...home.getZones({ type: HomeDeviceType.Ata }),
  ]).find((candidate) => toMergedValue(candidate) === zoneId)
  return pair === undefined
    ? null
    : combineAccountZones(
        toZone(classic.getById('buildings', pair.classic.id), (id) =>
          toClassicUnit(classic, id),
        ),
        toZone(home.getBuilding(pair.home.id), (id) => toHomeUnit(home, id)),
      )
}

const resolveHomeBuilding = (
  managers: Managers,
  zoneId: string,
): AtaZone | null => {
  const home = toServing(managers.home, managers, { account: 'home', zoneId })
  return home === null
    ? null
    : toZone(home.getBuilding(getHomeBuildingId(zoneId)), (id) =>
        toHomeUnit(home, id),
      )
}

const resolveHomeDevice = (
  managers: Managers,
  zoneId: string,
): AtaZone | null => {
  const home = toServing(managers.home, managers, { account: 'home', zoneId })
  return home === null
    ? null
    : toUnitZone(toHomeUnit(home, getHomeDeviceId(zoneId)))
}

// The SDK's lookup takes the kind of a Classic zone as a literal, hence
// one entry per kind; a unit is a zone only when it is air-to-air.
const CLASSIC_RESOLVERS: ReadonlyMap<
  string,
  (classic: ClassicFacadeManager, id: number) => AtaZone | null
> = new Map([
  [
    'areas',
    (classic, id): AtaZone | null =>
      toZone(classic.getById('areas', id), (unitId) =>
        toClassicUnit(classic, unitId),
      ),
  ],
  [
    'buildings',
    (classic, id): AtaZone | null =>
      toZone(classic.getById('buildings', id), (unitId) =>
        toClassicUnit(classic, unitId),
      ),
  ],
  [
    'devices',
    (classic, id): AtaZone | null => toUnitZone(toClassicUnit(classic, id)),
  ],
  [
    'floors',
    (classic, id): AtaZone | null =>
      toZone(classic.getById('floors', id), (unitId) =>
        toClassicUnit(classic, unitId),
      ),
  ],
])

// A Classic zone id is its kind, an underscore, its number, spelled as the
// zone list spells it. Anything else is no zone id, wherever the account
// stands: the id is read before the account is asked for.
const resolveClassicZone = (
  managers: Managers,
  zoneId: string,
): AtaZone | null => {
  const separator = zoneId.indexOf('_')
  const resolve = CLASSIC_RESOLVERS.get(zoneId.slice(0, Math.max(separator, 0)))
  const spelling = zoneId.slice(separator + 1)
  const id = Number(spelling)
  if (
    resolve === undefined ||
    !Number.isSafeInteger(id) ||
    id < 0 ||
    String(id) !== spelling
  ) {
    return null
  }
  const classic = toServing(managers.classic, managers, {
    account: 'classic',
    zoneId,
  })
  return classic === null ? null : resolve(classic, id)
}

// A Home id may hold underscores, and a merged house joins two ids: each
// is told by its prefix, never by splitting.
const PREFIXED_RESOLVERS: readonly (readonly [
  (zoneId: string) => boolean,
  (managers: Managers, zoneId: string) => AtaZone | null,
])[] = [
  [isMergedBuildingValue, resolveMergedBuilding],
  [isHomeBuildingValue, resolveHomeBuilding],
  [isHomeDeviceValue, resolveHomeDevice],
]

const resolveZone = (managers: Managers, zoneId: string): AtaZone | null => {
  const [, resolve = resolveClassicZone] =
    PREFIXED_RESOLVERS.find(([isAddressed]) => isAddressed(zoneId)) ?? []
  return resolve(managers, zoneId)
}

/**
 * What a zone id stands for: a group of air-to-air units, and each of
 * them. Only an id the zone list gives is one: another spelling of a
 * number, or a zone MELCloud knows that holds no air-to-air unit, names
 * nothing here. The units come in the order of that list, the one a
 * picker shows, whichever account each is on: the SDK holds them in its
 * registry's order, one account after the other. A unit the list has no
 * line for, its area being one MELCloud does not list, comes after the
 * others.
 * @param managers - Each account's facade manager, or `null`.
 * @param zoneId - A zone id as the zone list gives it.
 * @returns The group to write, and the units to read, in the order of the
 * zone list.
 * @throws An {@link AccountNotSignedInError} when an account the id is
 * served by is configured and not signed in: the zone may well exist.
 * @throws A {@link ZoneNotFoundError} when the id names no zone the
 * accounts list now, is no zone id, or is one of an account the connector
 * holds no credentials for.
 */
export const resolveAtaZone = (managers: Managers, zoneId: string): AtaZone => {
  const zone = resolveZone(managers, zoneId)
  const lines = new Map(
    listAtaZones(managers).map(({ id }, line) => [id, line]),
  )
  if (zone === null || !lines.has(zoneId)) {
    throw new ZoneNotFoundError(zoneId)
  }
  const toLine = (unit: AtaUnitFacade): number =>
    lines.get(getUnitZoneId(unit)) ?? lines.size
  return {
    ...zone,
    units: zone.units.toSorted((unit, other) => toLine(unit) - toLine(other)),
  }
}
