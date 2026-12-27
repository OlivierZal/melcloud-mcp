# Who gets in: the record

The dated record behind `.claude/rules/sign-in.md`. A rule says what holds
now; an entry here says what was measured, and what was refused, on its
day. When the two disagree, the rule is right and this file is history.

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
