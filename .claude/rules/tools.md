---
paths:
  - 'src/mcp.ts'
  - 'src/melcloud/{group,targets,vocabulary,zones}.ts'
  - 'tests/unit/{melcloud,targets,vocabulary,zones}.test.ts'
  - 'tests/worker/connector.test.ts'
---

# The three tools

The record is `.claude/decisions/tools.md`.

## Zones

- The two group tools always take a zone id, and only an id the zone list
  gives now is one. There is no implicit target.
- An id is read before its account is asked for. A zone of a configured
  account that is not signed in is out of reach for now, and the answer
  names that account. "No such zone" is kept for an id nobody lists, and
  for an account with no credentials.
- A MELCloud Home id is told by its prefix, never split.
- The rule of the list, merged houses included, is melcloud-api's
  `/zones`. `zones.ts` holds the flat entries and nothing more.

## Reading

- A zone is read off its units as the SDK folds them. A read asks MELCloud
  nothing more than the listing.
- The units come in the order of the zone list, which a widget draws its
  marks by.
- `reachable` is the SDK's `isAvailable` on Classic, and the raw
  `isConnected` on Home.
- A value the listing lacks is told as missing. Let through, it would have
  the answer's schema refuse the whole zone.

## What a client sees

- The tools speak names (`heat`, `very_fast`), never the wire's numbers.
  The suite of `vocabulary.ts` holds the names to the SDK's constants.
- Every answer is an open object (`z.looseObject`), and a new field is
  asked for, like `includeUnits`: a client may check an answer against the
  schema it listed before the last deployment.
- Every input says what it is. A rule that spans several fields is no part
  of the listed schema, so the tool's description says it, in the same text
  as the refusal.
- `instructions` holds what no single tool can say, and names every tool.
- Every hint that bears on a tool is stated. `destructiveHint: false` on
  the write is the owner's decision: with `true`, each change made from the
  widget would take a second tap.

## The write

- It is the SDK's group write, with no read before or after. The answer is
  what was asked (`requested`), never what the units hold.
- No floor of our own on a temperature: what each unit does with the value
  is MELCloud's to settle.
- A merged house is written on both accounts at once, with no rollback.
  `labels` follows the order of the groups, which nothing but the suite
  checks.
- "Disable shutdown from Homey" is a setting of the Homey app. The
  connector cannot know it, and the README says so.
