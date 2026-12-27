---
paths:
  - 'src/melcloud/{clients,failures,session-store}.ts'
  - 'src/environment.ts'
  - 'tests/unit/{melcloud,outages,session-store}.test.ts'
  - 'tests/worker/home.test.ts'
---

# Opening the accounts

Every call builds its own clients and disposes them, because an isolate can
be cold. Five reviews shaped this opening, and each rule below was a defect
somebody reproduced. Read `.claude/decisions/accounts.md` before changing
it.

## The stored session

- `SessionStore` serves the credentials to the SDK from the secrets, and
  drops what the SDK writes back of them. An entry of the store holds
  session material alone.
- An entry is encrypted, and bound to its key and to the credentials it
  was made with. Under other ones it reads as no session, never as an
  error: that is what makes a changed secret take effect at the next call.
- A store that only resumed a session writes nothing over what was written
  since it read. The store of the call that signs in writes all the same.

## Two steps

- An account is served once it is signed in, listed (`onSyncComplete`) and
  in time. `isAuthenticated()` alone says nothing of the listing.
- It first resumes, with a client that holds no credentials. Only a resume
  that did not serve, with time left, leads to a sign-in.
- An isolate makes one sign-in at a time for an account. A call that waited
  resumes what the other stored, and never signs in itself.
- The place is given back once the session, or the pause, is stored. It
  stops counting when the budget of the call that holds it runs out.
- The credentials go to the sign-in step alone (`endSignIn`). Kept longer,
  a request answered `401` would sign in on its own, outside the place.
- A step that signed in and still does not serve leaves a pause of fifteen
  minutes, under the SDK's own setting. A step that signed in to nothing
  leaves none.

## The budget

- Each account has six seconds of the call's twelve: a cloud that is down
  never spends the other's time. The count covers MELCloud alone, and
  stops before the session is written.
- Begin neither a wait nor a sign-in once the time is out, and keep no
  client whose signal has fired.
- What an account throws while it opens, or while its session is written,
  is logged and contained. It never fails a call the other one served.

Calls on different isolates share nothing but the store. That is known, and
a Durable Object is the owner's call.
