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

// An air-to-air unit, on either account.
type AtaUnitFacade = ClassicDeviceAtaFacade | HomeDeviceAtaFacade

/**
 * What a zone id stands for: the group a write goes to whole, and the
 * units it is made of, whose listed values are what a read answers.
 */
interface AtaZone {
  readonly group: AtaGroup
  readonly units: readonly ZoneUnit[]
}

/**
 * Where an account stands for this request.
 */
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number]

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
 * One air-to-air unit of a zone, called what the zone list calls it.
 */
export interface ZoneUnit {
  readonly facade: AtaUnitFacade
  readonly id: string
  readonly name: string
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
 * The zone list over the accounts that are signed in.
 * @param managers - Each account's facade manager, or `null`.
 * @returns One entry per zone, in the order a picker shows it.
 */
export const listAtaZones = (managers: Managers): ZoneEntry[] =>
  listZones(getClassicBuildings(managers), getHomeZones(managers))

/**
 * The one group of a house both accounts list: a read folds both, a write
 * goes to both at once, each account's failure named after it.
 * @param classic - The group of the house's MELCloud Classic building.
 * @param home - The group of its MELCloud Home building.
 * @returns The house's group, or `null` when either half is missing.
 */
export const combineAccountGroups = (
  classic: AtaGroup | null,
  home: AtaGroup | null,
): AtaGroup | null =>
  classic === null || home === null
    ? null
    : combineAtaGroups([
        withAccountOnFailure(classic, 'classic'),
        withAccountOnFailure(home, 'home'),
      ])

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
): AtaGroup | null => {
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
    : combineAccountGroups(
        classic.getById('buildings', pair.classic.id),
        home.getBuilding(pair.home.id),
      )
}

const resolveHomeBuilding = (
  managers: Managers,
  zoneId: string,
): AtaGroup | null =>
  toServing(managers.home, managers, { account: 'home', zoneId })?.getBuilding(
    getHomeBuildingId(zoneId),
  ) ?? null

const resolveHomeDevice = (
  managers: Managers,
  zoneId: string,
): HomeDeviceAtaFacade | null => {
  const facade =
    toServing(managers.home, managers, { account: 'home', zoneId })?.getById(
      getHomeDeviceId(zoneId),
    ) ?? null
  return facade !== null && isHomeAtaFacade(facade) ? facade : null
}

const resolveClassicUnit = (
  classic: ClassicFacadeManager,
  id: number,
): ClassicDeviceAtaFacade | null => {
  const facade = classic.getById('devices', id)
  return facade !== null && isClassicAtaFacade(facade) ? facade : null
}

// The SDK's lookup takes the kind of a Classic zone as a literal, hence
// one entry per kind; a unit is a group only when it is air-to-air.
const CLASSIC_RESOLVERS: ReadonlyMap<
  string,
  (classic: ClassicFacadeManager, id: number) => AtaGroup | null
> = new Map([
  ['areas', (classic, id): AtaGroup | null => classic.getById('areas', id)],
  [
    'buildings',
    (classic, id): AtaGroup | null => classic.getById('buildings', id),
  ],
  ['devices', resolveClassicUnit],
  ['floors', (classic, id): AtaGroup | null => classic.getById('floors', id)],
])

// A Classic zone id is its kind, an underscore, its number, spelled as the
// zone list spells it. Anything else is no zone id, wherever the account
// stands: the id is read before the account is asked for.
const resolveClassicZone = (
  managers: Managers,
  zoneId: string,
): AtaGroup | null => {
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
  (managers: Managers, zoneId: string) => AtaGroup | null,
])[] = [
  [isMergedBuildingValue, resolveMergedBuilding],
  [isHomeBuildingValue, resolveHomeBuilding],
  [isHomeDeviceValue, resolveHomeDevice],
]

const resolveGroup = (managers: Managers, zoneId: string): AtaGroup | null => {
  const [, resolve = resolveClassicZone] =
    PREFIXED_RESOLVERS.find(([isAddressed]) => isAddressed(zoneId)) ?? []
  return resolve(managers, zoneId)
}

const CLASSIC_UNIT_PREFIX = 'devices_'

const findClassicUnit = (
  { classic }: Managers,
  id: string,
): ClassicDeviceAtaFacade | null =>
  classic === null || !id.startsWith(CLASSIC_UNIT_PREFIX)
    ? null
    : resolveClassicUnit(classic, Number(id.slice(CLASSIC_UNIT_PREFIX.length)))

// The unit a line of the zone list stands for, or `null` for a line that
// holds several.
const resolveUnit = (
  managers: Managers,
  { id, name }: ZoneEntry,
): ZoneUnit | null => {
  const facade = isHomeDeviceValue(id)
    ? resolveHomeDevice(managers, id)
    : findClassicUnit(managers, id)
  return facade === null ? null : { facade, id, name }
}

// The units of the zone the lines open on. The list is depth first: what a
// zone holds stands right under it, deeper than it.
const listUnits = (
  managers: Managers,
  [zone, ...below]: readonly [ZoneEntry, ...ZoneEntry[]],
): ZoneUnit[] => {
  const next = below.find(({ level }) => level <= zone.level)
  return [
    zone,
    ...(next === undefined ? below : below.slice(0, below.indexOf(next))),
  ]
    .map((entry) => resolveUnit(managers, entry))
    .filter((unit) => unit !== null)
}

/**
 * What a zone id stands for: a group of air-to-air units, and each of
 * them. Only an id the zone list gives is one: another spelling of a
 * number, or a zone MELCloud knows that holds no air-to-air unit, names
 * nothing here.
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
  const group = resolveGroup(managers, zoneId)
  const zones = listAtaZones(managers)
  const [zone, ...below] = zones.slice(
    zones.findIndex(({ id }) => id === zoneId),
  )
  if (group === null || zone?.id !== zoneId) {
    throw new ZoneNotFoundError(zoneId)
  }
  return { group, units: listUnits(managers, [zone, ...below]) }
}
