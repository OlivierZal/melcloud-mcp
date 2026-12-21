import {
  type AuthRequest,
  type ConsentDescription,
  type OAuthHelpers,
  AuthorizationError,
  authorizationErrorRedirect,
  CimdFetchError,
} from '@cloudflare/workers-oauth-provider'

import type { HandlerEnvironment } from './environment.ts'
import {
  type GithubUser,
  fetchGithubUser,
  toAuthorizeUrl,
  toCodeChallenge,
} from './github.ts'
import { logger } from './logger.ts'
import { type Props, isAllowedUser } from './props.ts'
import consentPage from './consent.html'

// The pages of the connector's own sign-in: what stands between a client
// that asks for access and a grant. A person first says whether THIS
// client may act for them (the consent page), then proves who they are at
// GitHub; a grant is stored only for the one account the configuration
// allows. The OAuth provider's helpers bind each step to the browser that
// started it and make each handle single-use.

const AUTHORIZE_PATH = '/authorize'

const CALLBACK_PATH = '/callback'

const HTTP_BAD_REQUEST = 400

const HTTP_FOUND = 302

const HTTP_NOT_FOUND = 404

interface Exchange {
  readonly environment: HandlerEnvironment
  readonly oauth: OAuthHelpers
  readonly request: Request
  readonly url: URL
}

// The ampersand goes first: the references the other four become hold one.
const escapeHtml = (value: string): string =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')

const toHidden = (isShown: boolean): string => (isShown ? '' : 'hidden')

// Everything a client states about itself is an attacker's to choose:
// each value is escaped before it meets the page.
const renderConsent = (details: ConsentDescription, handle: string): string => {
  const values: Readonly<Record<string, string>> = {
    clientDomain: escapeHtml(details.clientDomain ?? ''),
    clientName: escapeHtml(details.clientName),
    handle: escapeHtml(handle),
    loopbackHidden: toHidden(details.redirectIsLoopback),
    redirectHost: escapeHtml(details.redirectHost),
    scopes: escapeHtml(details.scope.join(', ')),
    scopesHidden: toHidden(details.scope.length > 0),
    unverifiedHidden: toHidden(details.clientDomain === undefined),
    verifiedHidden: toHidden(details.clientDomain !== undefined),
  }
  return consentPage.replaceAll(
    /\{\{(?<name>\w+)\}\}/gv,
    (_match, name: string) => values[name] ?? '',
  )
}

const redirect = (headers: Headers, location: string): Response => {
  headers.set('Location', location)
  return new Response(null, { headers, status: HTTP_FOUND })
}

// Where GitHub sends the browser back: the same address at both ends of a
// sign-in, on the host the request came to.
const toCallbackUrl = (url: URL): string => {
  const callback = new URL(CALLBACK_PATH, url)
  return callback.href
}

// The verifier of the sign-in travels with the upstream transaction, kept
// by the provider: GitHub proves the code against it (PKCE).
const sendToGithub = async (
  { environment, oauth, url }: Exchange,
  authRequest: AuthRequest,
  headers: Headers,
): Promise<Response> => {
  const verifier = `${crypto.randomUUID()}${crypto.randomUUID()}`
  const upstream = await oauth.beginUpstream(authRequest, {
    data: { verifier },
    headers,
  })
  return redirect(
    upstream.headers,
    toAuthorizeUrl({
      clientId: environment.GITHUB_CLIENT_ID,
      codeChallenge: await toCodeChallenge(verifier),
      redirectUri: toCallbackUrl(url),
      state: upstream.state,
    }),
  )
}

// The page is shown EVERY time: no former approval is remembered. A
// client signs in again rarely (its tokens renew themselves), and a
// remembered approval would let through a request the person did not
// start. For an app on their own computer, which anyone can pose as by
// listening on its port, the page is the only check that they did.
const showConsent = async ({ oauth, request }: Exchange): Promise<Response> => {
  const authRequest = await oauth.parseAuthRequest(request)
  // Described before the transaction begins: a client that cannot be
  // looked up leaves nothing behind.
  const details = await oauth.describeConsent(authRequest)
  const consent = await oauth.beginConsent(authRequest)
  consent.headers.set('Content-Type', 'text/html; charset=utf-8')
  return new Response(renderConsent(details, consent.handle), {
    headers: consent.headers,
  })
}

// What the consent page posts back. A POST that carries no form (no body,
// JSON, whatever a scanner sends: the endpoint takes no credential) is a
// bad request, not a failure of the Worker.
const readForm = async (request: Request): Promise<FormData | null> => {
  try {
    return await request.formData()
  } catch {
    return null
  }
}

const settleConsent = async (exchange: Exchange): Promise<Response> => {
  const { oauth, request } = exchange
  const form = await readForm(request)
  const handle = form?.get('handle')
  if (form === null || typeof handle !== 'string') {
    return new Response('Bad request', { status: HTTP_BAD_REQUEST })
  }
  if (form.get('decision') !== 'approve') {
    const denied = await oauth.denyConsent(request, handle)
    return new Response(null, { headers: denied.headers, status: HTTP_FOUND })
  }
  const approved = await oauth.approveConsent(request, handle)
  return sendToGithub(exchange, approved.request, approved.headers)
}

const isUpstreamData = (value: unknown): value is { verifier: string } =>
  typeof value === 'object' &&
  value !== null &&
  'verifier' in value &&
  typeof value.verifier === 'string'

// GitHub out of reach, or refusing the code, is this server's failure to
// sign the person in: reported, and told to the client as one, which can
// then say so and start again.
const readGithubUser = async (
  { environment, url }: Exchange,
  { code, verifier }: { readonly code: string; readonly verifier: string },
): Promise<GithubUser | null> => {
  try {
    return await fetchGithubUser({
      clientId: environment.GITHUB_CLIENT_ID,
      clientSecret: environment.GITHUB_CLIENT_SECRET,
      code,
      redirectUri: toCallbackUrl(url),
      verifier,
    })
  } catch (error) {
    logger.error('GitHub sign-in failed:', error)
    return null
  }
}

// The grant: stored only once GitHub has said who signed in, and only for
// the account the configuration allows.
const completeSignIn = async (
  exchange: Exchange,
  authRequest: AuthRequest,
  proof: { readonly code: string; readonly verifier: string },
): Promise<string> => {
  const { environment, oauth } = exchange
  const user = await readGithubUser(exchange, proof)
  if (user === null) {
    return authorizationErrorRedirect(
      authRequest,
      'server_error',
      'GitHub did not complete the sign-in',
    )
  }
  if (!isAllowedUser(user.id, environment.ALLOWED_GITHUB_USER_ID)) {
    return authorizationErrorRedirect(
      authRequest,
      'access_denied',
      'This GitHub account is not the one this connector was set up for',
    )
  }
  const props: Props = { githubId: user.id, login: user.login }
  const { redirectTo } = await oauth.completeAuthorization({
    metadata: { label: user.login },
    props,
    request: authRequest,
    scope: authRequest.scope,
    userId: String(user.id),
  })
  return redirectTo
}

const finishSignIn = async (exchange: Exchange): Promise<Response> => {
  const { oauth, request, url } = exchange
  // Checks the state against the browser that began, once.
  const upstream = await oauth.finishUpstream(request)
  const code = url.searchParams.get('code')
  if (code === null || !isUpstreamData(upstream.data)) {
    return redirect(
      upstream.headers,
      authorizationErrorRedirect(upstream.request, 'access_denied'),
    )
  }
  return redirect(
    upstream.headers,
    await completeSignIn(exchange, upstream.request, {
      code,
      verifier: upstream.data.verifier,
    }),
  )
}

const route = async (exchange: Exchange): Promise<Response> => {
  const { request, url } = exchange
  if (url.pathname === AUTHORIZE_PATH && request.method === 'GET') {
    return showConsent(exchange)
  }
  if (url.pathname === AUTHORIZE_PATH && request.method === 'POST') {
    return settleConsent(exchange)
  }
  if (url.pathname === CALLBACK_PATH && request.method === 'GET') {
    return finishSignIn(exchange)
  }
  return new Response('Not found', { status: HTTP_NOT_FOUND })
}

// A refusal the client can be told about goes back to it; one that names
// no safe redirect is shown here, escaped.
const toRefusal = (error: AuthorizationError | CimdFetchError): Response => {
  if (error instanceof AuthorizationError && error.redirectTo !== undefined) {
    return Response.redirect(error.redirectTo, HTTP_FOUND)
  }
  return new Response(
    error instanceof AuthorizationError
      ? error.description
      : 'This app could not be verified.',
    {
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      status: HTTP_BAD_REQUEST,
    },
  )
}

/**
 * The handler of everything that is not the MCP endpoint nor one of the
 * OAuth provider's own endpoints: the consent page and the GitHub sign-in.
 */
export const authHandler: ExportedHandler<HandlerEnvironment> = {
  /**
   * Answers a request the OAuth provider did not take itself.
   * @param request - What the browser sent, or was sent back with.
   * @param environment - The Worker's environment, the provider's helpers
   * included.
   * @returns The page, the redirect or the refusal.
   * @throws What a step threw that is no refusal of the provider's: its
   * store out of reach, or a bug.
   */
  fetch: async (request, environment) => {
    try {
      return await route({
        environment,
        oauth: environment.OAUTH_PROVIDER,
        request,
        url: new URL(request.url),
      })
    } catch (error) {
      if (
        error instanceof AuthorizationError ||
        error instanceof CimdFetchError
      ) {
        return toRefusal(error)
      }
      throw error
    }
  },
}
