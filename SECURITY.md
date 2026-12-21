# Security policy

If you discover a security vulnerability in this connector, please report
it privately via [GitHub security advisories](https://github.com/OlivierZal/melcloud-mcp/security/advisories/new)
instead of opening a public issue.

Only the latest commit of `main` receives security updates.

## What this connector is, for triage

Each deployment is one person's own: a Cloudflare Worker that holds that
person's MELCloud credentials as secrets, and that switches real heat
pumps on and off for whoever it lets in. It is an OAuth 2.1 authorization
server in front of one MCP endpoint, with GitHub as its only identity.

Three consequences for a report:

- **Who gets in is the whole perimeter.** A way to obtain a grant, or to
  call `/mcp`, without being the one GitHub account a deployment allows
  is a vulnerability: around the allow-list, around the consent page
  (skipped, replayed, approved from another site), or through the GitHub
  sign-in (its state, its code, its redirect).
- **Nothing a person typed or owns may leave.** A MELCloud password, a
  token, a stored session or the name of a building or a unit reaching a
  log line, an error message returned to a client, or a response body is
  a disclosure, not a logging bug. The stored sessions are encrypted and
  bound to the credentials that opened them: a way to read one, or to
  have one served under other credentials, belongs here too.
- **The MELCloud client is a dependency.**
  [`@olivierzal/melcloud-api`](https://github.com/OlivierZal/melcloud-api)
  signs in, redacts what it logs and talks to MELCloud: a report about
  that behaviour is best directed there.
