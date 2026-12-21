import type { OAuthHelpers } from '@cloudflare/workers-oauth-provider'

import { logger } from './logger.ts'
import { type MelcloudOptions, toCredentials } from './melcloud/clients.ts'

// The Worker's environment: what `wrangler types` derives from
// `wrangler.jsonc`, and the MELCloud credentials it cannot know. They are
// secrets an account can do without (an account left out is not opened),
// which no configuration lists.
interface WorkerEnvironment extends Cloudflare.Env {
  readonly MELCLOUD_HOME_PASSWORD?: string
  readonly MELCLOUD_HOME_USERNAME?: string
  readonly MELCLOUD_PASSWORD?: string
  readonly MELCLOUD_USERNAME?: string
}

/**
 * The environment as the OAuth provider hands it to its handlers: its own
 * helpers added.
 */
export interface HandlerEnvironment extends WorkerEnvironment {
  readonly OAUTH_PROVIDER: OAuthHelpers
}

// What one account may spend opening, out of the twelve seconds a call is
// given (`src/mcp.ts`): a sign-in and a listing took two seconds when
// measured, and the other account, then the tool's own request, need the
// rest.
const OPEN_TIMEOUT_MS = 6000

/**
 * What opening the MELCloud accounts takes, read off the environment.
 * @param environment - The Worker's environment.
 * @returns The accounts whose two secrets are set, and what serves them.
 */
export const toMelcloudOptions = (
  environment: WorkerEnvironment,
): MelcloudOptions => ({
  classic: toCredentials(
    environment.MELCLOUD_USERNAME,
    environment.MELCLOUD_PASSWORD,
  ),
  encryptionKey: environment.SESSION_ENCRYPTION_KEY,
  home: toCredentials(
    environment.MELCLOUD_HOME_USERNAME,
    environment.MELCLOUD_HOME_PASSWORD,
  ),
  logger,
  openTimeoutMs: OPEN_TIMEOUT_MS,
  store: environment.SESSION_KV,
})
