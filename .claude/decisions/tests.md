# Tests: the record

The dated record behind `.claude/rules/tests.md`. A rule says what holds
now; an entry here says what was measured, and what was refused, on its
day. When the two disagree, the rule is right and this file is history.

Two vitest projects (`vitest.config.ts`).

- `unit` runs on Node and holds the family's 100 % bar over
  `src/melcloud/**`, `src/github.ts`, `src/homey.ts` and `src/props.ts`. The MELCloud
  layer is exercised through the REAL SDK over a stand-in for both
  services at the level of `fetch` (`tests/wire.ts`): a mock of the SDK
  would prove nothing of what the SDK does with these calls. The
  stand-in holds units and a building that are NOT air-to-air, refuses a
  request whose signal has fired as `fetch` does, ends a silent one on
  the signal's own reason, and can fail a listing, stay silent, answer
  late (so that calls overlap, an answer given up meanwhile ending as
  `fetch` ends it), list a second house whose MELCloud Home ids hold
  underscores, answer a building the SDK refuses, list a house with a
  floor and areas, hold a unit gone silent or one of each account listed
  without some of its values, refuse a context key that ended, end a
  MELCloud Home sign-in on a page it cannot serve, or have its store
  fail, write
  slowly or leave one read unanswered: what the outage suite
  (`tests/unit/outages.test.ts`) stands on. A test can also answer ahead
  of it (`interceptWire`): one request held back until the test lets it
  go, refused, or never answered.
- `worker` runs inside workerd, the runtime the connector is deployed
  on: the OAuth flow end to end (registration, consent, a stand-in for
  GitHub, the token, then the tools), MELCloud Home's sign-in hop by
  hop, and what the SDK asks of its runtime (timers). The Worker's shell
  (`index.ts`, `auth-handler.ts`, `mcp.ts`, `environment.ts`,
  `logger.ts`) is covered there by behaviour and is outside the coverage
  bar: the family's v8 coverage does not run inside workerd. Its KV is
  shared by the tests of a file: an assertion on what is stored names
  its own keys.

The suites' secrets (`tests/secrets.ts`) open nothing. A probe against
the real services is an investigation, never a test: it runs with
`node --env-file=<the SDK's .env>`, reads only, and prints no name.

The first independent review (2026-12-21, two readers, fourteen
findings, one of them high) is where the outage budget, the readiness
rule, the session binding, `requested`, the listed-zone rule and the
consent verdict come from. Each was reproduced by a test seen red before
its fix.

The second one (same day, one reader, on the fixes of the first: eight
findings, none high) is where the listing required of MELCloud Home,
the account named when a zone is out of reach, the turns, the `dev`
environment and the refusal of a consent posted with no form come from,
with the corrections to what the README promised of pauses and of
`wrangler.jsonc`. It also named three changes the suite let through
(any merged house taken for the one asked, a Home id cut at an
underscore, an unlisted Home read as served): each now turns a test
red. What it could not break is as much a result: the eleven ways a
Classic account opens, the budget of one account invisible to the
other, the session binding, the consent bound to its browser.

The third one (same day, one reader, on the fixes of the second: eight
findings, three of them medium) is where the two-step opening, the
budget that stops when an account has answered, the client let go when
it is not served, the id read before its account and the account left
out of the connector come from, with the measure of the runtime under
the deployment's flags, `--env=""` in the commands the README gives and
what `CONTRIBUTING.md` says leaves the machine. It named what the suite
did not hold: a second write when a call ends, a failed write never
retried, a MELCloud Home building id cut at an underscore, an account
with no home, two lines of the turns. Each now turns a test red, or went
with the turns. Its stand-in remarks are fixed in
`tests/wire.ts`: a delayed answer no longer outlives the signal that
gave it up. What it could not break: calls that each get their turn in
time, the bounded wait, a store that fails for one call of four, the
consent form.

The fourth one (same day, one reader, on the opening the third had led
to: six findings, one of them high) is where the pause after a sign-in
that does not serve, the opening that ends with its budget, the writes a
store counts and the credentials kept to the sign-in step come from. Its
remark on the suite is acted on: a test that rested on 300 ms of wall
time (calls open while a stored pause ends) failed on a machine held up
100 ms at a time, and now counts the timers left armed instead of
waiting; the suite holds with the event loop held up 120 ms at a time.
MELCloud Home's sign-ins are counted in the bursts, where only MELCloud
Classic's were. What it could not break: one sign-in in flight over 120
random bursts, the session binding, 17 failures logged with no password,
e-mail, token or name, no timer left after a call, 33 zone ids over six
states of the accounts. The fifth one (same day, one reader, on
melcloud-api 63.0.0 and the fourth's fix; eight findings, none high on
the connector as deployed) is where the SDK's renewal pause and refusal
rule come from, with the pause left to a sign-in alone here. Two low
findings are left as they are, each with its reason (the place of a slow
call and the wait on arrival, `accounts.md`). The sixth one (2026-12-22, one
reader, on the zone read off its units; six findings, none high) is where
MELCloud Home's flag, the units taken from the SDK's zone, the values told
as missing, the open answers and the house with floors of the stand-in
come from. What it could not break: 42 zone ids over nine states of the
accounts, resolved, read and written as before.
