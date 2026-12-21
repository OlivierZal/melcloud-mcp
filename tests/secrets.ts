// What the suites hand the connector as its secrets and variables: values
// that open nothing.

/**
 * A 32-byte key in base64, for the session cipher of the suites.
 */
export const TEST_ENCRYPTION_KEY: string = btoa('k'.repeat(32))

/**
 * The bindings of the Worker under test, MELCloud Classic alone
 * configured (`vitest.config.ts`).
 */
export const TEST_BINDINGS: Readonly<Record<string, string>> = {
  ALLOWED_GITHUB_USER_ID: '4242',
  GITHUB_CLIENT_ID: 'github-client-id',
  GITHUB_CLIENT_SECRET: 'github-client-secret',
  MCP_RESOURCE: 'https://melcloud-mcp.example.workers.dev/mcp',
  MELCLOUD_PASSWORD: 'classic-password',
  MELCLOUD_USERNAME: 'someone@example.com',
  SESSION_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
}
