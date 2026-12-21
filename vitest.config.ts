import { cloudflareTest } from '@cloudflare/vitest-plugin'
import { coverageDefaults } from '@olivierzal/configs/vitest-coverage'
import { type ViteUserConfig, defineConfig } from 'vitest/config'

import { TEST_BINDINGS } from './tests/secrets.ts'

// Two suites. `unit` runs on Node and holds the coverage bar: the MELCloud
// logic, exercised through the real SDK over a stand-in wire. `worker`
// runs inside workerd, the runtime the connector is deployed on: the OAuth
// flow end to end, and the SDK on that runtime.
const config: ViteUserConfig = defineConfig({
  test: {
    coverage: {
      ...coverageDefaults,
      include: [
        'src/melcloud/**/*.ts',
        'src/github.ts',
        'src/homey.ts',
        'src/props.ts',
      ],
    },
    projects: [
      { test: { include: ['tests/unit/**/*.test.ts'], name: 'unit' } },
      {
        plugins: [
          cloudflareTest({
            miniflare: { bindings: TEST_BINDINGS },
            wrangler: { configPath: './wrangler.jsonc' },
          }),
        ],
        test: { include: ['tests/worker/**/*.test.ts'], name: 'worker' },
      },
    ],
  },
})

export default config
