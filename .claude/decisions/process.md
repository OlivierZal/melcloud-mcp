# The repository and its process: the record

The dated record behind the "Always" and "Process" sections of `CLAUDE.md`.

## The connector and its README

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
the reasons are `CLAUDE.md`'s and `.claude/`'s.

Its badges are the libraries' row less two: no `GitHub release`, nothing
being released here (a deployment is `main` itself, `deployment.md`), and
no `Docs coverage`, no reference site being built (`tooling.md`). The License and Node targets are relative, as in the apps: what
makes the libraries' absolute is the reference site that republishes
their README. No Cloudflare badge stands beside them, the owner's
condition being that it be the practice (2026-12-23). Cloudflare offers
no status badge for Workers Builds, which report to GitHub as a check and
nothing else. Its Deploy to Cloudflare button copies the repository and
asks for the Worker's secrets alone (its documentation, not tried): the
copy's first build would stop at the install, for want of the token the
family's packages take (`deployment.md`), and Cloudflare's own remote MCP
demo behind a GitHub sign-in carries none.

It exists for a Claude widget (the iPhone twin of com.melcloud's
air-to-air group widget): a widget holds no credential and reaches the
outside through one connector, so MELCloud is reached through this one.

## Process

Public repository, `OlivierZal/melcloud-mcp`, with the family's process:
Conventional Commits PR titles (the squash commit IS the title), suites
green before push, review before merge, docs updated in the same pull
request.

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
