import type {
  ClassicBuildingZone,
  HomeBuildingZone,
  HomeDeviceZone,
} from '@olivierzal/melcloud-api'
import { describe, expect, it } from 'vitest'

import { listZones } from '../../src/melcloud/zones.ts'

const classicBuilding = (
  id: number,
  name: string,
  zones: Partial<ClassicBuildingZone> = {},
): ClassicBuildingZone => ({
  areas: [],
  devices: [],
  floors: [],
  id,
  level: 0,
  model: 'buildings',
  name,
  ...zones,
})

const homeBuilding = (id: string, name: string): HomeBuildingZone => ({
  buildingName: name,
  hasAta: true,
  hasAtw: false,
  id,
  level: 0,
  model: 'homeBuildings',
  name,
})

const homeDevice = (
  id: string,
  name: string,
  buildingName: string,
): HomeDeviceZone => ({
  buildingName,
  deviceType: 'ata',
  id,
  level: 1,
  model: 'homeDevices',
  name,
})

describe('the zone list', () => {
  it('should list each building before what it holds, units then areas then floors', () => {
    expect(
      listZones(
        [
          classicBuilding(1, 'Maison', {
            areas: [
              {
                devices: [
                  {
                    deviceType: 'ata',
                    id: 13,
                    level: 2,
                    model: 'devices',
                    name: 'Coin',
                  },
                ],
                id: 31,
                level: 1,
                model: 'areas',
                name: 'Aile',
              },
            ],
            devices: [
              {
                deviceType: 'ata',
                id: 11,
                level: 1,
                model: 'devices',
                name: 'Salon',
              },
            ],
            floors: [
              {
                areas: [],
                devices: [],
                id: 21,
                level: 1,
                model: 'floors',
                name: 'Étage',
              },
            ],
          }),
        ],
        [],
      ),
    ).toStrictEqual([
      { id: 'buildings_1', level: 0, name: 'Maison' },
      { id: 'devices_11', level: 1, name: 'Salon' },
      { id: 'areas_31', level: 1, name: 'Aile' },
      { id: 'devices_13', level: 2, name: 'Coin' },
      { id: 'floors_21', level: 1, name: 'Étage' },
    ])
  })

  // The rule itself is the MELCloud client's, and tested there: these
  // cases hold what the connector answers under it.
  it('should list a house both accounts name alike once, over the units of both', () => {
    expect(
      listZones(
        [
          classicBuilding(1, 'Domicile ', {
            devices: [
              {
                deviceType: 'ata',
                id: 11,
                level: 1,
                model: 'devices',
                name: 'Salon',
              },
            ],
          }),
          classicBuilding(2, 'Chalet'),
        ],
        [
          homeBuilding('b_2', 'Domicile'),
          homeDevice('u_1', 'Bureau', 'Domicile'),
          homeBuilding('b_3', 'Villa'),
        ],
      ),
    ).toStrictEqual([
      { id: 'buildings_2', level: 0, name: 'Chalet' },
      { id: 'mergedBuildings_1_b_2', level: 0, name: 'Domicile' },
      { id: 'homeDevices_u_1', level: 1, name: 'Bureau' },
      { id: 'devices_11', level: 1, name: 'Salon' },
      { id: 'homeBuildings_b_3', level: 0, name: 'Villa' },
    ])
  })

  it('should tell the namesakes apart when an account holds a name twice', () => {
    expect(
      listZones(
        [classicBuilding(1, 'Maison'), classicBuilding(3, 'Maison')],
        [homeBuilding('b_2', 'Maison'), homeDevice('unit', 'Maison', 'Maison')],
      ),
    ).toStrictEqual([
      { id: 'buildings_1', level: 0, name: 'Maison [Classic]' },
      { id: 'buildings_3', level: 0, name: 'Maison [Classic]' },
      { id: 'homeBuildings_b_2', level: 0, name: 'Maison [Home]' },
      { id: 'homeDevices_unit', level: 1, name: 'Maison' },
    ])
  })

  it('should sort by building, each Home building keeping its units behind it', () => {
    expect(
      listZones(
        [classicBuilding(1, 'Bastide')],
        [
          homeBuilding('b_1', 'Villa'),
          homeDevice('u_1', 'Salon', 'Villa'),
          homeBuilding('b_2', 'Atelier'),
          homeDevice('u_2', 'Bureau', 'Atelier'),
        ],
      ).map(({ id }) => id),
    ).toStrictEqual([
      'homeBuildings_b_2',
      'homeDevices_u_2',
      'buildings_1',
      'homeBuildings_b_1',
      'homeDevices_u_1',
    ])
  })
})
