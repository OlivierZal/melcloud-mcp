# MELCloud connector for Claude

A connector that lets Claude read and set your Mitsubishi Electric
air-to-air units through your own MELCloud accounts: in a conversation,
or from a Claude widget on your iPhone.

You deploy it yourself, on your own Cloudflare account. Your MELCloud
credentials stay there, and only you can sign in to it.

[![License](https://img.shields.io/github/license/OlivierZal/melcloud-mcp)](LICENSE)
[![Node](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2FOlivierZal%2Fmelcloud-mcp%2Fmain%2Fpackage.json&query=%24.engines.node&label=node&color=brightgreen)](package.json)
[![CI](https://img.shields.io/github/actions/workflow/status/OlivierZal/melcloud-mcp/ci.yml?branch=main&label=CI)](https://github.com/OlivierZal/melcloud-mcp/actions/workflows/ci.yml)
[![CodeQL](https://github.com/OlivierZal/melcloud-mcp/actions/workflows/github-code-scanning/codeql/badge.svg?branch=main)](https://github.com/OlivierZal/melcloud-mcp/security/code-scanning)

[![Quality Gate](https://sonarcloud.io/api/project_badges/measure?project=OlivierZal_melcloud-mcp&metric=alert_status)](https://sonarcloud.io/dashboard?id=OlivierZal_melcloud-mcp)
[![Test coverage](https://sonarcloud.io/api/project_badges/measure?project=OlivierZal_melcloud-mcp&metric=coverage)](https://sonarcloud.io/component_measures?id=OlivierZal_melcloud-mcp&metric=coverage)

## What Claude can do with it

| Tool                     | What it does                                                                                                                                                                               |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `list_ata_zones`         | Lists the zones that hold air-to-air units: buildings, floors, areas and single units.                                                                                                     |
| `get_ata_group_state`    | Reads what the units of a zone hold now: power, mode, target temperature, fan speed and vane positions. On request, each unit too: its room temperature, and whether it talks to MELCloud. |
| `update_ata_group_state` | Changes one or several of those settings on every unit of a zone at once.                                                                                                                  |

A zone can be a whole building, a floor, an area or a single unit. A
setting reads as `null` when the zone has no single value for it,
typically because its units do not agree.

A change only touches the settings you name, and the answer repeats what
was asked. A unit holds no setpoint outside its own limits (a unit that
cools holds none under 16 °C), and a later read shows what the units
hold. A setpoint under 16 °C asked together with a mode that can cool
(`auto`, `cool`, `dry`) is refused before anything is sent.

MELCloud Classic and MELCloud Home are both supported, together or
alone. A house both accounts list under the same name appears once, as
one zone over the units of both.

## What you need

- A Cloudflare account on the **Workers Paid** plan. One call costs more
  CPU time than the free plan allows.
- A GitHub account. It is how you prove who you are to the connector.
- A MELCloud Classic account, a MELCloud Home account, or both.
- Node.js 22 (22.23 or later), 24 (24.18 or later) or 26 (26.4 or later).
- A GitHub token that can read packages, in `NODE_AUTH_TOKEN`: the
  MELCloud client this connector is built on is published to GitHub
  Packages.

## Set it up

Everything below is done once, and you edit no file: what is yours is
given to Cloudflare as secrets. Replace `<subdomain>` with your account's
`workers.dev` subdomain: the Cloudflare dashboard shows it on the
**Workers & Pages** page, under **Subdomain**. Run every command from the
connector's folder: wrangler reads the Worker's name there.

1. Install, with your GitHub token in `NODE_AUTH_TOKEN`, and sign in to
   Cloudflare.

   ```sh title="install"
   npm ci
   npx wrangler login
   ```

2. Create a GitHub OAuth app (GitHub, **Settings**, **Developer
   settings**, **OAuth Apps**, **New OAuth App**):
   - Homepage URL: `https://melcloud-mcp.<subdomain>.workers.dev`
   - Redirect URI (named Authorization callback URL on older forms):
     `https://melcloud-mcp.<subdomain>.workers.dev/callback`
   - Leave the boxes below it unticked: wildcard matching, device flow
     and expiring user tokens.

   Then generate a client secret for it: GitHub shows it once. The app's
   page shows its Client ID, which goes in `GITHUB_CLIENT_ID`.

3. Give the connector its secrets. Each command asks for the value and
   stores it at Cloudflare: nothing is written to a file. The first one
   offers to create the Worker: accept. `--env=""` names the deployment
   itself: the project also holds a `dev` environment, for running the
   connector on your machine, which these commands must not touch.

   ```sh title="secrets"
   npx wrangler secret put GITHUB_CLIENT_ID --env=""
   npx wrangler secret put GITHUB_CLIENT_SECRET --env=""
   npx wrangler secret put SESSION_ENCRYPTION_KEY --env=""
   npx wrangler secret put ALLOWED_GITHUB_USER_ID --env=""
   npx wrangler secret put MCP_RESOURCE --env=""
   ```

   - `SESSION_ENCRYPTION_KEY` is a random value of your own. Generate it
     with `openssl rand -base64 32`.
   - `ALLOWED_GITHUB_USER_ID` is the numeric id of your GitHub account
     (`gh api user --jq .id`). No other account can sign in.
   - `MCP_RESOURCE` is `https://melcloud-mcp.<subdomain>.workers.dev/mcp`:
     the connector's address exactly as you will type it into Claude.

   Then the MELCloud accounts you use. Leave out the pair of an account
   you do not have.

   ```sh title="accounts"
   npx wrangler secret put MELCLOUD_USERNAME --env=""
   npx wrangler secret put MELCLOUD_PASSWORD --env=""
   npx wrangler secret put MELCLOUD_HOME_USERNAME --env=""
   npx wrangler secret put MELCLOUD_HOME_PASSWORD --env=""
   ```

   A value typed wrong is corrected by running its command again. The
   dashboard can do it too (the Worker's **Settings**, **Variables and
   Secrets**): keep the type **Secret** there, as a value of the type
   **Text** is shown to anyone with access to the dashboard and is removed
   by the next deploy.

4. Deploy. The first deploy creates the two stores the connector keeps
   its state in.

   ```sh title="deploy"
   npm run deploy
   ```

   Wrangler then writes the ids of those two stores into
   `wrangler.jsonc`. You can keep that change or discard it
   (`git checkout wrangler.jsonc`): later deploys find the stores either
   way, and discarding it keeps `git pull` simple.

## Let Cloudflare deploy it (optional)

Cloudflare can deploy the connector by itself each time the `main` branch
of your own GitHub copy changes. In its dashboard, open the Worker, then
**Settings**, **Build**, and connect your repository:

- **Build variables and secrets**: add `NODE_AUTH_TOKEN`, marked as a
  secret, with your GitHub token. The Worker's own **Variables and
  Secrets** is another section: a token put there reaches the connector,
  not the build.
- **Build configuration**: `npm run deploy` as the deploy command, and no
  build command.
- **Branch control**: `main`, with **Enable Preview Builds** unticked.

Every change to `main` then goes live without you, the updates of its
dependencies included. Should the GitHub token expire or be deleted,
builds fail and the connector goes on running as it is: put a new token in
its place, then retry the last build.

## Connect it to Claude

In Claude, open the connectors page (`claude.ai/customize/connectors`),
choose **Add custom connector**, and enter
`https://melcloud-mcp.<subdomain>.workers.dev/mcp`.

Claude then sends you to the connector, which asks whether Claude may
control your units, and to GitHub, where you sign in. Once back in Claude,
the three tools are available. The connector asks again each time an app
signs in.

## Keep Homey in step (optional)

If you also use the MELCloud app on a Homey Pro, the connector can tell
your Homey about each change it makes, so that the Homey shows it within
seconds rather than at its next refresh.

1. In the Homey app, create a Flow. The app shows its cards in your
   Homey's language:
   - **When**: the webhook card of **Logic**, its event named with a long
     random word of your own, such as one `openssl rand -hex 16` prints.
   - **Then**: **MELCloud**, the card called **Refresh from MELCloud** in
     English.

2. The Flow's address is `https://webhook.homey.app/<Homey ID>/<name>`,
   `<name>` being the word you chose. The Homey app shows your Homey ID
   under **More**, **Settings**, **General**.

3. Give that address to the connector.

   ```sh title="homey"
   npx wrangler secret put HOMEY_WEBHOOK_URL --env=""
   ```

Then change a zone with the connector, and look at the Flow in the Homey
app: it must have run. Nothing else says that a word is misspelled, Homey
answering the same whether or not a Flow listens to it. Only a wrong Homey
ID shows, as an error in the connector's logs.

Anyone who knows the address can start that Flow: keep it to yourself.
To stop, turn the Flow off, or remove the secret with
`npx wrangler secret delete HOMEY_WEBHOOK_URL --env=""`.

## Good to know

- Every answer says where each account stands: `signed_in`,
  `signed_out` (MELCloud refused the sign-in, or did not answer in time)
  or `not_configured` (its two secrets are not set). Only the zones of
  an account that is signed in are listed, and the other account is
  served meanwhile. A zone of an account that is not signed in is not
  gone: the answer names the account, and the zone comes back with it.
  An account that is not configured has no zone here.
- After MELCloud refuses a sign-in, the connector does not ask it again
  for 15 minutes, so that your account is not locked. When MELCloud
  asks to slow down, it waits as long as MELCloud says, 2 hours at the
  most. After a sign-in that failed for another reason (MELCloud not
  answering in time), it waits one minute. After a sign-in MELCloud took
  without then listing the account's units, it waits 15 minutes too
  before signing in again, and goes on using the session it got: the
  account is back as soon as MELCloud lists it. A corrected secret is
  tried at the next call.
- Calls made at the same moment share one sign-in: one of them signs
  in, the others wait for it and use the session it gets. Once a session
  exists, calls do not wait for one another.
- A change to a house that spans both accounts is sent to both. If one
  refuses it, the answer names that account, and the other keeps the
  change.
- The connector knows nothing of what other apps hold for a unit: a unit
  you protected from shutdown in the Homey app is switched off by a
  power-off of its zone here.
- A secret is changed with the same `npx wrangler secret put` command,
  and is used from the next call on.
- If a deploy reports that a store is missing, create it with
  `npx wrangler kv namespace create OAUTH_KV` (then `SESSION_KV`) and add
  the id it prints to that store's line in the first `kv_namespaces` of
  `wrangler.jsonc`, the one outside `env`.
- To stop everything, delete the Worker and its two stores (the KV
  namespaces `melcloud-mcp-oauth-kv` and `melcloud-mcp-session-kv`) in
  the Cloudflare dashboard, and the OAuth app at GitHub. Stores left
  behind stop a later first deploy, which finds their names taken.

## Disclaimer

This connector is not endorsed, verified or approved by Mitsubishi Electric Corporation. Mitsubishi cannot be held liable for any claims or damages that may occur when using this connector to control MELCloud devices.

## License

MIT
