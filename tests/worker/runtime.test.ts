import { describe, expect, it } from 'vitest'

// What the MELCloud SDK asks of its runtime beyond the web platform, each
// held to the runtime the connector is deployed on.
describe('the runtime of the connector', () => {
  it('should hand back a timer the SDK can let go of', () => {
    const timer = setTimeout(() => {
      // Never left to fire.
    }, 60_000)

    expect(timer).toHaveProperty('unref')

    clearTimeout(timer)
  })
})
