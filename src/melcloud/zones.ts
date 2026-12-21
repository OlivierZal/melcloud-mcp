import {
  type ClassicBuildingZone,
  type HomeBuildingZone,
  type HomeDeviceZone,
  type ListedZone,
  getSubzones,
  getZoneId,
  mergeSameNameBuildings,
  sortByBuilding,
  tagSameNameBuildings,
} from '@olivierzal/melcloud-api'

// The zone list is the one the Homey app's pickers show, under the rule
// the MELCloud client states for every host: one list over both
// accounts, a house both list under one name shown once, sorted by
// building, a name that could not merge tagged with its account. What
// is the connector's own is the flat form its tools answer.

/**
 * One line of the zone list: what to call a zone, how deep it sits under
 * its building, and the id the group tools take.
 */
export interface ZoneEntry {
  readonly id: string
  readonly level: number
  readonly name: string
}

// A zone and everything under it, depth first: each zone right before its
// own units, areas and floors.
const toEntries = (zone: ListedZone): ZoneEntry[] => [
  { id: getZoneId(zone.id, zone.model), level: zone.level, name: zone.name },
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
