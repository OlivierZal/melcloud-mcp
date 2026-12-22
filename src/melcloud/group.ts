import { getZoneId, NoChangesError } from '@olivierzal/melcloud-api'

import { toWriteFailure } from './failures.ts'
import { type AtaUnitFacade, type Managers, resolveAtaZone } from './targets.ts'
import {
  type AtaGroupUpdate,
  type AtaGroupValues,
  type OperationModeName,
  toAtaGroupValues,
  toClassicGroupState,
  toOperationModeNames,
} from './vocabulary.ts'

/**
 * What a zone's group of air-to-air units holds now.
 */
interface AtaGroupReading {
  /**
   * The operation modes of the units that are on, one per unit: what a
   * group in several modes at once is made of.
   */
  readonly memberModes: OperationModeName[]
  readonly state: AtaGroupValues
  readonly units: AtaUnitReading[]
  readonly zoneId: string
}

/**
 * A change to a zone's group, and what follows it.
 */
interface AtaGroupWrite {
  /**
   * The fields to change.
   */
  readonly update: AtaGroupUpdate
  /**
   * The zone, by its id in the zone list.
   */
  readonly zoneId: string
  /**
   * Called once the write is over, whatever came of it.
   */
  readonly onSettled?: () => void
}

/**
 * What one air-to-air unit holds now.
 */
interface AtaUnitReading {
  readonly name: string
  readonly operationMode: OperationModeName | null
  readonly power: boolean
  /**
   * Whether the unit talks to MELCloud. What is read of one that does not
   * is the last MELCloud knew.
   */
  readonly reachable: boolean
  readonly roomTemperature: number | null
  readonly zoneId: string
}

/**
 * A zone could not be read off the listing.
 */
export class MelcloudReadError extends Error {
  public override readonly name = 'MelcloudReadError'

  /**
   * Names the kind of failure the read met.
   * @param kind - The kind of failure, as the SDK classifies it.
   * @param options - What the error carries beyond its message.
   */
  public constructor(kind: string, options?: ErrorOptions) {
    super(`The zone could not be read (${kind})`, options)
  }
}

// The SDK hands a unit's values as MELCloud lists them: a temperature that
// is missing is told as such, and never takes the whole zone with it. For
// MELCloud Home the SDK says so itself (`null`, since 64.0.0); a value that
// is no number, on either account, is told the same.
const toTemperature = (value: number | null): number | null =>
  value !== null && Number.isFinite(value) ? value : null

// What each account says in its own way. A unit out of reach is one that
// MELCloud Home lists disconnected, read as it is, where the SDK's own
// rule for that account waits an hour on that flag; on MELCloud Classic,
// one that has been silent for about a day, the date being in the listing.
const toAccountReading = (
  facade: AtaUnitFacade,
): Pick<AtaUnitReading, 'reachable' | 'roomTemperature' | 'zoneId'> =>
  'isConnected' in facade
    ? {
        reachable: facade.isConnected,
        roomTemperature: toTemperature(facade.roomTemperature),
        zoneId: getZoneId(facade.id, 'homeDevices'),
      }
    : {
        reachable: facade.isAvailable,
        roomTemperature: toTemperature(facade.data.RoomTemperature),
        zoneId: getZoneId(facade.id, 'devices'),
      }

const toUnitReading = (facade: AtaUnitFacade): AtaUnitReading => {
  const [operationMode = null] = toOperationModeNames(
    facade.getMemberOperationModes({ poweredOnly: false }),
  )
  return {
    ...toAccountReading(facade),
    name: facade.name,
    operationMode,
    power: facade.getMemberOperationModes({ poweredOnly: true }).length > 0,
  }
}

/**
 * Reads a zone off the units the call listed when it opened: MELCloud is
 * asked nothing more.
 * @param managers - Each account's facade manager, or `null`.
 * @param zoneId - A zone id as the zone list gives it.
 * @returns What the units hold together, and each of them.
 * @throws A {@link MelcloudReadError} when the zone cannot be read.
 */
export const readAtaGroup = async (
  managers: Managers,
  zoneId: string,
): Promise<AtaGroupReading> => {
  const { group, units } = resolveAtaZone(managers, zoneId)
  const result = await group.getGroup()
  if (!result.ok) {
    throw new MelcloudReadError(result.error.kind, { cause: result.error })
  }
  return {
    memberModes: toOperationModeNames(
      group.getMemberOperationModes({ poweredOnly: true }),
    ),
    state: toAtaGroupValues(result.value),
    units: units.map((unit) => toUnitReading(unit)),
    zoneId,
  }
}

/**
 * Writes a change to the group of a zone. A MELCloud Classic zone takes it
 * in ONE request, whose answer is enough: nothing is read before or after.
 * A change that changes nothing is a success.
 * @param managers - Each account's facade manager, or `null`.
 * @param write - The change, the zone it is for and what follows it.
 * @param write.onSettled - Called once the write is over, whatever came of
 * it: a merged house, or a MELCloud Home zone of several units, may hold
 * part of a write that failed. A zone out of reach is not written, and
 * calls nothing.
 * @param write.update - The fields to change.
 * @param write.zoneId - A zone id as the zone list gives it.
 * @throws An {@link Error} whose message names what failed, each account
 * of a merged house by its name.
 */
export const writeAtaGroup = async (
  managers: Managers,
  { onSettled, update, zoneId }: AtaGroupWrite,
): Promise<void> => {
  const { group } = resolveAtaZone(managers, zoneId)
  try {
    await group.updateGroupState(toClassicGroupState(update))
  } catch (error) {
    if (!(error instanceof NoChangesError)) {
      throw toWriteFailure(error)
    }
  } finally {
    onSettled?.()
  }
}
