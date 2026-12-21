import { describe, expect, it } from 'vitest'

import { isAllowedUser, isProps } from '../../src/props.ts'

describe('what a grant carries', () => {
  it.each([
    [{ githubId: 4242, login: 'someone' }, true],
    [{ githubId: '4242', login: 'someone' }, false],
    [{ githubId: 4242 }, false],
    [{ login: 'someone' }, false],
    [null, false],
    ['props', false],
  ])('should read %j as its own: %j', (value, isOwn) => {
    expect(isProps(value)).toBe(isOwn)
  })

  it('should let in the one account the configuration names, by its numeric id', () => {
    expect(isAllowedUser(4242, '4242')).toBe(true)
    expect(isAllowedUser(4243, '4242')).toBe(false)
    expect(isAllowedUser(0, '')).toBe(false)
  })
})
