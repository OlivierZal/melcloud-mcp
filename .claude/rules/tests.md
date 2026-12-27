---
paths:
  - 'tests/**'
  - '/vitest.config.ts'
  - '/sonar-project.properties'
---

# Tests

The record is `.claude/decisions/tests.md`.

- `unit` runs on Node and holds the coverage bar over `src/melcloud/`,
  `github.ts`, `homey.ts` and `props.ts`. `worker` runs inside workerd and
  covers the shell by behaviour, where no coverage is collected.
- `coverage.include` in `vitest.config.ts` and `sonar.coverage.exclusions`
  are two halves of one list: a new source file goes into one of them.
- The MELCloud layer runs through the real SDK, over a stand-in at the
  level of `fetch` (`tests/wire.ts`). Never mock the SDK: a mock proves
  nothing of what it does with these calls.
- The stand-in behaves as `fetch` does: it refuses a request whose signal
  has fired, and listens to the signal while it waits.
- The tests of a `worker` file share one store: name your own keys.
- `tests/secrets.ts` opens nothing.
- A fix comes with a test that was seen red without it.
