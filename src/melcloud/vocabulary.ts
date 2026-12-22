import {
  type ClassicGroupState,
  ClassicFanSpeed,
  ClassicHorizontal,
  ClassicOperationMode,
  ClassicVertical,
} from '@olivierzal/melcloud-api'

// The connector speaks NAMES where MELCloud's group state speaks numbers:
// a name is what a person, a widget's code and a model can all read, and
// the SDK's own constants are keyed by these very names. Each list is in
// the order a picker shows, and the suite holds its names to the SDK's.

/**
 * The operation modes a group can be put in, by name.
 */
export const OPERATION_MODES = ['auto', 'cool', 'dry', 'fan', 'heat'] as const

/**
 * The fan speeds a group can be put on, by name. MELCloud's `silent` is
 * left out: a group never reads it and no unit takes it from a group write.
 */
export const FAN_SPEEDS = [
  'auto',
  'very_fast',
  'fast',
  'moderate',
  'slow',
  'very_slow',
] as const

/**
 * The positions of the vertical vane, by name.
 */
export const VERTICAL_VANES = [
  'auto',
  'upwards',
  'mid_high',
  'middle',
  'mid_low',
  'downwards',
  'swing',
] as const

/**
 * The positions of the horizontal vane, by name.
 */
export const HORIZONTAL_VANES = [
  'auto',
  'leftwards',
  'center_left',
  'center',
  'center_right',
  'rightwards',
  'wide',
  'swing',
] as const

// What each setting is called on the connector: one name of its list.
type FanSpeedName = (typeof FAN_SPEEDS)[number]

type HorizontalVaneName = (typeof HORIZONTAL_VANES)[number]

type VerticalVaneName = (typeof VERTICAL_VANES)[number]

// What a field of the wire holds: a number, or none.
type WireNumber = number | null | undefined

/**
 * A change to apply to a group: only the fields to change. A field left
 * out, or `undefined`, is left as the units hold it.
 */
export interface AtaGroupUpdate {
  readonly fanSpeed?: FanSpeedName | undefined
  readonly operationMode?: OperationModeName | undefined
  readonly power?: boolean | undefined
  readonly setTemperature?: number | undefined
  readonly vaneHorizontal?: HorizontalVaneName | undefined
  readonly vaneVertical?: VerticalVaneName | undefined
}

/**
 * What a group of air-to-air units holds, as the connector reads it. A
 * `null` field is one the units disagree on.
 */
export interface AtaGroupValues {
  readonly fanSpeed: FanSpeedName | null
  readonly operationMode: OperationModeName | null
  readonly power: boolean | null
  readonly setTemperature: number | null
  readonly vaneHorizontal: HorizontalVaneName | null
  readonly vaneVertical: VerticalVaneName | null
}

/**
 * What an operation mode is called on the connector: one name of
 * {@link OPERATION_MODES}.
 */
export type OperationModeName = (typeof OPERATION_MODES)[number]

// The name of each wire number, from the list of names that field takes.
const toNames = <TName extends string>(
  names: readonly TName[],
  numbers: Readonly<Record<TName, number>>,
): ReadonlyMap<WireNumber, TName> =>
  new Map(names.map((name) => [numbers[name], name]))

const operationModeNames = toNames(OPERATION_MODES, ClassicOperationMode)

const fanSpeedNames = toNames(FAN_SPEEDS, ClassicFanSpeed)

const verticalVaneNames = toNames(VERTICAL_VANES, ClassicVertical)

const horizontalVaneNames = toNames(HORIZONTAL_VANES, ClassicHorizontal)

// A number the vocabulary does not hold reads as "not known", like a field
// the units disagree on: a name is never made up for it.
const toName = <TName extends string>(
  names: ReadonlyMap<WireNumber, TName>,
  value: WireNumber,
): TName | null => names.get(value) ?? null

/**
 * The operation modes of a group's powered units, by name.
 * @param modes - The modes as MELCloud numbers them.
 * @returns The names, in the order given, numbers without a name left out.
 */
export const toOperationModeNames = (
  modes: readonly number[],
): OperationModeName[] =>
  modes
    .map((mode) => operationModeNames.get(mode))
    .filter((name) => name !== undefined)

/**
 * A group state as the SDK reads it, in the connector's vocabulary.
 * @param state - The state the SDK answers for a group.
 * @returns The same state by name, `null` wherever the units differ.
 */
export const toAtaGroupValues = (state: ClassicGroupState): AtaGroupValues => ({
  fanSpeed: toName(fanSpeedNames, state.FanSpeed),
  operationMode: toName(operationModeNames, state.OperationMode),
  power: state.Power ?? null,
  setTemperature: state.SetTemperature ?? null,
  vaneHorizontal: toName(horizontalVaneNames, state.VaneHorizontalDirection),
  vaneVertical: toName(verticalVaneNames, state.VaneVerticalDirection),
})

/**
 * A change in the connector's vocabulary, as the SDK takes it: a field
 * left out of the change is left out of the state, which is how the SDK
 * reads "leave as it is".
 * @param update - The fields to change.
 * @returns The state to hand to the SDK's group write.
 */
export const toClassicGroupState = (
  update: AtaGroupUpdate,
): ClassicGroupState => ({
  ...(update.fanSpeed !== undefined && {
    FanSpeed: ClassicFanSpeed[update.fanSpeed],
  }),
  ...(update.operationMode !== undefined && {
    OperationMode: ClassicOperationMode[update.operationMode],
  }),
  ...(update.power !== undefined && { Power: update.power }),
  ...(update.setTemperature !== undefined && {
    SetTemperature: update.setTemperature,
  }),
  ...(update.vaneHorizontal !== undefined && {
    VaneHorizontalDirection: ClassicHorizontal[update.vaneHorizontal],
  }),
  ...(update.vaneVertical !== undefined && {
    VaneVerticalDirection: ClassicVertical[update.vaneVertical],
  }),
})
