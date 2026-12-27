---
paths:
  - 'src/{auth-handler,github,index,props}.ts'
  - 'src/consent.html'
  - 'tests/unit/{github,props}.test.ts'
  - 'tests/worker/connector.test.ts'
---

# Who gets in

A change here is a security change: `SECURITY.md` applies. The record is
`.claude/decisions/sign-in.md`.

- One GitHub account may sign in, named by its numeric id: a login can be
  renamed and taken by someone else. `ALLOWED_GITHUB_USER_ID` ships empty,
  which lets nobody in.
- The id is checked before a grant is stored, and again at every request.
- GitHub is asked for no scope, with PKCE. Its token serves one read and is
  kept nowhere.
- Consent is asked every time. Never remember an approval: for an app on
  the person's own computer, which anyone can pose as, that page is the
  only check that they started the sign-in.
- Escape everything a client says of itself before it meets the page.
