# CLAUDE.md

A remote MCP server that gives Claude three tools over the air-to-air
units of MELCloud Classic and MELCloud Home, built on
`@olivierzal/melcloud-api`. It is one Cloudflare Worker: an OAuth 2.1
server in front of one resource, the MCP endpoint. Private and for one
person: its owner deploys it on their own account, and one GitHub account
may sign in. It exists for a Claude widget, which holds no credential.

ESM only, `erasableSyntaxOnly`.

**A merge to `main` is a deployment**: Cloudflare builds and publishes
each push, with the owner's MELCloud credentials beside it. The required
checks are the last word before production.

## Commands

Run the full suite before any push. Read the exit codes: never judge a
check through `tail` or `grep`.

- `npm run typecheck`: writes `worker-configuration.d.ts` first, which the
  typed lint reads. In a fresh tree, run it before the lint.
- `npm run lint`, `npm run lint:fix`
- `npm run format`, `npm run format:fix`: Prettier, which ESLint does not
  cover.
- `npm test`: both suites, on Node and inside workerd.
- `npm run test:coverage`: the Node suite, 100 % on the four axes.
- `npm run dev`: a local Worker, with its own environment and local
  stores.
- `npm run deploy -- --dry-run --outdir <dir>`: the production bundle,
  deployed nowhere.
- One suite: `npx vitest run --project unit tests/unit/targets.test.ts`.

`npm run deploy` publishes to the owner's account. Never run it without
their go.

The scripts name the compiler by its path,
`node ./node_modules/@typescript/native/bin/tsc`. Never shorten it to
`tsc`: two installed packages declare that bin, and the path says which
one is meant.

## Always

- The MELCloud passwords exist as Worker secrets and nowhere else: not in
  a store, a log, a fixture or an answer. What is stored is session
  material, encrypted.
- A log line names a unit by its type and id, never by a name a person
  typed, and never holds the Homey address.
- An investigation against the real services reads, prints no name, and is
  never a test. A write to a real unit takes the owner's go.
- State no fact about MELCloud, Cloudflare or a Claude client without what
  it rests on: a dated measurement, their documentation, or "not
  verified".
- A defect of the MELCloud client is fixed in `melcloud-api`, never worked
  around here.
- README.md speaks to the person who deploys the connector: what it gives,
  what it takes, the steps. How it is built, and why, goes under
  `.claude/`; the workflow, in CONTRIBUTING.md.
- No version is cut: `0.1.0` is a constant, and what is released is
  `main`.

## Process

- `main` takes pull requests only, squashed. The title is the commit that
  lands, so it follows Conventional Commits.
- A change updates its companion docs in the same pull request: README.md,
  CONTRIBUTING.md, SECURITY.md and the doctrine files below.
- After a push, follow the pipelines to their end and act on the result:
  rerun an infrastructure failure, fix a real one.
- Every review thread, Copilot's or a person's, ends resolved: a code
  change when the point holds, a reasoned reply when it does not. Check a
  claim against its source before acting on it either way.
- Merge by hand, on the final head, once every check is green, Sonar
  shows no open issue and no duplicated line, on the new code and on the
  whole project alike, and every thread is settled. Never arm auto-merge
  on an authored pull request: only the Dependabot lane does.
- A rule about lint, tsconfig or the shared workflows changes in
  `@olivierzal/configs` and arrives here as a reviewed pin bump.

## Where the rest lives

`.claude/rules/` holds the rules of one area each. A file there loads by
itself when a file its `paths` name is read. Read it yourself before
planning or reviewing a change in its area.

- `accounts.md`: sessions, sign-ins, the budget of a call.
- `tools.md`: zones, inputs, answers, hints, the write.
- `homey.md`: the notice that follows a write.
- `sign-in.md`: who gets in, and the consent page.
- `deployment.md`: `wrangler.jsonc`, secrets, logs, limits.
- `tests.md`: the two suites and their stand-in for MELCloud.
- `tooling.md`: the generated types, the overlays, the workflows.

`.claude/decisions/` is the dated record behind them, under the same
names, with `process.md` for this file. Nothing loads it: read the entry
before questioning or changing the rule it stands behind.

A change to a rule edits its line in `.claude/rules/` and adds its dated
entry to the record, in the same pull request. This file keeps what every
session needs, under 200 lines.
