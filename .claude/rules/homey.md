---
paths:
  - 'src/homey.ts'
  - 'src/melcloud/group.ts'
  - 'tests/unit/homey.test.ts'
---

# The notice to Homey

The record is `.claude/decisions/homey.md`.

- Each write sent to MELCloud is followed by one GET to
  `HOMEY_WEBHOOK_URL`, whatever MELCloud answered: a merged house may keep
  half of a refused change. A read, a zone out of reach and a change the
  tool refuses send nothing.
- The notice carries no zone and no value. The Homey app then reads
  MELCloud itself, as its own sync does.
- It leaves within the call and finishes after the answer (`waitUntil`),
  in five seconds at most, over https alone, with no redirect followed and
  no retry.
- The address is a capability, and a secret: whoever holds it can start
  the Flow. Never log it, nor the message of a failure, which may contain
  it: write a status or an error's name. Traces stay off in
  `wrangler.jsonc` for the same reason.
- A deployment without the address tells nobody, and nothing else changes.
