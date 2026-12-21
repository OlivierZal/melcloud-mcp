import type {
  ClassicBuildingZone,
  HomeBuildingZone,
  HomeDeviceZone,
} from '@olivierzal/melcloud-api'
import { describe, expect, it } from 'vitest'

import {
  listZones,
  pairSameNameBuildings,
  toBuildingKey,
  toMergedZoneId,
} from '../../src/melcloud/zones.ts'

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
  it('should compare building names trimmed and composed alike, case kept', () => {
    expect(toBuildingKey(' Résidence ')).toBe('Résidence')
    expect(toBuildingKey('domicile')).not.toBe(toBuildingKey('Domicile'))
  })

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

  it('should pair a name held by exactly one building of each account', () => {
    const pairs = pairSameNameBuildings([
      classicBuilding(1, 'Domicile '),
      classicBuilding(2, 'Chalet'),
      homeBuilding('b_2', 'Domicile'),
      homeBuilding('b_3', 'Villa'),
    ])

    expect(pairs.map((pair) => toMergedZoneId(pair))).toStrictEqual([
      'mergedBuildings_1_b_2',
    ])
  })

  it('should pair nothing for a name an account holds twice, and tell the namesakes apart', () => {
    const zones = [
      classicBuilding(1, 'Maison'),
      classicBuilding(3, 'Maison'),
      homeBuilding('b_2', 'Maison'),
      homeDevice('unit', 'Maison', 'Maison'),
    ]

    expect(pairSameNameBuildings(zones)).toStrictEqual([])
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
