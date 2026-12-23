# CLAUDE.md

A remote MCP server that gives Claude three tools over the air-to-air
groups of MELCloud Classic and MELCloud Home, built on
`@olivierzal/melcloud-api`. It is ONE Cloudflare Worker: an OAuth 2.1
authorization server (`@cloudflare/workers-oauth-provider`) in front of
one resource, the MCP endpoint (`@modelcontextprotocol/server`). Private
and single-tenant: its owner deploys it on their own Cloudflare account,
and one GitHub account may sign in. ESM only, `erasableSyntaxOnly`.

The README speaks to the person who DEPLOYS the connector: what it gives,
what it takes, the steps. It never explains how the connector is built or
why (owner's rule, 2026-11-22, as in the family's other repositories):
the reasons are this file's.

Its badges are the libraries' row less two: no `GitHub release`, nothing
being released here (a deployment is `main` itself, Process, below), and
no `Docs coverage`, no reference site being built (Tooling boundary,
below). The License and Node targets are relative, as in the apps: what
makes the libraries' absolute is the reference site that republishes
their README. No Cloudflare badge stands beside them, the owner's
condition being that it be the practice (2026-12-23). Cloudflare offers
no status badge for Workers Builds, which report to GitHub as a check and
nothing else. Its Deploy to Cloudflare button copies the repository and
asks for the Worker's secrets alone (its documentation, not tried): the
copy's first build would stop at the install, for want of the token the
family's packages take (Process, below), and Cloudflare's own remote MCP
demo behind a GitHub sign-in carries none.

It exists for a Claude widget (the iPhone twin of com.melcloud's
air-to-air group widget): a widget holds no credential and reaches the
outside through one connector, so MELCloud is reached through this one.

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
  to `main` deploys as well (Process, below).
  `npm run deploy -- --dry-run --outdir <dir>` builds the production
  bundle and deploys nothing.
- The family's scripts apply as they are:
  `bash node_modules/@olivierzal/configs/scripts/check-lock.sh` and
  `…/check-declarations.sh`.

## How a call runs

`src/index.ts` is the Worker. The OAuth provider answers discovery,
registration and the token endpoint itself; a request to `/mcp` with a
valid token goes to the MCP handler, everything else to
`src/auth-handler.ts` (the consent page, then the GitHub sign-in).

A tool call (`src/mcp.ts`) opens both MELCloud accounts
(`src/melcloud/clients.ts`), answers, and closes them whatever happened:

1. Each account opens in two steps at most (below). Its session is read
   from KV and decrypted (`session-store.ts`) and the SDK's `create()`
   RESUMES it, handed no credentials, then lists the account's units
   once. Only when that leaves the account unserved, with time left on
   its budget, does a second client sign in from the Worker's secrets,
   one call at a time in the isolate. What a step changed in the session
   is written back at once.
2. The tool reads or writes through the SDK's facades (`targets.ts`
   resolves a zone id to the `AtaGroup` a write goes to and to the units
   a read is made of, `group.ts` reads and writes them, `vocabulary.ts`
   translates names and wire numbers). A read asks MELCloud nothing more
   than the listing. A write is then told to Homey, whatever came of it,
   when its address is set (`src/homey.ts`, below): the notice leaves at
   once, and the runtime lets it finish after the answer.
3. `close()` disposes the clients and writes a session back only when the
   tool's own requests changed it since.

Nothing a call needs outlives it but the two KV entries. That is by
design, not a shortcut: an isolate can be cold on every call, so no
MELCloud state is kept in memory, no periodic sync is armed
(`syncIntervalMinutes: false`), and the registry is listed fresh each
time. The one thing an isolate remembers is which of its calls is
signing in to an account, which a cold isolate has no need of.

## Decisions, and what was measured

**Credentials are secrets, sessions are tokens.** The MELCloud usernames
and passwords exist only as Worker secrets. The SDK asks its setting
manager for them and writes them back: `SessionStore` serves them from
the secrets and DROPS what the SDK writes of them, so the KV entries
(`melcloud:classic`, `melcloud:home`) hold session material only
(a context key, tokens, an expiry, a sign-in pause), encrypted with
AES-256-GCM under `SESSION_ENCRYPTION_KEY`.

**A stored session is bound to its key and to its credentials.** Both
are the cipher's additional authenticated data, stored nowhere. Under
other credentials an entry reads as no session, never as an error. That
is what makes a changed secret take effect at the next call: without it
(found by review, reproduced), new credentials kept resuming the FORMER
account's session, and a corrected password was not even tried while the
SDK's sign-in pause, stored with the session, ran its course (15
minutes, 2 hours after MELCloud's throttle). Under unchanged credentials
that pause is kept, on purpose: it is what keeps a refused pair from
locking the account. Rotating the encryption key costs one sign-in.

**An account is served when it is signed in AND listed.** `signed_in` is
that; `signed_out` is every other outcome for a configured account (the
sign-in refused or throttled, MELCloud not answering in time, the store
not answering); `not_configured` is an account whose two secrets are
missing or empty. MELCloud Classic needs the second half stated: its
client reads authenticated as soon as it holds a context key, over a
listing that failed, so the account would read signed in with no zone,
and a zone id would be answered "no such zone" where the truth is that
MELCloud did not answer. The listing's success is read off the SDK's
`onSyncComplete`, which a failed listing never fires. MELCloud Home needs
it as much (second review, reproduced): its client reads authenticated on
the session it holds, before any listing (melcloud-api 63.0.0; once
`/context` had named who is signed in, until then), and the buildings
beside that name may be ones the SDK refuses (a building answered with no
timezone lists nothing), so the account read signed in with no zone. An
account with no home fires the event too, and is served with nothing to
list (the suite holds it). An account whose buildings cannot be read
costs its listing twice, once for each step of the opening, and no
sign-in. Until melcloud-api 62.4.1 it cost a sign-in at EVERY call
(measured: the whole sign-in, at each call): the SDK judged a stored
session reusable on the listing, so a session MELCloud Home had just
accepted was signed in again, until MELCloud throttled it and the SDK's
pause took over. The owner had that rule changed in the SDK (2026-12-21):
a session is judged on what the server said of it, and the suite holds
that no sign-in leaves. A listing that fails with NO verdict was measured
the same day, with the real budget: a `/context` answering 500 or 503 is
tried three times, the account's six seconds run out in the SDK's pauses
between them, and no sign-in leaves either.

**A sign-in that does not serve the account is not repeated.** That last
measure held for the statuses the SDK retries, and by accident: the
sign-in step began on a budget that had run out, and failed before any
request left. A status the SDK does not retry (403, 429, 400, 501) or an
identity it cannot read left the step its time (fourth review,
reproduced): the sign-in was TAKEN, the listing failed again, nothing
paused, and every call did the same, the whole sign-in each time.
MELCloud Classic did it too on a listing answered 401 whatever the key.
Three rules now. The sign-in step is not begun on a budget that ran out.
The SDK is handed no signal that has fired either, the store having taken
what was left of the budget. And a step that signed in and still does not
serve leaves the pause a refusal leaves: fifteen minutes, written under
the SDK's own setting (`loginBackoffUntil`), which every client honours,
a pause already running left as it is. So one sign-in, then none while
the pause lasts; the session it got is resumed at each call meanwhile and
serves as soon as MELCloud lists. A step that signed in to nothing
(MELCloud Classic keeps its key over a 403) leaves no pause, and so does
a step that changed the session without signing in: it read any change as
a sign-in, and a token renewed in that step, or the SDK's pause on
renewals, left a fifteen-minute pause for a sign-in nobody made (fifth
review, reproduced). A sign-in is now read where the SDK says it: it
writes back the credentials of a sign-in MELCloud took, which the store
drops and notes (`holdSignIns`). The connector writes a setting of the
SDK's there, which the suite holds: the day the SDK stops honouring it,
the test that counts those sign-ins turns red.

**A stored session nobody refused costs no sign-in at all.** For MELCloud
Home that first sign-in was itself one too many over a STORED session:
the SDK signed in over tokens nobody had refused. Its rule changed on the
owner's word (melcloud-api 63.0.0, 2026-12-21): a session stands until
MELCloud refuses it, as MELCloud Classic's key always did. So an account
whose stored session meets a listing answered with no word on it, and not
retried (a 403, a 429), costs its listing twice a call, once for each
step of the opening, no sign-in and no pause, at the third call as at the
first (the suite counts six listings and nothing else, on either account;
a 400 was measured the same). A status the SDK retries (a 500, a 503)
costs three listings, the first step's, in whose pauses the account's
time runs out: no sign-in and no pause either, measured. The pause is
left for the account that had nothing stored, whose sign-in MELCloud took
without listing it. The second step is kept although it signs in to
nothing there: only the SDK knows a listing refused with no word on the
session from one that ended it, and MELCloud Classic keeps its key over a
401 that only that step's sign-in recovers from. The same release ended a
loss this connector had without knowing it. A call that ended (its time
out, or its client gone) while MELCloud Home's token endpoint had not
answered the renewal a 401 led to had its session cleared by the SDK, and
then deleted what the store held: the next call made a whole sign-in,
over a grant nobody had refused (seen red against 62.4.1: the store empty
after the call). A request given up says nothing of the grant now, nor
does any failure but the token endpoint's own refusal (a 400 or a 401),
workerd's `Network connection lost.` included, which the 63.0.0 draft
read as a refusal and signed in over (fifth review, measured on workerd).
And the grant kept is not asked for again at every call: the SDK stores
the pause the token endpoint asked for with the session
(`renewalBackoffUntil`, a minute when it names none, two hours at most),
the store carries it to the next call like any setting, and that call
sends the endpoint nothing while it runs, where the draft sent four token
requests (the suite holds it).

**A zone whose account is not signed in is out of reach, not gone.**
(Second review, reproduced.) The two group tools answered "no such zone,
list the zones again" for a zone of an account that had not answered: a
widget that remembers its zone was told at every blip that it no longer
exists. `targets.ts` now tells the two apart: an id is served by an
account (both, for a merged house), and when that account is not signed
in the answer says so and names it (`AccountNotSignedInError`); "no such
zone" is kept for an id the accounts do not list. The third review
narrowed it twice, each case reproduced. An id is READ before its account
is asked for: one that is no zone id (`nonsense`, `rooms_1`, another
spelling of a number) names nothing wherever the accounts stand, where
any id without a MELCloud Home prefix was answered "MELCloud Classic is
not signed in" as soon as that account was not served. A MELCloud Home id
is read by its prefix alone, what follows being MELCloud Home's to know:
a prefix with nothing after it is answered like a zone of that account
(fourth review, a remark left as it is: no client makes such an id). And
an account the connector holds no credentials for serves no zone: its ids
are answered "no such zone", there being nothing to wait for (`Managers`
carries where each account stands for that). Its text is written for
whoever relays it, a widget or Claude in a conversation: the account,
then that the zone is out of reach FOR NOW, then that it is not gone and
comes back with its account, so that nobody is told to choose another
zone (the wording is the owner's to change, and was left to this file's
author on 2026-12-21). Every answer says where each account stands:
`accounts` is in the three tools' results, the write's included, and a
failure, which is a text alone, ends on the same two statuses.

**One account's trouble is its own.** Each account is given
`OPEN_TIMEOUT_MS` (6 s, `src/environment.ts`) to open, out of the 12 s a
call may last (`CALL_TIMEOUT_MS`, `src/mcp.ts`; a widget gives a
connector 15 s). Past it the account's own requests are ended and it is
not served this time; the other keeps the call's signal and the rest of
its time. Before that (found by review, reproduced), the SDK's retries
on a service that was down ran until the call's single signal fired, so
the healthy account opened with a dead signal and every request the tool
then made of it was refused. The budget is MELCloud's alone (third
review, reproduced): the write of a session just opened used to sit
inside it, so a budget that ran out during that write left an account
reading `signed_in` over a client whose signal had fired, and every
request of the tool refused. The count now stops as soon as the account
has answered. And it has the last word on the hand-over (fourth review,
reproduced): after the sign-in a refused key leads to, the SDK lists the
account, then asks again the listing that was refused, and a budget that
ran out on that last answer left the same dead client behind a
`signed_in`. Served is signed in, listed, and in time. Whatever opening
an account throws is logged and contained the same way, and a session
that cannot be written back is logged, never turned into the failure of
a call that was served.

**An isolate signs in to an account once at a time, and resumes side by
side.** MELCloud throttles sign-ins (four in seventy seconds trip it, by
the SDK's own count), and the SDK's protections, one sign-in at a time
and a stored pause after a refusal, belong to ONE client: here every
call builds its own. Reproduced by the second review: five calls made at
once, no usable session stored, made five sign-ins on each account, and
five attempts with a password MELCloud refuses, the pause stored only
afterwards. Its fix made the openings of an account wait for one
another, whole. The third review showed what that cost, each point seen
red in the suite before this design: calls that held a good session
queued behind each other's listings and were refused when MELCloud was
slow (four at once, a listing taking half the budget: two served); a
call that gave up its wait let the next one in beside the opening it was
itself waiting for (five at once on a MELCloud that does not answer:
three sign-in requests); and the clients of accounts that were not
served, kept until the call ended, each signed in on their own when a
stored pause ran out (three calls, three sign-ins).

So an account opens in two steps at most (`clients.ts`). It first
RESUMES: the client is handed no credentials (`canSignIn`, in
`session-store.ts`), so it reads the stored session, renews its tokens,
and can do no more. Calls that hold a session open that way side by side:
a listing each, no sign-in, no wait. Only a call the resume did not serve
signs in, with time left, and an isolate makes one sign-in at a time for
an account (`signIns`): the call that takes the place stores what it got,
a session or the SDK's pause, before it gives the place back. A call that
finds the place taken, when it arrives or once its own resume has failed,
waits within its own budget, then resumes what was stored, and NEVER
signs in itself: the other has just asked MELCloud, and its failure is
not to be repeated. That rule is what keeps a refused password from being
presented again when the pause could not even be stored. A client that is
not served is let go at once, with the retry the SDK armed in it. And a
call the runtime ended while it signed in never gives its place back: the
place stops counting when that call's budget runs out, so the calls made
later are not held up. The fifth review (2026-12-21, low, reproduced)
found what that bound costs a call that is alive but slow to store: a
refused sign-in's pause still on its way to a slow store when the budget
ends leaves the place free, and a call arriving then presents the refused
password once more. Left as it is: holding the place longer gives up the
takeover a slow call's successor relies on (the suite holds it), against
one more refused attempt at most, once per slow write. The same review
found what the wait on arrival costs since melcloud-api 63.0.0: over a
stored session nobody refused, another call's sign-in step lists the
account again and signs in to nothing, and a call holding a good session
that arrives meanwhile waits for that listing, for as long as MELCloud
takes or its own budget lasts. Also left as it is: resuming before
waiting, its fix, made three timing tests of the bursts fail in two full
runs out of ten and in the CI, where waiting first fails none of ten, and
a race in the opening is not shipped unexplained for a wait that only a
burst over a failing listing meets. Those three failures have their
explanation since (2026-12-22), and it is the stand-in's, not the
opening's: Node holds a `Request` weakly behind its signal, so one
collected while its answer was awaited never heard that it was given up,
and the call under test waited for ever. With the collector forced every
5 ms, nine tests of the outage suite failed; the stand-in now listens to
the signal it is given, as `fetch` does, and none does. The fix was not
tried again.

The fourth review found three ways around that design, each reproduced. A
call whose budget ran out while it resumed still went to wait for whoever
was signing in, on a signal that had already fired and so told it nothing
more: it waited past its budget, the other account held up with it, and
for ever behind a call the runtime had ended. A call no longer begins a
wait, nor the sign-in step, once its time is out. A resume that found its
session ended wrote back what IT had read: over the session another call
had signed in for meanwhile, which was then signed in for again, or over
the pause a throttled sign-in had earned, which was then presented again
(sixty bursts of five calls on jittered answers: one sign-in in eighteen
of them, two in thirty-eight, three in four; one in all sixty since).
`SessionStore` counts the writes this isolate makes of each entry, and a
store that only resumed writes over nothing written since it read; the
store of the call that signs in writes all the same, its place being one
call's and its word the latest. And a client that had signed in kept the
credentials while its call lasted: a request of the tool answered 401
made it sign in again on its own, outside the place. The credentials are
the sign-in step's alone (`endSignIn`): that request now fails, and the
next call signs in, in its turn.

One pause is the SDK's alone, and changed with melcloud-api 64.0.0. The
page MELCloud Home's credentials are sent to may be one it cannot serve
for now (a 502, a 503, a 504), which says nothing of the pair. The SDK
read a refusal there and left its fifteen minutes; it now leaves a
minute, under the same setting, and for a 429 the two hours of a
throttle. The store carries either, so the call that follows sends
nothing: an outage of that page costs one sign-in a minute at most, for
as long as calls come, where it cost one every fifteen minutes (both
measured, against 63.1.0 and against 64.0.0, and the suite holds the
second).

Five calls at once sign in once, on a MELCloud that answers, refuses or
does not answer, and so do four that hold a session MELCloud ended on its
side: the suite holds each on Node, thirty-four mutants of the opening,
of the store and of the zone ids are each killed, and four calls across
four requests sign in once inside workerd. What that last test cannot
show: the suite's runtime runs with
`no_handle_cross_request_promise_resolution`, which the vitest pool adds,
where a deployment at this compatibility date handles the promises of
other requests. Measured apart (2026-12-21) on the runtime itself,
workerd 2026-12-08 started on a Worker of some thirty lines, under the
deployment's date and flags and then with the pool's: a request that
awaits a promise another request created goes on when that request
settles it, and behind a request its client ended it waits until its own
limit, the promise never settling. Both settings behave alike. So the
wait works as deployed, and a call that died holding the place costs what
its budget bounds.

What it costs, each measured: an account that cannot be served is opened
twice by a call (two listings, the suite counts them); a token due for
renewal is renewed by every call that resumes at that moment (three calls
at once: three renewals and three writes of the session, where the former
design made one); a sign-in that does not serve the account recurs once a
pause, for as long as its cause lasts. What it does not cover: calls that
land on different isolates share nothing but the store. Serializing them
for good takes one object every call goes through, a Durable Object,
which would also let a client outlive a call: a change of architecture,
not done, the owner's call.

**The tools have no implicit target, and only a listed zone is one.**
`get_ata_group_state` and `update_ata_group_state` take a zone id,
always: the owner's verdict for the Homey widget (com.melcloud,
2026-11), carried over. A widget lists the zones first, the person picks
one, and the widget remembers it; `includeZones` lets a read bring the
list back in the same call. An id resolves only if the zone list gives
it NOW: another spelling of a number (`buildings_01`), a zone MELCloud
knows that holds no air-to-air unit, a unit of another kind, and the
Classic half of a merged house (one entry per house, the owner's rule)
all name nothing.

**Names, not numbers.** The tools speak `heat`, `very_fast`, `swing`
where MELCloud's group state speaks numbers: `vocabulary.ts` holds the
lists, and its suite holds their names to the SDK's own constants, so a
value the SDK gains fails a test here. `silent` is left out of the fan
speeds: a group never reads it and no unit takes it from a group write.
A `null` field has no single value: the units disagree, or one holds a
value the lists do not name.

**A zone is read off its units, never off MELCloud's group.** The call
has just listed every unit, and the SDK folds what a zone holds from them
(the shared value, `null` where they differ), on both accounts. It does
so for MELCloud Classic since 63.1.0, on what this connector found:
MELCloud's own route for a group, `/Group/Get`, answers a failure for
some buildings whose units it lists well (the owner's report,
2026-12-22: a building out of reach while each of its units was read;
reproduced through the tool, `server` for the building, a state for its
one unit). The widget then had nothing to show. It was also one request
more on every read. The units answered beside that state are the ones the
SDK's own zone holds, which its group write reaches: a read and a write
cover the same units, wherever the listing stands them. The first draft
took them from the lines under the zone in the zone list, which leaves out
a unit whose area MELCloud does not list (review, reproduced on a made-up
listing).

They come in the order the zone list gives them (the owner's question,
2026-12-22: a widget draws one mark per unit beside the picker its zone was
taken from, and the two did not follow one order). The SDK holds a zone's
units in its registry's order, MELCloud's own, and a merged house was read
one account after the other, where the zone list has the order a picker
shows, the units of both accounts by name under such a house: the stand-in
answered Salon, Bureau, Chambre where its list reads Bureau, Chambre,
Salon. No second order is written: `resolveAtaZone` has just made the list
to know the id is one, and ranks the units by their line in it, so the
units follow whatever the SDK's list becomes. The list gives the order and
nothing else: a unit it has no line for is answered all the same, after the
others, in the SDK's order. The tool says so where it describes `units`,
and five faults slipped into the ranking each turned a test red.
`memberModes` is left as the SDK folds it: it names no unit, so there is no
line to rank it by.

Each unit is answered to who asks for it (`includeUnits`, then `units` in
the answer): its room temperature, which no group holds, its mode,
whether it is on, and whether it talks to MELCloud (`reachable`). On
MELCloud Classic that is the SDK's `isAvailable`, about a day of silence,
dated by the listing itself (its `Offline` flag flaps on healthy units).
On MELCloud Home it is the listing's own flag, `isConnected`, read as it
is. The SDK's rule there was that flag held for a full day, counted from
the first listing ITS client saw, and a client lives one call, so it never
came true (review, reproduced over ninety days). The SDK has changed
since: it keeps when a unit lost its link with the session (63.2.0), a
setting like another, which the store carries from call to call, and
waits an hour, no longer a day (63.3.0). That costs the session one write
when a unit loses its link and one when it finds it again, never one at
each call (measured, and the suite holds it). Its rule may well hold here
now, which was not tried: the tool stays on the flag, since whether a
unit that has just lost its link reads out of reach at once or an hour
later is the owner's to say, and no version's. The flag's `false` side
has been seen since, by the SDK's account (63.3.0); whether a healthy
unit ever reads it is not known. Should it flap, a widget shows a unit
out of reach until its next read, no more. A unit out of reach keeps the
last values MELCloud knew, and counts in the fold like the others, as in
MELCloud's own group; which of them to believe is the reader's to say,
and the widget leaves such a unit out of the room temperature it shows.

A value the listing lacks is told as missing, never let through to the
answer's schema, which would refuse the whole zone for one unit (review,
reproduced): a room temperature that is no number reads `null`, a unit
with no power value reads off. One case was left until melcloud-api
64.0.0: a MELCloud Home unit listed with no room temperature read 0, the
SDK's reading of an absent setting, which is a temperature. The SDK now
reads `null` there, and so does the tool (the suite holds it on a unit of
each account). No listing was seen without that temperature.

**The answers are open objects.** A client may check an answer against the
tools it listed before the last deployment, as the protocol recommends,
and a schema closed on its fields then refuses one that gained a field.
The three answers, and each unit, say that more fields may come
(`z.looseObject`). That helps the clients that listed the tools since. The
first field added, `units`, went out to every reader over closed schemas,
and Claude Code refused every read within minutes of the deployment
(2026-12-22: "Structured content does not match the tool's output schema:
data must NOT have additional properties"). So a field added to an answer
is ASKED FOR, like `includeZones` before it: `includeUnits`. Who does not
ask gets the answer of before, key for key, which the suite holds.

**The server says once how its tools go together.** The protocol lets a
server hand its client instructions when it initializes, which Claude
reads before any tool (`instructions`, `src/mcp.ts`). What belongs there
is what no one tool's description can hold: that the zone list comes
first and the two group tools take an id from it, that a change reaches
every unit of its zone and answers what was asked, that MELCloud takes a
moment to apply it, the unit of the temperatures, and that a zone of an
account that is signed out is out of reach, not gone. It names each tool,
and the suite holds that it does: one renamed or added without it turns a
test red. It changes nothing for a widget, which calls the tools itself
and reads none of it.

**A tool says what each input is, and what it refuses.** What a caller
knows of a tool's inputs before it calls is what a client lists: the
tool's description and the schema of its inputs. That schema holds what
one field takes (a list of names, 10 to 31 on the half degree) and no
rule that spans two: the two a change is refused for are zod refinements,
and the listed schema of `update_ata_group_state` had `required:
["zoneId"]` and nothing of either (read off the tool list, 2026-12-23).
So a caller learned from a refusal that a change takes at least one
setting, and that a setpoint named with a mode that can cool is 16 °C or
more, the floor of every other being the schema's 10. Both are said now
where the tool is read: the first in its description, the second on the
temperature, the modes named on the mode. Each rule has ONE text in
`src/mcp.ts`, the refusal's and the description's alike, and one reading
of which modes can cool (`canCool`), so the tool cannot say one thing and
refuse another. The names and the three figures there are the SDK's
(`classicCoolModes`, `ClassicTemperature`), read and not typed; the
README types the names and the 16, and the suite all of them, to hold
what is listed. Every input says what it is besides, the vanes most of
all: `horizontal` reads as the way a vane lies as readily as the way it
sends the air. The words are the settings' own (`updateFields`), so
`requested` carries them too, which is why they say what the units are TO
do and not what they do. The suite holds it: an input added without a
word, or either rule left unsaid, turns a test red (four omissions, each
seen red), and each refusal is held to the words the tool is listed with
(six more faults, each seen red: a refusal removed, either one given
words of its own, the floor moved by one, the listed range, a hint added
to a read). The floor is still this connector's own rule, the Homey
widget's twin, from two constants where each unit advertises its own
bounds (measured 2026-12-23, read-only, on real accounts of both APIs:
every unit read advertises 16 to 31 in the modes that can cool, 10 to 31
in the others, which is what the constants say). A rule two hosts write is the
SDK's to hold, as the zone list became (62.4.0), and it holds its half
since melcloud-api 65.0.0: a MELCloud Classic building, floor or area
brings the setpoint it sends within the range its units share, where a
single unit and each unit of a MELCloud Home building were already held
within their own. So this refusal is no longer the only floor such a zone
has. It is what SAYS so: without it, 10 asked with `cool` would leave as
16 and `requested` would answer 10. Left open at that adoption
(2026-12-23): whether the rule reads the range of the zone
(`getTemperatureRange`) in place of the two constants. The schema that
lists it is written before any zone is known.

**What the tools' hints claim.** A tool also lists hints a client may
read to decide whether to ask before it calls (`annotations`,
`src/mcp.ts`). The protocol calls them hints, not to be relied on from a
server the client does not trust, and one left out takes the least safe
value: a tool that says nothing is taken to write, to destroy and not to
bear a repeat. So each hint that bears on a tool is stated, and the suite
holds the three sets whole: a read says the two that bear on it, the
protocol giving the other two a meaning on a tool that writes alone. The
two reads say `readOnlyHint`. All three say `openWorldHint`: each reaches
MELCloud, which is outside the connector. The write says
`idempotentHint`: the same change sent twice leaves the units where the
first left them, and it is what lets Claude Code send again a call whose
connection closed (its MCP page, read 2026-12-23). And the write says
`destructiveHint: false`, as it has since the first commit. `true` was
weighed (2026-12-23) and left, on the owner's word, for what it would
cost the widget this connector exists for. An iPhone reads a connector's
hints, by the guide Claude builds a widget from (Anthropic's
`iphone-widget-builder` skill, its text on connectors, read the same
day): "The iPhone takes from the connector's own marks whether a tool
reads, writes or destroys, and a tool with no mark counts as one that
destroys." One "marked as a plain write goes through at the FIRST tap";
the first call of the others "can send nothing" and be refused, the same
call going through in the twenty seconds that follow. So under `true` a
change made from the widget would take a second tap, every time, where
the tap that sends is already the person's yes to settings they prepared.
Not seen on a device, the write having never been deployed saying `true`.
What stood for `true` is kept here, for the day the question comes back.
The protocol keeps `false` for a tool that "performs only additive
updates" (revision 2026-07-28), and a change writes over the settings a
zone held. The protocol's own text does not say whether a setting written
over counts; among the tools that set a device, what was read that day
leans to `true` (twelve, against two `false` and three that say nothing).
Anthropic's criteria for its directory ask `true` of a tool that modifies
data (they bind a connector listed there, which this one is not). Home
Assistant's source marks its own set-temperature tool destructive (its
fan-mode tool too, on its development branch), by a default its developer
documentation says covers a change to something that exists. The
protocol's reference file server marks the tool that overwrites a file,
and not the one that appends. Over the fifty update tools read, of every
kind, there is no such lean (22 `true`, 18 `false`, 10 that say nothing):
GitHub's and Cloudflare's servers mark most of theirs `false`. A hint is
the tool's, not a call's: this one can switch off every unit of a house,
which is what `true` would be for. What it is documented to change in
Claude's apps besides (Cowork's safety page, read 2026-12-23, which
speaks of a tool its connector marks as destructive and names no hint):
in Auto mode, a tool set to "Always allow" is still checked, or asked
for. The Agent SDK documents one more, on a tool set to always ask.

**A write is the SDK's group write, and nothing around it.** The owner's
rule for MELCloud Classic (2026-11-23) holds here: one POST, its answer
suffices, no read before or after. So the tool answers with what was
ASKED (`requested`), never with what the units hold: a unit keeps a
setting within its own limits, and a single MELCloud Classic unit is sent
nothing of a setting it already holds. The SDK holds a setpoint within
those limits (melcloud-api 65.1.0, 2026-12-23): a single unit and each
unit of a MELCloud Home building within its own, raising a cooling unit's
setpoint to the floor it advertises (16 on every unit measured); a
MELCloud Classic building, floor or area, which takes one request for all
its units, within the range they share (since 65.0.0). Units that share
none, one heating and one cooling (one that is off counts, by the mode it
holds), are still sent the value as asked, and MELCloud may show a value
a unit will not hold for a few minutes before it goes back to the one
that unit held, not to its bound (the owner's field experience, told
2026-12-23). So what is SENT can differ from `requested` for every kind
of zone now: 12 asked of a MELCloud Classic building whose units are all
in a mode that can cool leaves as 16, and the next read shows 16 where it
showed 12 (over the tests' stand-in, made to list what it is written,
against 64.0.0 and 65.1.0, the same day). A widget shows `requested` at
once, as the Homey widget shows what it was asked, until it reads the
zone. The tool's own words and the README promise what is true of every
zone, that a later read shows what the units hold, each within its own
limits, and not that a unit holds what was asked. One rule of the Homey
widget is carried to the tool: a mode that can cool (`auto`, `cool`,
`dry`), when the change names one, refuses a setpoint under 16 named with
it, the floor following the mode the person CHOSE. A setpoint named alone
is not refused: the SDK holds it as said above, by the mode each unit is
listed in, with no request more. A merged house is written on both
accounts at once, without rollback: a failure names its account, and the
other keeps the change. The naming is the SDK's since melcloud-api
65.1.0: `combineAtaGroups` takes the two names (`labels`, `targets.ts`)
in the order of the groups, an order nothing checks but the suite, which
a swap of the two turns red. Its `joinFailures` makes one message of
several failures, each reason once (`group.ts`), and is what reads the
text of any failure a tool answers with (`mcp.ts`). A wrapper around each
group and a walk of the failures were written here for that, and in the
Homey app alike.

**What Homey holds stays in Homey.** "Disable shutdown from Homey" is a
setting of the Homey app's devices: there, a unit that carries it stops
a group power-off before anything is sent. The connector does not know
it, and a power-off of its zone switches that unit off. Stated in the
README; nothing here can carry it.

**Homey is told of a write, and reads MELCloud itself.** The owner's
go, 2026-12-21, for a change made from the widget to show in the Homey
app within seconds: it reached the app at its next sync, a minute on
MELCloud Home and five on MELCloud Classic by the app's defaults. When
`HOMEY_WEBHOOK_URL` is set, each write sent to MELCloud is followed by
ONE GET to that address, a Homey Logic webhook
(`https://webhook.homey.app/<Homey id>/<event>`), whose Flow runs
com.melcloud's card "Refresh from MELCloud": the app waits out the time
MELCloud takes to apply a write (three seconds, its CLAUDE.md says why),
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

**The zone list is the MELCloud client's, the one com.melcloud shows.**
One list over both accounts, a house both list under one name shown
once, namesakes that cannot be paired tagged `[Classic]` / `[Home]`: the
rule is melcloud-api's since 62.4.0 (its `/zones`), where it moved from
the Homey app once this connector made a second host of it (the owner's
call, 2026-12-21). Until then `zones.ts` was a twin of the app's
`public/zones.mts`, to change together by hand. It now holds the
connector's own part alone, the flat `{ id, level, name }` entries the
tools answer, and `targets.ts` reads a zone id through the client's own
helpers (a Home id may hold underscores: told by its prefix, never
split).

**One GitHub account, named by its numeric id.** A login can be renamed
and taken up by someone else; an id cannot. `ALLOWED_GITHUB_USER_ID`
ships EMPTY, which lets nobody in: a deployment that forgets it fails
closed, where a shipped id would let its author in. The allow-list is
checked BEFORE a grant is stored (no grant ever exists for another
account) and again on every request (a grant issued before the
configuration changed stops working). GitHub is asked for no scope, with
PKCE, and its token is used for one read and kept nowhere. GitHub out of
reach is told to the client as `server_error` and logged, not thrown.

**Consent is asked every time.** The provider can remember an approval
in a signed cookie; the connector does not use it. A client signs in
again rarely (its tokens renew themselves), and a remembered approval
let a later request for the same client go through with no page (found
by review, reproduced): for an app on the person's own computer, which
anyone can pose as by listening on its port, the page is the only check
that they started the sign-in. It also removes a secret from the setup.
Everything a client states about itself is escaped before it meets the
page.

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

**No time zone is configured.** The SDK reads MELCloud Classic's session
expiry, a wall clock, in its client's time zone, the host's when unset:
UTC on a Worker. That reads the expiry a few hours off at most, which
costs one sign-in a little early or one request answered `401` and
replayed by the SDK. A configured zone bought nothing more, and a value
that is not an IANA name made the expiry unreadable, so that every
request signed in again (found by review, reproduced).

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
none does (above), and a read is the opening alone. The production bundle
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

## Tests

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
call and the wait on arrival, above). The sixth one (2026-12-22, one
reader, on the zone read off its units; six findings, none high) is where
MELCloud Home's flag, the units taken from the SDK's zone, the values told
as missing, the open answers and the house with floors of the stand-in
come from. What it could not break: 42 zone ids over nine states of the
accounts, resolved, read and written as before.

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
the instructions), the README for whoever deploys it, and this file for
the reasons. None is built: the owner's call.

## Process

Public repository, `OlivierZal/melcloud-mcp`, with the family's process:
Conventional Commits PR titles (the squash commit IS the title), suites
green before push, review before merge, docs updated in the same pull
request.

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

Seven workflows are stubs over the family's reusables in
OlivierZal/configs, pinned `@<sha> # vX.Y.Z` at the version of the
`@olivierzal/configs` npm pin (`check-pins.sh` holds the pair): `ci`,
`dependency-review`, `pr-title`, `zizmor`, the three Claude workflows
(`claude`, `claude-code-review`, `claude-issue-triage`), plus the
`dependabot` lane.

The repository's settings are the siblings' (2026-12-21, the owner's
word): squash merges alone, on the pull request's title, the head branch
deleted on merge, auto-merge allowed for the Dependabot lane; CodeQL's
default setup; and the `Protect main` ruleset, which nobody bypasses,
with the siblings' seven required checks (`ci / Check`,
`ci / Test (Node 22)`, `ci / Test (Node lts/*)`, `ci / Sonar`,
`dependency-review / Dependency review`, `pr_title / PR title`,
`zizmor / Zizmor`; `Test (Node latest)` stays out, a new Node release
being free to break it) and Copilot's review of every pull request.

Two more rules hold here first, and across the family since the same day
(the owner's word): `main` can be neither force-pushed nor deleted. They
matter most in this repository. A library of the family publishes a
version nobody can rewrite, and an app a store build; this one publishes
nothing, and a deployment is `main` itself, built at each push with the
owner's MELCloud credentials beside it. Its history is the released
artifact, so it gets the guarantee a registry gives the others.

**No version is cut, and `0.1.0` is a constant** (the owner's question,
weighed 2026-12-23). A sibling's version names what LEAVES its
repository: a tarball a consumer pins in its manifest, a build a Homey
installs, several in use at once and none of them `main`, which nobody
runs. What leaves a library is a release; what leaves this repository is
a merge. A client pins nothing: it calls an address and is answered by
whatever is deployed, one version at a time. So a version in the manifest
would be exact at the merge that sets it and wrong from the next one on,
Dependabot's included, which deploy without one. It would be exact the
way a library's is only if a release deployed where a merge does: the
decision of 2026-12-22 undone, a person between each of Dependabot's
updates and production, and a tag to deploy from, where Workers Builds
build a branch, at a push or at a deploy hook's call (their
documentation): a second branch moved at each release, or a workflow
holding a Cloudflare token. The server reports the manifest's
(`serverInfo`), which the protocol keeps for display and logs, no client
being to act on it. Tagging the head `v0.1.0` for the badge's sake would
turn that constant into a claim every later deployment belies. One reader
could pin as a library's consumer does: whoever deploys a copy and means
to hold it at a point of their choosing. The README names them no
version: they deploy what they cloned, and the build it offers follows
`main` of their copy; `SECURITY.md` supports the head of `main` alone. A
first fork or issue from someone else, or a change they must act on,
marked `!` in its title, is what would start releases: by hand then, as
the siblings', the bump riding in the pull request that carries the
change. Until then none is cut: the owner's call.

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
