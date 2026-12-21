import { Buffer } from 'node:buffer'

import { z } from 'zod'

interface CodeExchange {
  readonly clientId: string
  readonly clientSecret: string
  readonly code: string
  readonly redirectUri: string
  readonly verifier: string
}

/**
 * The GitHub account behind a sign-in.
 */
export interface GithubUser {
  readonly id: number
  readonly login: string
}

const AUTHORIZE_URL = 'https://github.com/login/oauth/authorize'

const TOKEN_URL = 'https://github.com/login/oauth/access_token'

const USER_URL = 'https://api.github.com/user'

// GitHub's API refuses a request that names no client.
const USER_AGENT = 'melcloud-mcp'

const tokenSchema = z.object({ access_token: z.string().min(1) })

const userSchema = z.object({ id: z.number().int(), login: z.string().min(1) })

/**
 * The PKCE challenge of a verifier (S256).
 * @param verifier - The secret the token exchange will prove.
 * @returns The SHA-256 of the verifier, in unpadded base64url.
 */
export const toCodeChallenge = async (verifier: string): Promise<string> => {
  const encoder = new TextEncoder()
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(verifier))
  return Buffer.from(digest).toString('base64url')
}

/**
 * The address a browser is sent to for the GitHub sign-in. No scope is
 * asked for: the account's public identity is all this server reads.
 * @param options - What the request to GitHub carries.
 * @param options.clientId - The id of the GitHub OAuth app.
 * @param options.codeChallenge - The PKCE challenge of this sign-in.
 * @param options.redirectUri - Where GitHub sends the browser back.
 * @param options.state - What ties the answer to this sign-in.
 * @returns The address.
 */
export const toAuthorizeUrl = ({
  clientId,
  codeChallenge,
  redirectUri,
  state,
}: {
  readonly clientId: string
  readonly codeChallenge: string
  readonly redirectUri: string
  readonly state: string
}): string => {
  const url = new URL(AUTHORIZE_URL)
  const parameters = new URLSearchParams({
    allow_signup: 'false',
    client_id: clientId,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
    redirect_uri: redirectUri,
    state,
  })
  url.search = parameters.toString()
  return url.href
}

const fetchAccessToken = async ({
  clientId,
  clientSecret,
  code,
  redirectUri,
  verifier,
}: CodeExchange): Promise<string> => {
  const response = await fetch(TOKEN_URL, {
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      code,
      code_verifier: verifier,
      redirect_uri: redirectUri,
    }),
    headers: new Headers([
      ['Accept', 'application/json'],
      ['User-Agent', USER_AGENT],
    ]),
    method: 'POST',
  })
  const token = tokenSchema.safeParse(await response.json())
  if (!response.ok || !token.success) {
    throw new Error(
      `GitHub refused the sign-in code (${String(response.status)})`,
    )
  }
  return token.data.access_token
}

/**
 * Finishes a GitHub sign-in: trades the code GitHub sent back for a token,
 * and reads with it who signed in. The token is used for that one read and
 * kept nowhere.
 * @param exchange - What the exchange takes.
 * @param exchange.clientId - The id of the GitHub OAuth app.
 * @param exchange.clientSecret - Its secret.
 * @param exchange.code - The code GitHub sent back.
 * @param exchange.redirectUri - The address the sign-in was started with.
 * @param exchange.verifier - The PKCE verifier of this sign-in.
 * @returns The account that signed in.
 * @throws An {@link Error} when GitHub refuses the code or the read.
 */
export const fetchGithubUser = async (
  exchange: CodeExchange,
): Promise<GithubUser> => {
  const accessToken = await fetchAccessToken(exchange)
  const response = await fetch(USER_URL, {
    headers: new Headers([
      ['Accept', 'application/vnd.github+json'],
      ['Authorization', `Bearer ${accessToken}`],
      ['User-Agent', USER_AGENT],
    ]),
  })
  const user = userSchema.safeParse(await response.json())
  if (!response.ok || !user.success) {
    throw new Error(
      `GitHub did not say who signed in (${String(response.status)})`,
    )
  }
  return { id: user.data.id, login: user.data.login }
}
