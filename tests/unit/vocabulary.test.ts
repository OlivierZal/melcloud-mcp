import {
  ClassicFanSpeed,
  ClassicHorizontal,
  ClassicOperationMode,
  ClassicVertical,
} from '@olivierzal/melcloud-api'
import { describe, expect, it } from 'vitest'

import {
  FAN_SPEEDS,
  HORIZONTAL_VANES,
  OPERATION_MODES,
  toAtaGroupValues,
  toClassicGroupState,
  toOperationModeNames,
  VERTICAL_VANES,
} from '../../src/melcloud/vocabulary.ts'

describe('the vocabulary of the connector', () => {
  it.each([
    { names: OPERATION_MODES, numbers: ClassicOperationMode, setting: 'modes' },
    {
      names: [...FAN_SPEEDS, 'silent'],
      numbers: ClassicFanSpeed,
      setting: 'fans',
    },
    {
      names: VERTICAL_VANES,
      numbers: ClassicVertical,
      setting: 'vertical vanes',
    },
    {
      names: HORIZONTAL_VANES,
      numbers: ClassicHorizontal,
      setting: 'wide vanes',
    },
  ])(
    'should name every one of the SDK $setting a group takes',
    ({ names, numbers }) => {
      expect(new Set(names)).toStrictEqual(new Set(Object.keys(numbers)))
    },
  )

  it('should read a state by name', () => {
    expect(
      toAtaGroupValues({
        FanSpeed: ClassicFanSpeed.very_fast,
        OperationMode: ClassicOperationMode.dry,
        Power: true,
        SetTemperature: 21.5,
        VaneHorizontalDirection: ClassicHorizontal.wide,
        VaneVerticalDirection: ClassicVertical.swing,
      }),
    ).toStrictEqual({
      fanSpeed: 'very_fast',
      operationMode: 'dry',
      power: true,
      setTemperature: 21.5,
      vaneHorizontal: 'wide',
      vaneVertical: 'swing',
    })
  })

  it('should read a field the units differ on, or that is missing, as null', () => {
    expect(toAtaGroupValues({ OperationMode: null })).toStrictEqual({
      fanSpeed: null,
      operationMode: null,
      power: null,
      setTemperature: null,
      vaneHorizontal: null,
      vaneVertical: null,
    })
  })

  it('should make up no name for a number it does not know', () => {
    expect(toOperationModeNames([1, 0, 99, 8])).toStrictEqual(['heat', 'auto'])
  })

  it('should hand the SDK a change field by field, nothing else', () => {
    expect(
      toClassicGroupState({
        fanSpeed: 'slow',
        operationMode: 'heat',
        power: false,
        setTemperature: 19.5,
        vaneHorizontal: 'center',
        vaneVertical: 'mid_low',
      }),
    ).toStrictEqual({
      FanSpeed: 2,
      OperationMode: 1,
      Power: false,
      SetTemperature: 19.5,
      VaneHorizontalDirection: 3,
      VaneVerticalDirection: 4,
    })
    expect(toClassicGroupState({ power: true })).toStrictEqual({ Power: true })
    expect(toClassicGroupState({})).toStrictEqual({})
  })
})
