# Contributing

Thanks for considering a contribution. This document describes the local
workflow expected before opening a pull request.

## Prerequisites

- Node.js from [`.nvmrc`](.nvmrc), currently `22.23.0` (`nvm use` /
  `fnm use` pick it up)
- npm 10+
- A GitHub personal access token with the `read:packages` scope, exported
  as `NODE_AUTH_TOKEN`: [`.npmrc`](.npmrc) reads that variable to fetch
  the `@olivierzal` packages

## Setup

```sh title="setup"
git clone https://github.com/OlivierZal/melcloud-mcp.git
cd melcloud-mcp
npm ci
```

The install generates `worker-configuration.d.ts`, the Worker's
environment and runtime types. `npm run generate` writes it again after a
change to `wrangler.jsonc`.

## Local checks

Run the same suite CI runs on every pull request:

```sh title="checks"
npm run typecheck       # generated types, then the two TypeScript programs
npm run lint            # ESLint with the shared library preset
npm run format          # prettier --check (npm run format:fix to write)
npm test                # both suites: Node, and the Workers runtime
npm run test:coverage   # the Node suite with coverage (must remain at 100%)
```

No check signs in anywhere or reaches MELCloud or GitHub: the suites run
the real MELCloud client over a stand-in for the services, and the
Worker inside the Workers runtime on your machine. What does leave it
is wrangler's own, when the types are generated: it starts that runtime,
which asks Cloudflare once for the description of a request (`cf.json`);
it asks the npm registry whether a newer wrangler exists; and it reports
its usage to Cloudflare unless you turned that off
(`npx wrangler telemetry disable`).

## Running it locally

`npm run dev` serves the Worker on `http://localhost:8788`, from the
`dev` environment of `wrangler.jsonc`: copy `.dev.vars.example` to
`.dev.vars`, which is never committed, and fill it in. It needs a GitHub
OAuth app of its own, whose callback is
`http://localhost:8788/callback`.

## Coverage

Branches, functions, lines and statements are all enforced at **100%**
over the MELCloud layer in [`vitest.config.ts`](vitest.config.ts). New
code must arrive with the tests that keep those thresholds green, and a
fix with the test that fails without it.

## Pull requests

- Conventional Commits PR title (it becomes the squashed commit).
- CI must be green; review threads resolved.
- A change to who is let in, to what is stored or to what is logged is a
  security change: treat it with the care `SECURITY.md` describes, and
  read `CLAUDE.md` and the files of `.claude/` it names, which hold the
  decisions and their reasons.
