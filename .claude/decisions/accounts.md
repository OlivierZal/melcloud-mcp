# Opening the accounts: the record

The dated record behind `.claude/rules/accounts.md`. A rule says what holds
now; an entry here says what was measured, and what was refused, on its
day. When the two disagree, the rule is right and this file is history.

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
   when its address is set (`src/homey.ts`, `homey.md`): the notice leaves at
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

**No time zone is configured.** The SDK reads MELCloud Classic's session
expiry, a wall clock, in its client's time zone, the host's when unset:
UTC on a Worker. That reads the expiry a few hours off at most, which
costs one sign-in a little early or one request answered `401` and
replayed by the SDK. A configured zone bought nothing more, and a value
that is not an IANA name made the expiry unreadable, so that every
request signed in again (found by review, reproduced).
