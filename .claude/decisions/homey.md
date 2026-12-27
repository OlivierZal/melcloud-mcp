# The notice to Homey: the record

The dated record behind `.claude/rules/homey.md`. A rule says what holds
now; an entry here says what was measured, and what was refused, on its
day. When the two disagree, the rule is right and this file is history.

**Homey is told of a write, and reads MELCloud itself.** The owner's
go, 2026-12-21, for a change made from the widget to show in the Homey
app within seconds: it reached the app at its next sync, a minute on
MELCloud Home and five on MELCloud Classic by the app's defaults. When
`HOMEY_WEBHOOK_URL` is set, each write sent to MELCloud is followed by
ONE GET to that address, a Homey Logic webhook
(`https://webhook.homey.app/<Homey id>/<event>`), whose Flow runs
com.melcloud's card "Refresh from MELCloud": the app waits out the time
MELCloud takes to apply a write (three seconds, its own record says why),
then reads MELCloud as its own sync does. The notice carries nothing, no
zone and no value, so it is no read around the write: it is the app's
sync brought forward, and what Homey then shows is MELCloud's.

It follows a write whatever MELCloud answered (`group.ts` calls back once
the write is over). The first draft told Homey of a write that succeeded
alone, and a merged house one account of which refused the change kept
it on the other with Homey not told (review, reproduced); a MELCloud Home
zone, written one request per unit, may keep a part the same way. A
needless refresh costs one listing. A read, a zone out of reach and a
change the tool refuses before sending tell Homey nothing. Known, left as
it is: a single unit that already holds the values is sent nothing by the
SDK, and Homey is told all the same. The suites hold each of these: a
read that told Homey, a refused write that did not and a notice not
handed to the runtime were each seen red.

The GET leaves at once, inside the call, and the runtime lets it finish
after the answer (`waitUntil`), within five seconds, never retried: a
notice lost costs the wait for that sync, nothing else. The address is
the capability: Homey's webhooks have no authentication, so whoever knows
the Homey id and the event name can start the Flow, which refreshes and
does nothing more. It is a secret, never a var, called over https alone
with no redirect followed, and no line names it, a failure's message
included, which may hold it: a failure is written by its status or its
error's name. Cloudflare's traces would: they record each outbound
request with its whole address (`url.full`, measured on workerd in the
review), and Cloudflare announces that a later compatibility date will
turn them on with the logs. `wrangler.jsonc` keeps them off by name. A
misspelled event is no failure: Homey's relay answers 200 to an event no
Flow listens to and 404 to an unknown Homey alone (measured 2026-12-22),
so the README has the Flow itself looked at. Optional like the MELCloud
credentials, the address is declared in `env.dev` alone, and a deployment
without it tells nobody. Two other ways were weighed and left: a webhook
of the app's own (Homey's cloud webhooks, `homey.cloud.createWebhook`),
which builds an id and a secret into every build of the app and has every
user's Homey listen for what one owner uses; and a Homey API key held
here, able to drive every device of the Homey, where one Flow suffices.
