import { describe, expect, it } from 'vitest'

import {
  getErrorMessage,
  labelFailure,
  toWriteFailure,
} from '../../src/melcloud/failures.ts'

describe('what a failure says', () => {
  it.each([
    [new Error('fetch failed'), 'fetch failed'],
    ['a thrown text', 'a thrown text'],
    [{ status: 500 }, '{"status":500}'],
  ])('should read %j as %j', (failure, message) => {
    expect(getErrorMessage(failure)).toBe(message)
  })

  it('should open a failure on the account it failed on, the failure kept as its cause', () => {
    const failure = new Error('Invalid value')
    const labelled = labelFailure(failure, 'MELCloud Classic')

    expect(labelled.message).toBe('MELCloud Classic: Invalid value')
    expect(labelled.cause).toBe(failure)
  })

  it('should name the account on each failure of a fan-out, which keeps its own message', () => {
    const labelled = labelFailure(
      new AggregateError(
        [new Error('fetch failed'), 'unit refused'],
        'Group update failed on members',
      ),
      'MELCloud Home',
    )

    expect(labelled).toBeInstanceOf(AggregateError)
    expect(labelled.message).toBe('Group update failed on members')
    expect(toWriteFailure(labelled).message).toBe(
      'Group update failed on members: MELCloud Home: fetch failed; MELCloud Home: unit refused',
    )
  })
})

describe('a group write that fails', () => {
  it('should answer a single failure as it is', () => {
    const failure = new Error('fetch failed')

    expect(toWriteFailure(failure)).toBe(failure)
    expect(toWriteFailure('a thrown text').message).toBe('a thrown text')
  })

  it('should join the failures of a fan-out, each distinct reason once', () => {
    const failure = toWriteFailure(
      new AggregateError(
        [
          new Error('MELCloud Classic: Invalid value'),
          new AggregateError(
            [
              new Error('MELCloud Home: fetch failed'),
              'MELCloud Home: fetch failed',
            ],
            'Group update failed on members',
          ),
        ],
        'Group update failed on groups',
      ),
    )

    expect(failure.message).toBe(
      'Group update failed on groups: MELCloud Classic: Invalid value; MELCloud Home: fetch failed',
    )
  })
})
