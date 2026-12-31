# The deployment: the record

The dated record behind `.claude/rules/deployment.md`. A rule says what holds
now; an entry here says what was measured, and what was refused, on its
day. When the two disagree, the rule is right and this file is history.

## The configuration

**A deployment needs no file edited.** The repository is public and the
same for everyone, so `wrangler.jsonc` names nothing of the account it is
deployed to. Everything a deployment sets is a Worker secret, the two
values that are not confidential included (`MCP_RESOURCE`,
`ALLOWED_GITHUB_USER_ID`): `secrets.required` lists them, so a deploy is
refused while one is missing and their types are generated. The two KV
bindings carry no id: wrangler creates each namespace at the first deploy
and finds it again afterwards (its automatic provisioning, on by default
in 4.173). Seen since on the deployed Worker: the build Cloudflare ran on
2026-12-22, from the committed file, kept the two stores the first
deployment had created. One thing wrangler does on its own (second
review, read in 4.173.1, `writeProvisionedIdsToConfig`): after a first
deploy from a terminal it writes the two ids INTO `wrangler.jsonc`,
re-indented, which it skips in CI or without a TTY. No flag turns it off
for a deploy. The change is the deployer's to keep or to discard, later
deploys finding the stores either way, and the README says so rather than
promise a file nobody touches. A Worker deleted without its two
namespaces leaves them behind, and a fresh deploy then stops on names
that exist: the README's teardown names them.

**One address.** Left unstated, wrangler turns on a preview address for
every version uploaded (`preview_urls`, a warning at the first deploy),
each running with the deployment's secrets: a version replaced since, a
defect included, stayed reachable at its own address. `wrangler.jsonc`
states `preview_urls: false`, and `workers_dev: true` beside it, the
connector's address being its `workers.dev` one; the warning is gone with
them.

**`npm run dev` runs its own environment.** Once a config defines
`secrets`, wrangler hands a local Worker the names declared there and
no other (second review, reproduced with wrangler's own loader): the
MELCloud credentials, which a deployment may leave out and which are
therefore NOT required at the top level, never reached a local Worker,
whose accounts read `not_configured`. They are declared in `env.dev`,
where a missing name is a warning and nothing is deployed, and the
`dev` script runs that environment. It also gives the generated
`Cloudflare.Env` its five optional names (a name some environments
declare is optional there), which `src/environment.ts` used to add by
hand.

**`MCP_RESOURCE` must be the deployed address, exactly.** Access tokens
are bound to it. Measured under `wrangler dev` (2026-12-21): a request
to another host than the configured one gets a `401` with no
`resource_metadata` pointer and a `404` on the metadata document, so a
client cannot even start. A custom domain takes a new `MCP_RESOURCE` and
a new callback URL at GitHub, nothing else: the provider's other
endpoints answer on whatever host reaches the Worker.

## Logs, cost and limits

**Logs keep failures only.** `src/logger.ts` binds the SDK's `error`
lines, and the connector's own, to `console.error` (Workers Logs) and
drops the SDK's `log` lines. A line names a unit by type and id, never
by a name a person typed. Known noise, measured 2026-12-21: the SDK
reports a unit that stopped communicating once per client, and a client
lives one call, so each call logs one line per silent unit. They are
true, and left as they are.

**The Workers Free plan does not hold a call.** Measured 2026-12-21 on
the owner's two accounts, read-only, under Node 22.23 on an
Apple-silicon laptop: a call that resumes its sessions spends 25 to 89 ms
of CPU opening the accounts (two listings validated by the SDK) and 5 to
14 ms on a group read; the first call, which signs in, 320 to 450 ms.
The free plan allows 10 ms per request. The same call takes about 250 ms
of wall time to open and 130 to 420 ms per read (2 to 2.5 s when it
signs in). Those reads asked MELCloud for its group: since 2026-12-22
none does (`tools.md`), and a read is the opening alone. The production bundle
is 2.4 MiB, 504 KiB compressed.

**A call's CPU time is bounded.** Measured on the deployed Worker
(2026-12-22, Cloudflare's own count of every invocation since the first
deployment, each account's sign-ins among them): a median of 27 ms,
106 ms at the ninety-ninth percentile, 139 ms at most. That is the
laptop's figure for a call that resumes its sessions, and no call came
near what it measured for one that signs in. The runtime allows thirty
seconds of CPU by default, which is what a fault that runs away would be
billed at every call. `wrangler.jsonc` sets two seconds
(`limits.cpu_ms`), fourteen times the most a call was seen to take.
Cloudflare lets a call that passes the limit once in a while through and
ends those that keep passing it (its error 1102): a widget then keeps
what it last read. The limit needs the Workers Paid plan, which the
connector needs anyway, and applies to a deployment alone, never under
`npm run dev`. The subrequests are left at the plan's own limit: a
MELCloud Home zone is written one request per unit, so a limit of the
connector's would follow the size of a house.

## The first deployment

**Verified by the first deployment (2026-12-21, the owner's, from `main`
on melcloud-api 62.4.1).** The first deploy created the two KV
namespaces, and wrangler wrote their ids into `wrangler.jsonc` of the
clone it ran from, as foreseen. Cloudflare evaluates the module at upload
with the secrets bound: while `MCP_RESOURCE` held a value that was no
`https` address, the upload was refused (error 10021, the OAuth
provider's own `resourceMetadata.resource` check), so a deployment with
that value cannot go live; the Worker started in 173 ms. The discovery
documents answer on the deployed host:
`/.well-known/oauth-protected-resource/mcp` names the resource
`MCP_RESOURCE` gives, `/.well-known/oauth-authorization-server` names
this host for its three endpoints with PKCE (`S256`), and `/mcp` without
a token answers `401` with its `resource_metadata` pointer. Claude added
the connector, its GitHub sign-in went through, and a widget used the
three tools, a write included. Read from outside with no credential, and
from the owner's report. The first deployment built by Cloudflare
(2026-12-22, `main` at 5022251) went live the same way: same stores, the
ten secrets kept, the three answers above unchanged.

**Not verified yet:** MELCloud Home's sign-in from Cloudflare's addresses
(it runs on the runtime, in `tests/worker/home.test.ts`, against a
stand-in: whether AWS Cognito treats those addresses differently is not
known; if it refuses them the account reads `signed_out` and MELCloud
Classic is still served); calls that land on different isolates at once
(the place of the one that signs in is not shared, KV has no
compare-and-swap, the last writer wins, and a write that fails is
logged); that a read of the store right after a write in the same isolate
returns what was written, which is what a call that waited for a sign-in
resumes (the local store is consistent, KV is cached); what KV's limit of
one write a second on a key does to calls that store a session in the
same second; whether MELCloud Home's refresh tokens can be used once
only, in which case calls that renew side by side leave one renewal
standing and the others refused at their next call, a sign-in then
(fourth review, a suspicion: the stand-in renews any number of times).

## A merge is a deployment

**A merge to `main` is a deployment**, since 2026-12-22 and on the
owner's decision. Cloudflare's Workers Builds is connected to the
repository: at each push to `main` it runs `npm ci`, then
`npm run deploy`. Dependabot's auto-merged updates go live the same way,
with nobody watching, so the required checks are the last word before
production, and a fault they miss is undone by a revert, merged, or by
the dashboard's rollback. Its own check, `Workers Builds: melcloud-mcp`,
reports after the merge and is not a required one.

Its settings are in the owner's dashboard and in no file: the build
secret `NODE_AUTH_TOKEN`, a classic GitHub token with `read:packages`
alone, for the packages of the family (GitHub Packages serves none
without a token: `npm ci` ends in `E401`, and every build failed until it
was there); the deploy command `npm run deploy`, the default one leaving
the environment unsaid; preview builds off, a preview being given none of
the Worker's settings while the CI judges every pull request. The token
has no expiration date (the owner's choice, 2026-12-22: it reads packages
and does nothing else), and GitHub removes one that has not served for a
year. So a build that fails at the install on an unchanged lock is the
token, first. The connector already live is not concerned.

One setting of the build is in a file: Cloudflare installs the Node
`.nvmrc` names (its documentation; the build of 2026-12-30 says it in its
log, `nodejs@22.23.0` with `npm@10.9.2`). The file moved from 22.23.0 to 26
on 2026-12-31, with the family: it is the Node to develop on, and the
record of configs on dependencies has the reasons. Tried that day outside
Cloudflare, on Node 26.15.1 with that npm: `npm ci`, then
`npm run deploy -- --dry-run`, both green, and the bundle is the same to
the byte as on 22.24.0. Not seen yet: Cloudflare's own build on Node 26.
