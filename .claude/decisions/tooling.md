# Tooling and workflows: the record

The dated record behind `.claude/rules/tooling.md`. A rule says what holds
now; an entry here says what was measured, and what was refused, on its
day. When the two disagree, the rule is right and this file is history.

## Commands

- `npm run generate` writes `worker-configuration.d.ts`, the Worker's
  environment and runtime types (`wrangler types`). The file is
  generated and NOT committed: committed, every wrangler bump Dependabot
  proposes would leave it stale, and a commit added to a Dependabot
  branch is what the family's Sonar gate refuses. `prepare` writes it at
  a local install; the CI installs without scripts, so `typecheck`
  writes it itself, and so does `npm test` (`pretest`). The second one
  is for Sonar, whose scan runs in the test job: without the file it
  read the Worker's shell with Node's types, where `Request.formData()`
  is deprecated (undici's advice to servers) and half the shell does not
  resolve. That was the one issue of the first analysis of `main`
  (2026-12-21), and no fault of the code.
- `npm run typecheck` chains three things: `generate`, the main program
  through the native TypeScript 7 compiler by its explicit path (never
  shorten it, the family's reason holds here too), and
  `tsconfig.declarations.json` (below). The lint is typed and reads the
  generated file: in a tree that never ran `generate`, run `typecheck`
  first, as the CI does.
- `npm run lint` / `npm run lint:fix`, `npm run format` /
  `npm run format:fix`.
- `npm test` runs both suites; `npm run test:coverage` the Node suite
  with the coverage bar. Neither leaves the machine.
- `npm run deploy` deploys. Run by hand it is the owner's act (their
  Cloudflare account, a public address): never without their go. A merge
  to `main` deploys as well (`deployment.md`).
  `npm run deploy -- --dry-run --outdir <dir>` builds the production
  bundle and deploys nothing.
- The family's scripts apply as they are:
  `bash node_modules/@olivierzal/configs/scripts/check-lock.sh` and
  `…/check-declarations.sh`.

## Tooling boundary (@olivierzal/configs)

The family's `library` preset, prettier config, `tsconfig/library` base
and `coverageDefaults`, at an exact pin. A Worker is not a published
library, and the preset's own doctrine is that a repository fits one of
the two families through its options: this one does, with the overlays
below. Re-count this ledger whenever `eslint.config.ts` changes.

- `entryPointFiles: ['src/index.ts']`: the runtime loads it by its path.
- Three `wireNamingEntries` on four `wireNamingFiles`: the Worker's
  environment names (UPPER_SNAKE, as wrangler and the OAuth provider
  spell them), the OAuth and RFC 9728 parameters (snake_case), and
  MELCloud Classic's six group-state fields, enumerated.
- `import-x/core-modules: ['cloudflare:workers']`: a module of the
  runtime, with no path on disk, which is what the setting is for.
- `import-x/no-default-export` off on `src/index.ts`: a Worker IS its
  module's default export.
- `no-console` with `allow: ['error']` on `src/logger.ts`: `console` is
  the runtime's only log sink, bound in that one module.
- `package-json/require-types` off on the manifest: a Worker is deployed,
  never imported.

The manifest is named `@olivierzal/melcloud-mcp` because the preset's
fixer scopes a private manifest; the Worker's own name is wrangler's
(`melcloud-mcp`).

**Declaration files.** The program loads two of this repository's:
the generated `worker-configuration.d.ts` and `src/main-module.d.ts`.
`skipLibCheck` silences every diagnostic inside both, and it had: the
generated file names the Worker's module by an import without its
extension, which `nodenext` does not resolve, so `exports` of
`cloudflare:workers` read as `any` in every Worker test, unreported
(found 2026-12-20 by the typed lint, not by the compiler). Hence
`--include-main-module false`, the module's shape stated by hand in
`src/main-module.d.ts`, the real module held to it by
`tests/types/main-module.ts`, and the family's second program,
`tsconfig.declarations.json`, over the two files alone. That program
departs from the main one on three options, each for a reason: `types:
[]`, because Node's types and the runtime's declare the same globals and
cannot be checked together (145 errors, measured); and `module:
preserve` with `moduleResolution: bundler`, because the runtime's types
write `export =` in an ambient module, which `nodenext` refuses in a
package of type `module`. A witness was seen red: an unresolved name in
`src/main-module.d.ts` fails that program.

**Dependencies.** The four runtime dependencies are exact pins. The
lock was built under the family's seven-day cooldown and passes
`check-lock.sh`; its three prereleases come from wrangler's own tree.
`@modelcontextprotocol/server` is used directly (`createMcpHandler`):
Cloudflare's `agents` package was tried and left, for the weight of what
it brings.

**No reference site.** The family's typedoc preset documents what a
package exports, and a Worker exports its handler alone. Measured
2026-12-23 with the libraries' typedoc (0.28.20) over `src/index.ts`:
one symbol, four pages, a documentation coverage of 100 %, and no tool
in it, the three being registered at run time from schemas nothing
exports. The preset as shipped refuses even that run, on
`HandlerEnvironment`, a type the handler names and nothing exports.
Widened to every module (`expand`), it gives seventy to eighty pages of
what nobody imports, still without a tool. What documents the connector
is what a client lists (each tool's description and its two schemas, and
the instructions), the README for whoever deploys it, and the records
for the reasons. None is built: the owner's call.

## Workflows and secrets

Seven workflows are stubs over the family's reusables in
OlivierZal/configs, pinned `@<sha> # vX.Y.Z` at the version of the
`@olivierzal/configs` npm pin (`check-pins.sh` holds the pair): `ci`,
`dependency-review`, `pr-title`, `zizmor`, the three Claude workflows
(`claude`, `claude-code-review`, `claude-issue-triage`), plus the
`dependabot` lane.

What hangs on the three secrets only the owner can set is wired since
2026-12-21:

- Sonar (`SONAR_TOKEN`): `sonar-project.properties` names the project,
  `OlivierZal_melcloud-mcp`, and `ci / Sonar` holds the family's bar on
  it (`check-sonar-gate.sh` of `@olivierzal/configs`: no issue, no
  duplication, full coverage and every hotspot reviewed, on a pull
  request's new code and on the whole of `main`). The coverage bar
  counts what the Node suite runs. The Worker's shell is named in
  `sonar.coverage.exclusions` for the reason `vitest.config.ts` leaves
  it out of `coverage.include`: it runs inside workerd alone, where no
  coverage is collected. The two lists move together, and a new source
  file in neither reads as uncovered at Sonar.
  The token and the properties file hold together, by the family's
  design: the token arms the scan of the coverage leg, which then needs
  a project to send to, and the gate refuses either one without the
  other. The SonarCloud project comes first (imported from GitHub, its
  automatic analysis turned off), then the token, then the file.
- The three Claude workflows (`CLAUDE_CODE_OAUTH_TOKEN`).
- Dependabot's read of the `@olivierzal` packages
  (`MY_GITHUB_PERSONAL_TOKEN`, the Dependabot secret
  `.github/dependabot.yml` names): without it, its npm updates cannot
  resolve the tree.
