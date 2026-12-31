---
paths:
  - '/package.json'
  - '/package-lock.json'
  - '/.nvmrc'
  - '/tsconfig*.json'
  - '/eslint.config.ts'
  - 'src/main-module.d.ts'
  - 'tests/types/**'
  - '.github/**'
---

# Tooling and workflows

The record is `.claude/decisions/tooling.md`.

- `worker-configuration.d.ts` is generated and never committed: every bump
  of wrangler would leave it stale on a Dependabot branch, which the Sonar
  gate refuses to see edited. `typecheck` and `npm test` write it.
- `skipLibCheck` silences this repository's own `.d.ts` files, so
  `tsconfig.declarations.json` checks them apart, and `typecheck` chains
  it. `src/main-module.d.ts` states the Worker's module by hand;
  `tests/types/main-module.ts` holds the real one to it.
- The lint is the family's `library` preset with the overlays the record
  counts. Count them again when `eslint.config.ts` changes.
- The runtime dependencies are exact pins.
- `.nvmrc` is the Node to develop on, `26`, decided in configs for the
  family, and the Node Cloudflare builds with: the record is in
  `.claude/decisions/deployment.md`.
- No reference site: a Worker exports its handler alone. What documents the
  connector is what a client lists, and the README.
- The workflows are stubs over configs' reusables. The npm pin and every
  `uses:` ref carry one version and move in the same commit.
