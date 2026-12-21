import { NoChangesError } from '@olivierzal/melcloud-api'

import { toWriteFailure } from './failures.ts'
import { type Managers, resolveAtaGroup } from './targets.ts'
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
 * MELCloud did not answer a read: its own failure, a paused account, a
 * session it refused.
 */
export class MelcloudReadError extends Error {
  public override readonly name = 'MelcloudReadError'

  /**
   * Names the kind of failure the read met.
   * @param kind - The kind of failure, as the SDK classifies it.
   * @param options - What the error carries beyond its message.
   */
  public constructor(kind: string, options?: ErrorOptions) {
    super(`MELCloud did not answer the read (${kind})`, options)
  }
}

/**
 * Reads the group of a zone.
 * @param managers - Each account's facade manager, or `null`.
 * @param zoneId - A zone id as the zone list gives it.
 * @returns The group's state and the modes of its units that are on.
 * @throws A {@link MelcloudReadError} when MELCloud does not answer.
 */
export const readAtaGroup = async (
  managers: Managers,
  zoneId: string,
): Promise<AtaGroupReading> => {
  const group = resolveAtaGroup(managers, zoneId)
  const result = await group.getGroup()
  if (!result.ok) {
    throw new MelcloudReadError(result.error.kind, { cause: result.error })
  }
  return {
    memberModes: toOperationModeNames(
      group.getMemberOperationModes({ poweredOnly: true }),
    ),
    state: toAtaGroupValues(result.value),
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
  const group = resolveAtaGroup(managers, zoneId)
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
