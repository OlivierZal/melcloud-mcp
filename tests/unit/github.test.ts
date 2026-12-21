import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  fetchGithubUser,
  toAuthorizeUrl,
  toCodeChallenge,
} from '../../src/github.ts'

const EXCHANGE = {
  clientId: 'client-id',
  clientSecret: 'client-secret',
  code: 'the-code',
  redirectUri: 'https://connector.example/callback',
  verifier: 'the-verifier',
} as const

// GitHub, reduced to its token endpoint and its user endpoint.
const stageGithub = (answers: {
  readonly token?: Response
  readonly user?: Response
}): Request[] => {
  const requests: Request[] = []
  vi.stubGlobal(
    'fetch',
    async (input: string | Request | URL, init?: RequestInit) => {
      const request = new Request(input, init)
      requests.push(request.clone())
      await Promise.resolve()
      return request.url.endsWith('/access_token')
        ? (answers.token ?? Response.json({ access_token: 'the-token' }))
        : (answers.user ?? Response.json({ id: 4242, login: 'someone' }))
    },
  )
  return requests
}

describe('the GitHub sign-in', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('should derive the S256 challenge of a verifier', async () => {
    // The example of RFC 7636, appendix B.
    await expect(
      toCodeChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'),
    ).resolves.toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM')
  })

  it('should send the browser to GitHub with the challenge, asking for no scope at all', () => {
    const url = new URL(
      toAuthorizeUrl({
        clientId: 'client-id',
        codeChallenge: 'the-challenge',
        redirectUri: 'https://connector.example/callback',
        state: 'the-state',
      }),
    )

    expect(url.origin + url.pathname).toBe(
      'https://github.com/login/oauth/authorize',
    )
    expect(Object.fromEntries(url.searchParams)).toStrictEqual({
      allow_signup: 'false',
      client_id: 'client-id',
      code_challenge: 'the-challenge',
      code_challenge_method: 'S256',
      redirect_uri: 'https://connector.example/callback',
      state: 'the-state',
    })
  })

  it('should trade the code for who signed in, the verifier sent along', async () => {
    const requests = stageGithub({})

    await expect(fetchGithubUser(EXCHANGE)).resolves.toStrictEqual({
      id: 4242,
      login: 'someone',
    })

    const [exchange, read] = requests

    await expect(exchange?.text()).resolves.toContain(
      'code_verifier=the-verifier',
    )
    expect(read?.headers.get('Authorization')).toBe('Bearer the-token')
  })

  it.each([
    [
      'an error in place of a token',
      { token: Response.json({ error: 'bad_verification_code' }) },
    ],
    [
      'a refusal of the exchange',
      { token: Response.json({ access_token: 'x' }, { status: 500 }) },
    ],
    [
      'a refusal of the read',
      { user: Response.json({ message: 'Bad credentials' }, { status: 401 }) },
    ],
    ['an account without an id', { user: Response.json({ login: 'someone' }) }],
  ])('should fail on %s', async (_label, answers) => {
    stageGithub(answers)

    await expect(fetchGithubUser(EXCHANGE)).rejects.toThrow(/GitHub/v)
  })
})
