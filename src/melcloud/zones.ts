import type {
  ClassicAreaZone,
  ClassicBuildingZone,
  ClassicDeviceZone,
  ClassicFloorZone,
  ClassicZone,
  HomeBuildingZone,
  HomeDeviceZone,
} from '@olivierzal/melcloud-api'

// The zone list of the connector is the one the Homey app's air-to-air
// widget shows, rule for rule (com.melcloud, `public/zones.mts`): one list
// over both MELCloud accounts, sorted by building, a house both accounts
// list under one name shown once.

// Everything the zone list can hold, at any level.
type ListedZone =
  ClassicZone | HomeBuildingZone | HomeDeviceZone | MergedBuildingZone

// A house both accounts list under one name, as one zone over every unit
// and zone of its two buildings.
interface MergedBuildingZone {
  readonly areas: readonly ClassicAreaZone[]
  readonly buildingName: string
  readonly devices: readonly (ClassicDeviceZone | HomeDeviceZone)[]
  readonly floors: readonly ClassicFloorZone[]
  readonly id: string
  readonly level: 0
  readonly model: 'mergedBuildings'
  readonly name: string
}

interface NamedZone {
  readonly model: string
  readonly name: string
}

// The two buildings of a house both accounts list under one name.
interface SameNamePair {
  readonly classic: ClassicBuildingZone
  readonly home: HomeBuildingZone
}

// What the zone list holds at its top level: a Classic building with its
// subzones nested, a Home building or one of its devices, or a merged
// house.
type TopLevelZone =
  ClassicBuildingZone | HomeBuildingZone | HomeDeviceZone | MergedBuildingZone

/**
 * One line of the zone list: what to call a zone, how deep it sits under
 * its building, and the id the group tools take.
 */
export interface ZoneEntry {
  readonly id: string
  readonly level: number
  readonly name: string
}

/**
 * The key two buildings share when they are the same house: the name
 * trimmed and composed alike (NFC). Letter case still tells two apart.
 * @param name - A building's name.
 * @returns The key that name is compared under.
 */
export const toBuildingKey = (name: string): string =>
  name.trim().normalize('NFC')

const getBuildingKey = (zone: TopLevelZone): string =>
  toBuildingKey(zone.model === 'buildings' ? zone.name : zone.buildingName)

// The sort is stable, so each Home building keeps its own devices right
// behind it, in the order the SDK lists them.
const sortByBuilding = (zones: readonly TopLevelZone[]): TopLevelZone[] =>
  zones.toSorted((zone, other) =>
    getBuildingKey(zone).localeCompare(getBuildingKey(other)),
  )

// The account tags, spelled the same in every language.
const ACCOUNT_TAGS: ReadonlyMap<string, string> = new Map([
  ['buildings', '[Classic]'],
  ['homeBuildings', '[Home]'],
])

const getBuildingKeys = (
  zones: readonly NamedZone[],
  model: string,
): Set<string> =>
  new Set(
    zones
      .filter((zone) => zone.model === model)
      .map(({ name }) => toBuildingKey(name)),
  )

// A building whose name the other account's buildings hold too, and that
// no merged house stands for, takes its own account's tag, so the two stop
// reading alike. Applied after the sort, which keys on the untagged names.
const tagSameNameBuildings = <T extends NamedZone>(
  zones: readonly T[],
): T[] => {
  const classicKeys = getBuildingKeys(zones, 'buildings')
  const homeKeys = getBuildingKeys(zones, 'homeBuildings')
  return zones.map((zone) => {
    const tag = ACCOUNT_TAGS.get(zone.model)
    const key = toBuildingKey(zone.name)
    return tag !== undefined && classicKeys.has(key) && homeKeys.has(key)
      ? { ...zone, name: `${zone.name.trim()} ${tag}` }
      : zone
  })
}

// Each name's one building on a side, `null` for a name that side holds
// twice or more.
const toUniqueByKey = <T extends NamedZone>(
  zones: readonly T[],
): Map<string, T | null> => {
  const unique = new Map<string, T | null>()
  for (const zone of zones) {
    const key = toBuildingKey(zone.name)
    unique.set(key, unique.has(key) ? null : zone)
  }
  return unique
}

/**
 * The houses both accounts list under one name: a name held by exactly one
 * building on each side. A name either account holds twice pairs nothing,
 * since a merged house joins one building per account.
 * @param zones - Both accounts' top-level zones.
 * @returns One pair per such house, in the Classic buildings' order.
 */
export const pairSameNameBuildings = (
  zones: readonly TopLevelZone[],
): SameNamePair[] => {
  const classics = toUniqueByKey(
    zones.filter((zone) => zone.model === 'buildings'),
  )
  const homes = toUniqueByKey(
    zones.filter((zone) => zone.model === 'homeBuildings'),
  )
  const pairs: SameNamePair[] = []
  for (const [key, classic] of classics) {
    const home = homes.get(key) ?? null
    if (classic !== null && home !== null) {
      pairs.push({ classic, home })
    }
  }
  return pairs
}

// The id of a zone as the group tools take it: its model, an underscore,
// its own id in its account.
const toZoneId = (id: number | string, model: string): string =>
  `${model}_${String(id)}`

/**
 * The zone id of a pair's merged house, which joins its two buildings'
 * ids.
 * @param pair - The two buildings of the house.
 * @returns What names the house to the group tools.
 */
export const toMergedZoneId = (pair: SameNamePair): string =>
  toZoneId(`${String(pair.classic.id)}_${pair.home.id}`, 'mergedBuildings')

const byName = (zone: NamedZone, other: NamedZone): number =>
  zone.name.localeCompare(other.name)

// The house over everything its two buildings hold: the units of both
// accounts in one list, in name order, then the Classic areas and floors.
// It sorts and reads under the Classic building's name, trimmed.
const toMergedBuilding = (
  pair: SameNamePair,
  homeDevices: readonly HomeDeviceZone[],
): MergedBuildingZone => ({
  areas: pair.classic.areas,
  buildingName: pair.classic.name.trim(),
  devices: [...pair.classic.devices, ...homeDevices].toSorted(byName),
  floors: pair.classic.floors,
  id: `${String(pair.classic.id)}_${pair.home.id}`,
  level: 0,
  model: 'mergedBuildings',
  name: pair.classic.name.trim(),
})

const isHomeDevice = (zone: TopLevelZone): zone is HomeDeviceZone =>
  zone.model === 'homeDevices'

// Each house both accounts list under one name becomes ONE entry: its two
// buildings, and the Home one's devices, give way to the merged house,
// which holds them all.
const mergeSameNameBuildings = (
  zones: readonly TopLevelZone[],
): TopLevelZone[] => {
  const houses = new Map(
    pairSameNameBuildings(zones).map((pair) => [
      toBuildingKey(pair.classic.name),
      pair,
    ]),
  )
  const homeDevices = zones.filter((zone) => isHomeDevice(zone))
  return [
    ...zones.filter((zone) => !houses.has(getBuildingKey(zone))),
    ...[...houses].map(([key, pair]) =>
      toMergedBuilding(
        pair,
        homeDevices.filter((device) => getBuildingKey(device) === key),
      ),
    ),
  ]
}

// Only Classic zones and merged houses nest: the Home entries carry none
// of the subzone keys, so the walk bottoms out on them.
const getSubzones = (zone: ListedZone): (ClassicZone | HomeDeviceZone)[] => [
  ...('devices' in zone ? zone.devices : []),
  ...('areas' in zone ? zone.areas : []),
  ...('floors' in zone ? zone.floors : []),
]

// A zone and everything under it, depth first: each zone right before its
// own units, areas and floors.
const toEntries = (zone: ListedZone): ZoneEntry[] => [
  { id: toZoneId(zone.id, zone.model), level: zone.level, name: zone.name },
  ...getSubzones(zone).flatMap((subzone) => toEntries(subzone)),
]

/**
 * The zone list over both accounts, in the order a picker shows it:
 * buildings by name, each followed by what it holds.
 * @param classicBuildings - The Classic buildings that hold an air-to-air
 * unit, their subzones nested.
 * @param homeZones - The Home buildings that hold an air-to-air unit, each
 * followed by its units.
 * @returns One entry per zone a group can be read or written on.
 */
export const listZones = (
  classicBuildings: readonly ClassicBuildingZone[],
  homeZones: readonly (HomeBuildingZone | HomeDeviceZone)[],
): ZoneEntry[] =>
  tagSameNameBuildings(
    sortByBuilding(mergeSameNameBuildings([...classicBuildings, ...homeZones])),
  ).flatMap((zone) => toEntries(zone))
