import { describe, expect, it } from 'vitest'

import {
  type Credentials,
  createCipher,
  SessionStore,
} from '../../src/melcloud/session-store.ts'
import { TEST_ENCRYPTION_KEY } from '../secrets.ts'
import { createMemoryStore } from '../wire.ts'

const KEY = 'melcloud:classic'

const CREDENTIALS = { password: 'the-password', username: 'someone' } as const

const load = async (
  store = createMemoryStore(),
  overrides: {
    readonly canSignIn?: boolean
    readonly credentials?: Credentials
    readonly key?: string
  } = {},
): Promise<{
  readonly entries: Map<string, string>
  readonly session: SessionStore
}> => ({
  entries: store.entries,
  session: await SessionStore.load({
    canSignIn: true,
    cipher: await createCipher(TEST_ENCRYPTION_KEY),
    credentials: CREDENTIALS,
    key: KEY,
    store: store.store,
    ...overrides,
  }),
})

describe('the session cipher', () => {
  it('should read back what it wrote, and never write one text alike twice', async () => {
    const cipher = await createCipher(TEST_ENCRYPTION_KEY)
    const [first, second] = await Promise.all([
      cipher.encrypt('a session', 'a context'),
      cipher.encrypt('a session', 'a context'),
    ])

    expect(first).not.toBe(second)
    await expect(cipher.decrypt(first, 'a context')).resolves.toBe('a session')
  })

  it('should read nothing of a payload another key or another context wrote, or of noise', async () => {
    const cipher = await createCipher(TEST_ENCRYPTION_KEY)
    const other = await createCipher(btoa('o'.repeat(32)))
    const payload = await cipher.encrypt('a session', 'a context')

    await expect(
      cipher.decrypt(
        await other.encrypt('a session', 'a context'),
        'a context',
      ),
    ).resolves.toBeNull()
    await expect(cipher.decrypt(payload, 'another context')).resolves.toBeNull()
    await expect(
      cipher.decrypt('not base64 at all!', 'a context'),
    ).resolves.toBeNull()
  })

  it('should refuse a key that is not 32 bytes', async () => {
    await expect(createCipher(btoa('short'))).rejects.toThrow(RangeError)
  })
})

describe('the session store', () => {
  it('should serve the credentials from the secrets and store nothing of them', async () => {
    const { entries, session } = await load()

    session.set('username', 'someone')
    session.set('password', 'the-password')
    session.unset('password')
    await session.flush()

    expect(session.get('username')).toBe('someone')
    expect(session.get('password')).toBe('the-password')
    expect(entries.size).toBe(0)
  })

  // A client that may only resume: it reads the session, and is handed
  // nothing to sign in with.
  it('should serve no credential to a client that may only resume, and the session all the same', async () => {
    const store = createMemoryStore()
    const { session: first } = await load(store)
    first.set('contextKey', 'a-context-key')
    await first.flush()

    const { session } = await load(store, { canSignIn: false })

    expect(session.get('username')).toBeUndefined()
    expect(session.get('password')).toBeUndefined()
    expect(session.get('contextKey')).toBe('a-context-key')
  })

  it('should write a changed session once, encrypted, and read it back', async () => {
    const store = createMemoryStore()
    const { session } = await load(store)

    session.set('contextKey', 'a-context-key')
    session.set('expiry', '')
    await session.flush()

    expect(store.writes).toStrictEqual([KEY])
    expect(store.entries.get(KEY)).not.toContain('a-context-key')

    const { session: reloaded } = await load(store)

    expect(reloaded.get('contextKey')).toBe('a-context-key')
    expect(reloaded.get('expiry')).toBeUndefined()
  })

  it('should cost no write when nothing changed', async () => {
    const store = createMemoryStore()
    const first = await load(store)
    first.session.set('contextKey', 'a-context-key')
    await first.session.flush()

    const second = await load(store)
    second.session.set('contextKey', 'a-context-key')
    await second.session.flush()

    expect(store.writes).toStrictEqual([KEY])
  })

  it.each([
    [
      'other credentials',
      { credentials: { ...CREDENTIALS, password: 'another' } },
    ],
    [
      'another account',
      { credentials: { ...CREDENTIALS, username: 'another' } },
    ],
  ])(
    'should read nothing of a session %s opened',
    async (_label, overrides) => {
      const store = createMemoryStore()
      const first = await load(store)
      first.session.set('contextKey', 'a-context-key')
      await first.session.flush()

      const { session } = await load(store, overrides)

      expect(session.get('contextKey')).toBeUndefined()
    },
  )

  it('should read nothing of a session moved under another key', async () => {
    const store = createMemoryStore()
    const first = await load(store)
    first.session.set('contextKey', 'a-context-key')
    await first.session.flush()
    store.entries.set('melcloud:home', store.entries.get(KEY) ?? '')

    const { session } = await load(store, { key: 'melcloud:home' })

    expect(session.get('contextKey')).toBeUndefined()
  })

  it('should remove a session that was emptied', async () => {
    const store = createMemoryStore()
    const first = await load(store)
    first.session.set('contextKey', 'a-context-key')
    await first.session.flush()

    const second = await load(store)
    second.session.unset('contextKey')
    await second.session.flush()

    expect(store.entries.has(KEY)).toBe(false)
  })

  it.each([
    ['a payload it cannot decrypt', null],
    ['text that is not JSON', 'not json'],
    ['JSON that is not a session', '[1, 2]'],
  ])('should start an empty session over %s', async (_label, text) => {
    const store = createMemoryStore()
    const cipher = await createCipher(TEST_ENCRYPTION_KEY)
    // The context the store binds a session to: its key and credentials.
    const context = JSON.stringify([KEY, 'someone', 'the-password'])
    store.entries.set(
      KEY,
      text === null ? 'noise' : await cipher.encrypt(text, context),
    )

    const { session } = await load(store)

    expect(session.get('contextKey')).toBeUndefined()
  })
})
