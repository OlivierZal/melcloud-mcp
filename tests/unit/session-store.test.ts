import { describe, expect, it } from 'vitest'

import {
  type Credentials,
  createCipher,
  SessionStore,
} from '../../src/melcloud/session-store.ts'
import { TEST_ENCRYPTION_KEY } from '../secrets.ts'
import { createMemoryStore, wait } from '../wire.ts'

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

// The pause answers a sign-in MELCloud took and that still does not
// serve the account. A sign-in the SDK made is one it writes the
// accepted credentials back for; a step that only renewed a token, or
// that stored the SDK's pause on renewals, changed the session and made
// no sign-in (fifth review, reproduced).
describe('the pause after a sign-in step that does not serve', () => {
  it.each([
    { change: 'a token renewed', key: 'accessToken', value: 'renewed' },
    {
      change: 'a pause on renewals',
      key: 'renewalBackoffUntil',
      value: String(Date.now() + 60_000),
    },
  ])(
    'should hold nothing back over $change, no sign-in made',
    async ({ key, value }) => {
      const { session } = await load()
      session.set(key, value)

      session.holdSignIns()

      expect(session.get('loginBackoffUntil')).toBeUndefined()
    },
  )

  it('should hold the next sign-in back after one MELCloud took', async () => {
    const { session } = await load()
    session.set('accessToken', 'signed-in')
    session.set('username', CREDENTIALS.username)
    session.set('password', CREDENTIALS.password)

    session.holdSignIns()

    expect(Number(session.get('loginBackoffUntil'))).toBeGreaterThan(Date.now())
  })
})

describe('a session two calls hold at once', () => {
  // A key-value store has no compare-and-swap. A call that only resumed
  // holds the session as it read it: written back after another call
  // stored the session it signed in for, or the pause a refusal earned,
  // it would put the older of the two over the newer.
  it('should not write over what another call wrote since it read, when it only resumed', async () => {
    const store = createMemoryStore()
    const resumed = await load(store, { canSignIn: false })
    const signedIn = await load(store)
    signedIn.session.set('contextKey', 'the-newer-key')
    await signedIn.session.flush()

    resumed.session.set('contextKey', 'the-older-key')
    await resumed.session.flush()
    const { session } = await load(store)

    expect(session.get('contextKey')).toBe('the-newer-key')
  })

  // A write made while the entry is being read may or may not be in what
  // the read returns: it counts as one this store has not read.
  it('should take a write made while it was reading for one it has not read', async () => {
    const store = createMemoryStore()
    const reading = load(
      {
        ...store,
        store: {
          ...store.store,
          get: async (key): Promise<string | null> => {
            const payload = await store.store.get(key)
            await wait(20)
            return payload
          },
        },
      },
      { canSignIn: false },
    )
    const signedIn = await load(store)
    signedIn.session.set('contextKey', 'the-newer-key')
    await signedIn.session.flush()
    const resumed = await reading

    resumed.session.set('contextKey', 'the-older-key')
    await resumed.session.flush()
    const { session } = await load(store)

    expect(session.get('contextKey')).toBe('the-newer-key')
  })

  // The call that signs in holds its place alone, and what it got from
  // MELCloud is the latest word: it is stored whatever was written since.
  it('should write whatever was written meanwhile, when it is the call that signs in', async () => {
    const store = createMemoryStore()
    const signedIn = await load(store)
    const resumed = await load(store, { canSignIn: false })
    resumed.session.set('contextKey', 'a-renewed-key')
    await resumed.session.flush()

    signedIn.session.set('contextKey', 'the-key-it-signed-in-for')
    await signedIn.session.flush()
    const { session } = await load(store)

    expect(session.get('contextKey')).toBe('the-key-it-signed-in-for')
  })

  // Once its sign-in step is over, that call's store is one that resumed:
  // it serves no credential, and writes over nothing newer.
  it('should serve no credential and write over nothing newer once its sign-in step is over', async () => {
    const store = createMemoryStore()
    const first = await load(store)
    first.session.endSignIn()
    const second = await load(store)
    second.session.set('contextKey', 'the-newer-key')
    await second.session.flush()

    first.session.set('contextKey', 'the-older-key')
    await first.session.flush()
    const { session } = await load(store)

    expect(first.session.get('password')).toBeUndefined()
    expect(session.get('contextKey')).toBe('the-newer-key')
  })

  // What a store wrote itself is what it holds: it goes on writing.
  it('should go on writing what it changes itself', async () => {
    const store = createMemoryStore()
    const { session } = await load(store, { canSignIn: false })
    session.set('accessToken', 'renewed-once')
    await session.flush()
    session.set('accessToken', 'renewed-twice')
    await session.flush()
    const read = await load(store)

    expect(read.session.get('accessToken')).toBe('renewed-twice')
  })
})
