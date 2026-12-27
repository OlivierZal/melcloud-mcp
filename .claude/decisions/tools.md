# The three tools: the record

The dated record behind `.claude/rules/tools.md`. A rule says what holds
now; an entry here says what was measured, and what was refused, on its
day. When the two disagree, the rule is right and this file is history.

## The zones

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

## What the tools say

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
rule that spans several: the one a change is refused for, that it names
at least one setting, is a zod refinement, and the listed schema of
`update_ata_group_state` had `required: ["zoneId"]` and nothing of it
(read off the tool list, 2026-12-23). So a caller learned it from a
refusal. It is said now where the tool is read, in its description, and
it has ONE text in `src/mcp.ts`, the refusal's and the description's
alike, so the tool cannot say one thing and refuse another. The two
figures of the temperature are the SDK's (`ClassicTemperature`), read
and not typed; the suite types them, to hold what is listed. Every input
says what it is besides, the vanes most of all: `horizontal` reads as
the way a vane lies as readily as the way it sends the air. The words are
the settings' own (`updateFields`), so `requested` carries them too,
which is why they say what the units are TO do and not what they do. The
suite holds it: an input added without a word, or the rule left unsaid,
turns a test red, and the refusal is held to the words the tool is listed
with.

**The connector sets no floor of its own on a temperature** (the owner's
rule, 2026-12-23). From its first commit until then, a change that named
a mode that can cool was refused under 16 °C, a rule carried from the
Homey widget. A zone may hold units of several modes and models: the
temperature leaves as asked, and what each unit does with it is
MELCloud's to settle ("A write is the SDK's group write", below). The
schema's 10 to 31 stays: the widest range a unit read so far advertises,
in whatever mode.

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

## The write

**A write is the SDK's group write, and nothing around it.** The owner's
rule for MELCloud Classic (2026-11-23) holds here: one POST, its answer
suffices, no read before or after. So the tool answers with what was
ASKED (`requested`), never with what the units hold: a unit keeps a
setting within its own limits, and a single MELCloud Classic unit is sent
nothing of a setting it already holds. The one guard on a setpoint is the
SDK's, on the write of ONE unit: a single unit, and each unit of a
MELCloud Home building, which has no group request, is written within the
range it advertises for its mode, a cooling unit's setpoint raised to its
floor (16 on every unit measured). A MELCloud Classic building, floor or
area takes one request for all its units, and the setpoint goes out as
asked (melcloud-api 66.0.0, which took back the range 65.0.0 had held it
to for a day). What each unit does with it is MELCloud's to settle: it
may show a value a unit will not hold for a few minutes before it goes
back to the one that unit held (the owner's field experience, told
2026-12-23), and nothing here makes up for that. A widget shows
`requested` at once, as the Homey widget shows what it was asked, until
it reads the zone. The tool's own words and the README promise what is
true of every zone, that a later read shows what the units hold, each
within its own limits, and not that a unit holds what was asked. A merged
house is written on both accounts at once, without rollback: a failure
names its account, and the other keeps the change. The naming is the
SDK's since melcloud-api 65.1.0: `combineAtaGroups` takes the two names
(`labels`, `targets.ts`) in the order of the groups, an order nothing
checks but the suite, which a swap of the two turns red. Its
`joinFailures` makes one message of several failures, each reason once
(`group.ts`), and is what reads the text of any failure a tool answers
with (`mcp.ts`). A wrapper around each group and a walk of the failures
were written here for that, and in the Homey app alike.

**What Homey holds stays in Homey.** "Disable shutdown from Homey" is a
setting of the Homey app's devices: there, a unit that carries it stops
a group power-off before anything is sent. The connector does not know
it, and a power-off of its zone switches that unit off. Stated in the
README; nothing here can carry it.
