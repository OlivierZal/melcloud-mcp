import {
  type AtaGroup,
  type ClassicBuildingZone,
  type ClassicFacadeManager,
  type HomeBuildingZone,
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
 * What a signed-in account gives the connector: the SDK's facade manager
 * over that account's registry. `null` stands for an account that is not
 * configured or could not sign in.
 */
export interface Managers {
  readonly classic: ClassicFacadeManager | null
  readonly home: HomeFacadeManager | null
}

/**
 * The zone id asked for names no zone the accounts list now: a building
 * renamed, a unit removed, an account signed out.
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

// The manager of the account a zone is served by. An account that is not
// signed in has none, and its zone is then not gone but out of reach.
const toSignedIn = <TManager>(
  manager: TManager | null,
  zoneId: string,
  account: keyof typeof ACCOUNT_NAMES,
): TManager => {
  if (manager === null) {
    throw new AccountNotSignedInError(zoneId, [ACCOUNT_NAMES[account]])
  }
  return manager
}

// A merged house is looked up whole among the pairs the accounts list NOW,
// never split: both halves are ids, and a Home id may hold underscores. It
// takes both accounts: the answer names whichever is not signed in.
const resolveMergedBuilding = (
  { classic, home }: Managers,
  zoneId: string,
): AtaGroup | null => {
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
  { home }: Managers,
  zoneId: string,
): AtaGroup | null =>
  toSignedIn(home, zoneId, 'home').getBuilding(getHomeBuildingId(zoneId))

const resolveHomeDevice = (
  { home }: Managers,
  zoneId: string,
): AtaGroup | null => {
  const facade = toSignedIn(home, zoneId, 'home').getById(
    getHomeDeviceId(zoneId),
  )
  return facade !== null && isHomeAtaFacade(facade) ? facade : null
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
  [
    'devices',
    (classic, id): AtaGroup | null => {
      const facade = classic.getById('devices', id)
      return facade !== null && isClassicAtaFacade(facade) ? facade : null
    },
  ],
  ['floors', (classic, id): AtaGroup | null => classic.getById('floors', id)],
])

// A Classic zone id is its kind, an underscore, its number.
const resolveClassicZone = (
  { classic }: Managers,
  zoneId: string,
): AtaGroup | null => {
  const manager = toSignedIn(classic, zoneId, 'classic')
  const separator = zoneId.indexOf('_')
  const resolve = CLASSIC_RESOLVERS.get(zoneId.slice(0, Math.max(separator, 0)))
  return resolve === undefined
    ? null
    : resolve(manager, Number(zoneId.slice(separator + 1)))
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

/**
 * The group of air-to-air units a zone id stands for. Only an id the zone
 * list gives is one: another spelling of a number, or a zone MELCloud
 * knows that holds no air-to-air unit, names nothing here.
 * @param managers - Each account's facade manager, or `null`.
 * @param zoneId - A zone id as the zone list gives it.
 * @returns The group to read or to write.
 * @throws An {@link AccountNotSignedInError} when an account the id is
 * served by is not signed in: the zone may well exist.
 * @throws A {@link ZoneNotFoundError} when the id names no zone the
 * accounts list now.
 */
export const resolveAtaGroup = (
  managers: Managers,
  zoneId: string,
): AtaGroup => {
  const group = resolveGroup(managers, zoneId)
  if (
    group === null ||
    listAtaZones(managers).every(({ id }) => id !== zoneId)
  ) {
    throw new ZoneNotFoundError(zoneId)
  }
  return group
}
