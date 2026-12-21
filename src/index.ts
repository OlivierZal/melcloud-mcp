import { OAuthProvider } from '@cloudflare/workers-oauth-provider'
import { createMcpHandler } from '@modelcontextprotocol/server'
import { env, waitUntil } from 'cloudflare:workers'

import { authHandler } from './auth-handler.ts'
import { type HandlerEnvironment, toMelcloudOptions } from './environment.ts'
import { notifyHomey } from './homey.ts'
import { logger } from './logger.ts'
import { createServer } from './mcp.ts'
import { openMelcloud } from './melcloud/clients.ts'
import { isAllowedUser, isProps } from './props.ts'

const MCP_PATH = '/mcp'

const HTTP_FORBIDDEN = 403

const HTTP_NOT_FOUND = 404

// One handler serves the endpoint and a fresh server answers each request,
// so nothing outlives a call but what the session store wrote, and the
// notice a write leaves Homey, which the runtime lets finish after the
// answer.
const mcpHandler = createMcpHandler(() =>
  createServer(
    async (abortSignal) => openMelcloud(toMelcloudOptions(env), abortSignal),
    () => {
      waitUntil(notifyHomey(env.HOMEY_WEBHOOK_URL, logger))
    },
  ),
)

// What the OAuth provider hands a request that carries a valid token.
const apiHandler = {
  /**
   * Serves the MCP endpoint to the one account the configuration allows.
   * The allow-list is checked here too: a grant issued before the
   * configuration changed stops working.
   * @param request - The request, its token already verified.
   * @param environment - The Worker's environment.
   * @param context - What the provider read from the grant behind the
   * token.
   * @returns The MCP answer, or a refusal.
   */
  fetch: async (
    request: Request,
    environment: HandlerEnvironment,
    context: ExecutionContext,
  ): Promise<Response> => {
    const { props } = context
    if (
      !isProps(props) ||
      !isAllowedUser(props.githubId, environment.ALLOWED_GITHUB_USER_ID)
    ) {
      return new Response('Forbidden', { status: HTTP_FORBIDDEN })
    }
    const { pathname } = new URL(request.url)
    return pathname === MCP_PATH
      ? mcpHandler.fetch(request)
      : new Response('Not found', { status: HTTP_NOT_FOUND })
  },
}

/**
 * The Worker: an OAuth 2.1 authorization server in front of one resource,
 * the MCP endpoint. The provider answers the discovery, registration and
 * token endpoints itself, hands a request with a valid token to the MCP
 * handler, and everything else (the consent page, the GitHub sign-in) to
 * the sign-in handler.
 */
const worker: OAuthProvider<HandlerEnvironment> =
  new OAuthProvider<HandlerEnvironment>({
    apiHandler,
    apiRoute: MCP_PATH,
    authorizeEndpoint: '/authorize',
    // Claude's own client identity (CIMD), with dynamic registration as the
    // fallback it documents.
    clientIdMetadataDocumentEnabled: true,
    clientRegistrationEndpoint: '/register',
    defaultHandler: authHandler,
    // The resource a token is bound to: the connector's URL as it is typed
    // into Claude.
    resourceMetadata: { resource: env.MCP_RESOURCE, resource_name: 'MELCloud' },
    tokenEndpoint: '/token',
  })

export default worker
