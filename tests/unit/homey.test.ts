import { type Mock, afterEach, describe, expect, it, vi } from 'vitest'

import { notifyHomey } from '../../src/homey.ts'
import { TEST_HOMEY_WEBHOOK_URL as ADDRESS } from '../secrets.ts'

interface TestLogger {
  readonly error: Mock<Console['error']>
  readonly log: Mock<Console['log']>
}

const createLogger = (): TestLogger => ({
  error: vi.fn<Console['error']>(),
  log: vi.fn<Console['log']>(),
})

// Homey's webhook relay, reduced to the requests it receives, the signal
// each was given, and one answer.
const stageHomey = (
  answer: () => Response,
): {
  readonly requests: Request[]
  readonly signals: (AbortSignal | null | undefined)[]
} => {
  const requests: Request[] = []
  const signals: (AbortSignal | null | undefined)[] = []
  vi.stubGlobal(
    'fetch',
    async (input: string | Request | URL, init?: RequestInit) => {
      requests.push(new Request(input, init))
      signals.push(init?.signal)
      await Promise.resolve()
      return answer()
    },
  )
  return { requests, signals }
}

describe('the notice Homey is sent after a write', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('should send one GET to the address, given five seconds', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout')
    const { requests, signals } = stageHomey(() => new Response('OK'))
    const logger = createLogger()

    await notifyHomey(ADDRESS, logger)

    // A redirect would carry the address on, over http perhaps.
    expect(
      requests.map(({ method, redirect, url }) => [method, redirect, url]),
    ).toStrictEqual([['GET', 'manual', ADDRESS]])
    expect(timeout).toHaveBeenCalledExactlyOnceWith(5000)
    expect(signals).toHaveLength(1)
    expect(signals[0]).toBe(timeout.mock.results[0]?.value)
    expect(logger.error).not.toHaveBeenCalled()
  })

  it('should let go of what Homey answers, unread', async () => {
    const cancel = vi.fn<(reason: unknown) => void>()
    stageHomey(() => new Response(new ReadableStream({ cancel })))
    const logger = createLogger()

    await notifyHomey(ADDRESS, logger)

    expect(cancel.mock.calls).toStrictEqual([[undefined]])
    expect(logger.error).not.toHaveBeenCalled()
  })

  it('should take an answer that has no body', async () => {
    stageHomey(() => new Response(null, { status: 204 }))
    const logger = createLogger()

    await notifyHomey(ADDRESS, logger)

    expect(logger.error).not.toHaveBeenCalled()
  })

  it.each([undefined, ''])(
    'should tell no one when no address is set (%j)',
    async (address) => {
      const { requests } = stageHomey(() => new Response('OK'))
      const logger = createLogger()

      await notifyHomey(address, logger)

      expect(requests).toStrictEqual([])
      expect(logger.error).not.toHaveBeenCalled()
    },
  )

  // The Homey id would travel in clear: the address is not called, and the
  // line that says so does not name it.
  it.each([
    ADDRESS.replace('https:', 'http:'),
    ADDRESS.replace('https://', ''),
    ' ',
  ])(
    'should send nothing to an address that is not https (%j)',
    async (address) => {
      const { requests } = stageHomey(() => new Response('OK'))
      const logger = createLogger()

      await notifyHomey(address, logger)

      expect(requests).toStrictEqual([])
      expect(logger.error.mock.calls).toStrictEqual([
        ['HOMEY_WEBHOOK_URL is no https address: Homey is told of no write'],
      ])
    },
  )

  it.each([302, 404])(
    'should log a refusal by its status alone (%i)',
    async (status) => {
      stageHomey(() => new Response(`No Homey at ${ADDRESS}`, { status }))
      const logger = createLogger()

      await notifyHomey(ADDRESS, logger)

      expect(logger.error.mock.calls).toStrictEqual([
        [`Homey was not told of a write: it answered ${String(status)}`],
      ])
    },
  )

  // A failure's message may hold the address it was sent to: its name
  // alone is written.
  it.each([
    [new TypeError(`fetch failed: ${ADDRESS}`), 'TypeError'],
    [new DOMException(`Timed out: ${ADDRESS}`, 'TimeoutError'), 'TimeoutError'],
    [ADDRESS, 'an unknown failure'],
  ])('should log a failure by its name alone (%#)', async (failure, name) => {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockRejectedValue(failure))
    const logger = createLogger()

    await notifyHomey(ADDRESS, logger)

    expect(logger.error.mock.calls).toStrictEqual([
      [`Homey was not told of a write: ${name}`],
    ])
  })
})
