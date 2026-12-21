// What the suites hand the connector as its secrets and variables: values
// that open nothing.

/**
 * A 32-byte key in base64, for the session cipher of the suites.
 */
export const TEST_ENCRYPTION_KEY: string = btoa('k'.repeat(32))

/**
 * The address of the Homey Flow the Worker under test tells of a write: a
 * Homey id and an event name, as the owner's would be.
 */
export const TEST_HOMEY_WEBHOOK_URL =
  'https://webhook.homey.example/homey-id-0123/melcloud-event-4567'

/**
 * The bindings of the Worker under test, MELCloud Classic alone
 * configured (`vitest.config.ts`).
 */
export const TEST_BINDINGS: Readonly<Record<string, string>> = {
  ALLOWED_GITHUB_USER_ID: '4242',
  GITHUB_CLIENT_ID: 'github-client-id',
  GITHUB_CLIENT_SECRET: 'github-client-secret',
  HOMEY_WEBHOOK_URL: TEST_HOMEY_WEBHOOK_URL,
  MCP_RESOURCE: 'https://melcloud-mcp.example.workers.dev/mcp',
  MELCLOUD_PASSWORD: 'classic-password',
  MELCLOUD_USERNAME: 'someone@example.com',
  SESSION_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
}
